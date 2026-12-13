import { encode } from '@msgpack/msgpack';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { C2S, IDENTITY_BONE, S2C, Target } from '../protocol/packets';
import { BridgeClient } from './BridgeClient';

/** Minimal stand-in for the browser WebSocket: events are fired by the test. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static all: FakeSocket[] = [];

  readyState = FakeSocket.CONNECTING;
  bufferedAmount = 0;
  binaryType = 'blob';
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer | string }) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  send(frame: Uint8Array) {
    this.sent.push(frame);
  }

  /** Like the browser, close() only starts closing; the test fires the close event when it wants. */
  close() {
    this.readyState = FakeSocket.CLOSING;
  }

  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  fireClose() {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.();
  }

  receive(packet: unknown[]) {
    const bytes = encode(packet);
    this.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });
  }

  pings() {
    return this.sent.filter((f) => f[1] === C2S.PING).length;
  }
}

describe('BridgeClient', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a late close event from an old socket does not stop the new connection pinging', () => {
    const client = new BridgeClient('ws://test');
    client.start();
    client.stop(); // React StrictMode: mount, unmount, mount
    client.start();
    const [old, current] = FakeSocket.all;
    current.open();
    old.fireClose(); // arrives after the new socket opened
    const before = current.pings();
    vi.advanceTimersByTime(3000);
    expect(current.pings() - before).toBe(3);
    expect(client.getSnapshot().state).toBe('open');
    client.stop();
  });

  it('keeps a protocol mismatch visible across reconnects until a WELCOME arrives', () => {
    const client = new BridgeClient('ws://test');
    client.start();
    const first = FakeSocket.all[0];
    first.open();
    first.receive([S2C.ERROR, 1, 'mod speaks protocol 3, client sent 4']);
    first.fireClose();
    expect(client.getSnapshot().lastError?.code).toBe(1);

    vi.advanceTimersByTime(500); // reconnect delay
    const second = FakeSocket.all[1];
    second.open();
    expect(client.getSnapshot().lastError?.code).toBe(1); // not wiped just because the socket opened

    second.receive([S2C.WELCOME, 4, '0.1.0', 'client']);
    expect(client.getSnapshot().lastError).toBeNull();
    client.stop();
  });

  it('counts frames dropped for backpressure without re-rendering per frame', () => {
    const client = new BridgeClient('ws://test');
    client.start();
    const ws = FakeSocket.all[0];
    ws.open();
    ws.bufferedAmount = 1 << 20; // e.g. a model upload is still going out
    const listener = vi.fn();
    client.subscribe(listener);
    for (let i = 0; i < 30; i++) expect(client.sendBones(Target.SELECTED, [['head', IDENTITY_BONE]])).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(client.getSnapshot().droppedFrames).toBe(30);
    client.stop();
  });
});
