import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn(),
  Channel: class MockChannel {
    onmessage: ((payload: unknown) => void) | null = null;
  },
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(),
}));

import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  checkModInstall,
  clearNativeAutosave,
  connectNativeBridge,
  detectFfmpeg,
  disconnectNativeBridge,
  emitPipAction,
  installModJar,
  isTauriRuntime,
  listNativeBbModelFiles,
  muxVideoAudio,
  NATIVE_FS_CHANGE_EVENT,
  NATIVE_GLOBAL_SHORTCUT_EVENT,
  onGlobalShortcut,
  onNativeFsChange,
  readNativeAutosaveBytes,
  readNativeAutosaveMeta,
  readNativeBinaryFile,
  revealInExplorer,
  sendNativeBridgeFrame,
  setGlobalShortcutsEnabled,
  takeLaunchFile,
  togglePipOverlay,
  unwatchNativeDirectory,
  watchNativeDirectory,
  writeNativeAutosave,
  writeNativeBinaryFile,
} from './tauri';
import { supportsDirectoryPicker, TauriTextureAdapter } from '../textures/storageAdapter';

describe('Tauri platform adapter', () => {
  it('detects non-Tauri environment cleanly', () => {
    vi.mocked(isTauri).mockReturnValue(false);
    expect(isTauriRuntime()).toBe(false);
  });

  it('enables directory picker when running inside Tauri runtime', () => {
    const origWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
    try {
      vi.mocked(isTauri).mockReturnValue(true);
      expect(isTauriRuntime()).toBe(true);
      expect(supportsDirectoryPicker()).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
      vi.mocked(isTauri).mockReturnValue(false);
    }
  });

  it('bridges TauriTextureAdapter list/read/save to Rust commands', async () => {
    const mockInvoke = vi.mocked(invoke);
    mockInvoke
      .mockResolvedValueOnce([{ path: 'entity/steve.png', name: 'steve.png', folder: 'entity' }])
      .mockResolvedValueOnce(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)
      .mockResolvedValueOnce(undefined);

    const adapter = new TauriTextureAdapter('C:\\Users\\mc\\resourcepacks\\pack1');
    expect(adapter.kind).toBe('tauri');
    expect(adapter.rootLabel).toBe('Desktop: pack1');
    expect(adapter.rootDir).toBe('C:\\Users\\mc\\resourcepacks\\pack1');

    const entries = await adapter.listTextures();
    expect(entries).toEqual([{ path: 'entity/steve.png', name: 'steve.png', folder: 'entity' }]);

    const bytes = await adapter.readTexture('entity/steve.png');
    expect(Array.from(bytes)).toEqual([0x89, 0x50, 0x4e, 0x47]);

    await adapter.saveTexture('entity/steve.png', new Uint8Array([1, 2, 3]));
    expect(mockInvoke).toHaveBeenLastCalledWith('write_binary_file', {
      root: 'C:\\Users\\mc\\resourcepacks\\pack1',
      relPath: 'entity/steve.png',
      bytes: [1, 2, 3],
    });
  });

  it('normalizes binary invoke payloads into Uint8Array', async () => {
    const mockInvoke = vi.mocked(invoke);
    mockInvoke.mockResolvedValueOnce([10, 20, 30]);
    const out = await readNativeBinaryFile('/root', 'a.png');
    expect(out).toBeInstanceOf(Uint8Array);
    expect(Array.from(out)).toEqual([10, 20, 30]);

    mockInvoke.mockResolvedValueOnce(undefined);
    await writeNativeBinaryFile('/root', 'a.png', new Uint8Array([4, 5]));
    expect(mockInvoke).toHaveBeenLastCalledWith('write_binary_file', {
      root: '/root',
      relPath: 'a.png',
      bytes: [4, 5],
    });
  });

  it('bridges file watcher, bbmodel scanner, and autosave commands', async () => {
    const mockInvoke = vi.mocked(invoke);
    const mockListen = vi.mocked(listen);

    mockInvoke.mockResolvedValueOnce(true);
    expect(await watchNativeDirectory('textures', '/pack', ['png'])).toBe(true);
    expect(mockInvoke).toHaveBeenLastCalledWith('watch_directory', {
      channel: 'textures',
      root: '/pack',
      extensions: ['png'],
    });

    const unsub = vi.fn();
    mockListen.mockImplementationOnce(async (eventName, cb) => {
      expect(eventName).toBe(NATIVE_FS_CHANGE_EVENT);
      cb({
        event: NATIVE_FS_CHANGE_EVENT,
        id: 1,
        payload: { channel: 'textures', root: '/pack', relPath: 'steve.png', kind: 'modify' },
      });
      return unsub;
    });
    const received: string[] = [];
    const off = await onNativeFsChange((ev) => received.push(`${ev.channel}:${ev.relPath}:${ev.kind}`));
    expect(received).toEqual(['textures:steve.png:modify']);
    off();
    expect(unsub).toHaveBeenCalledOnce();

    mockInvoke.mockResolvedValueOnce(undefined);
    await unwatchNativeDirectory('textures');
    expect(mockInvoke).toHaveBeenLastCalledWith('unwatch_directory', { channel: 'textures' });

    mockInvoke.mockResolvedValueOnce([
      { id: 'arm_rig', fileName: 'arm_rig.bbmodel', relPath: 'arm_rig.bbmodel', modifiedMs: 1234 },
    ]);
    const models = await listNativeBbModelFiles('/mc/models');
    expect(models).toHaveLength(1);
    expect(models[0].id).toBe('arm_rig');

    mockInvoke.mockResolvedValueOnce({ projectName: 'Scene 1', savedAtMs: 999, sourcePath: '/a.mcstudio' });
    const meta = await writeNativeAutosave('Scene 1', '/a.mcstudio', new Uint8Array([9, 8]));
    expect(meta.projectName).toBe('Scene 1');
    expect(mockInvoke).toHaveBeenLastCalledWith('write_autosave', {
      projectName: 'Scene 1',
      sourcePath: '/a.mcstudio',
      bytes: [9, 8],
    });

    mockInvoke.mockResolvedValueOnce(meta);
    expect(await readNativeAutosaveMeta()).toEqual(meta);

    mockInvoke.mockResolvedValueOnce(new Uint8Array([9, 8]).buffer);
    expect(Array.from(await readNativeAutosaveBytes())).toEqual([9, 8]);

    mockInvoke.mockResolvedValueOnce(undefined);
    await clearNativeAutosave();
    expect(mockInvoke).toHaveBeenLastCalledWith('clear_autosave');
  });

  it('bridges native WS transport, PIP overlay, global shortcuts, and FFmpeg commands', async () => {
    const mockInvoke = vi.mocked(invoke);
    const mockListen = vi.mocked(listen);

    const frames: number[][] = [];
    mockInvoke.mockImplementationOnce(async (cmd, args) => {
      expect(cmd).toBe('bridge_connect');
      const onFrame = (args as { onFrame: { onmessage: (p: unknown) => void } }).onFrame;
      onFrame.onmessage(new Uint8Array([0x81, 0x01]).buffer);
      return undefined;
    });
    await connectNativeBridge('main', 'ws://127.0.0.1:25580', (ab) => frames.push(Array.from(new Uint8Array(ab))));
    expect(frames).toEqual([[0x81, 0x01]]);

    mockInvoke.mockResolvedValueOnce(true);
    expect(await sendNativeBridgeFrame('main', new Uint8Array([1, 2]), true)).toBe(true);
    expect(mockInvoke).toHaveBeenLastCalledWith('bridge_send_frame', {
      channel: 'main',
      bytes: [1, 2],
      dropIfFull: true,
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await disconnectNativeBridge('main');
    expect(mockInvoke).toHaveBeenLastCalledWith('bridge_disconnect', { channel: 'main' });

    mockInvoke.mockResolvedValueOnce(true);
    expect(await togglePipOverlay()).toBe(true);

    mockInvoke.mockResolvedValueOnce(undefined);
    await emitPipAction('toggle-play');
    expect(mockInvoke).toHaveBeenLastCalledWith('emit_pip_action', { action: 'toggle-play' });

    mockInvoke.mockResolvedValueOnce({ enabled: true, bindings: [], errors: [] });
    expect((await setGlobalShortcutsEnabled(true)).enabled).toBe(true);

    mockListen.mockImplementationOnce(async (eventName, cb) => {
      expect(eventName).toBe(NATIVE_GLOBAL_SHORTCUT_EVENT);
      cb({ event: NATIVE_GLOBAL_SHORTCUT_EVENT, id: 2, payload: { action: 'toggle-play' } });
      return () => {};
    });
    const actions: string[] = [];
    await onGlobalShortcut((a) => actions.push(a));
    expect(actions).toEqual(['toggle-play']);

    mockInvoke.mockResolvedValueOnce({ available: true, path: 'ffmpeg', version: 'ffmpeg 7.1' });
    expect((await detectFfmpeg()).available).toBe(true);

    mockInvoke.mockResolvedValueOnce({ outputPath: 'out.mp4', ffmpegPath: 'ffmpeg' });
    expect((await muxVideoAudio('v.mp4', 'a.wav', 'out.mp4')).outputPath).toBe('out.mp4');

    mockInvoke.mockResolvedValueOnce(undefined);
    await revealInExplorer('out.mp4');
    expect(mockInvoke).toHaveBeenLastCalledWith('reveal_in_explorer', { path: 'out.mp4' });
  });

  it('bridges launch file association and NeoForge mod jar helper commands', async () => {
    const mockInvoke = vi.mocked(invoke);

    mockInvoke.mockResolvedValueOnce({ path: 'C:/scenes/intro.mcstudio', name: 'intro.mcstudio' });
    expect(await takeLaunchFile()).toEqual({ path: 'C:/scenes/intro.mcstudio', name: 'intro.mcstudio' });

    mockInvoke.mockResolvedValueOnce({
      modsDir: 'C:/mc/mods',
      modsDirExists: true,
      installedJars: [{ fileName: 'mcstudio_bridge-0.1.0.jar', path: 'C:/mc/mods/mcstudio_bridge-0.1.0.jar', version: '0.1.0' }],
      bundledJarPath: null,
      expectedProtocolVersion: 4,
      status: 'ok',
    });
    const status = await checkModInstall();
    expect(status.status).toBe('ok');
    expect(status.installedJars[0].version).toBe('0.1.0');

    mockInvoke.mockResolvedValueOnce({
      installedPath: 'C:/mc/mods/mcstudio_bridge-0.1.0.jar',
      fileName: 'mcstudio_bridge-0.1.0.jar',
      removedOld: ['mcstudio_bridge-0.0.9.jar'],
    });
    const installed = await installModJar('C:/build/mcstudio_bridge-0.1.0.jar', 'C:/mc/mods');
    expect(installed?.removedOld).toEqual(['mcstudio_bridge-0.0.9.jar']);
  });
});
