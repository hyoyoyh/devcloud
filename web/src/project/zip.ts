// Minimal ZIP (PKWARE APPNOTE 6.3) writer/reader for .mcstudio projects, without dependencies.
// Deflate uses the web-standard CompressionStream('deflate-raw') (browsers, Node 18+); without it entries are STORED.
// Reading supports STORE and DEFLATE, rejects ZIP64, encryption and entries above the size limit (zip bombs).

export class ZipError extends Error {}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** Largest uncompressed entry accepted when reading (a .bbmodel upload is limited to 16 MiB anyway). */
export const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const canDeflate = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

/** Runs `data` through a (de)compression stream; stops reading once the output exceeds `limit` bytes. */
async function transform(data: Uint8Array, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new ZipError('압축 해제 크기가 헤더와 다릅니다');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** MS-DOS date/time fields (local time, 2-second resolution) as stored in ZIP headers. */
function dosDateTime(d: Date): [number, number] {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return [time, date];
}

export async function writeZip(entries: readonly ZipEntry[], options: { deflate?: boolean; date?: Date } = {}): Promise<Uint8Array> {
  const deflate = (options.deflate ?? true) && canDeflate();
  const [time, date] = dosDateTime(options.date ?? new Date());
  const utf8 = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = utf8.encode(entry.name);
    const crc = crc32(entry.data);
    let body = entry.data;
    let method = METHOD_STORE;
    if (deflate && entry.data.length > 0) {
      const packed = await transform(entry.data, new CompressionStream('deflate-raw'));
      if (packed.length < entry.data.length) {
        body = packed;
        method = METHOD_DEFLATE;
      }
    }
    const local = new Uint8Array(30 + name.length + body.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, SIG_LOCAL, true);
    lv.setUint16(4, 20, true); // version needed: 2.0
    lv.setUint16(6, FLAG_UTF8, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(body, 30 + name.length);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, SIG_CENTRAL, true);
    cv.setUint16(4, 20, true); // made by
    cv.setUint16(6, 20, true); // needed
    cv.setUint16(8, FLAG_UTF8, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);

    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, SIG_END, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + end.length);
  let pos = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

export async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is the last 22 bytes plus an optional comment of up to 65535 bytes.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === SIG_END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError('ZIP 파일이 아닙니다 (끝 레코드 없음)');
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new ZipError('ZIP64는 지원하지 않습니다');

  const utf8 = new TextDecoder();
  const files = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== SIG_CENTRAL) throw new ZipError('손상된 ZIP 목록');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const packedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // directory entry
    if (flags & 1) throw new ZipError(`암호화된 항목은 지원하지 않습니다: ${name}`);
    if (size > MAX_ENTRY_BYTES) throw new ZipError(`항목이 너무 큽니다: ${name}`);
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== SIG_LOCAL) {
      throw new ZipError(`손상된 항목 헤더: ${name}`);
    }
    const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    if (start + packedSize > bytes.length) throw new ZipError(`잘린 항목: ${name}`);
    const packed = bytes.subarray(start, start + packedSize);
    let data: Uint8Array;
    if (method === METHOD_STORE) data = packed.slice();
    else if (method === METHOD_DEFLATE) {
      if (!canDeflate()) throw new ZipError('이 브라우저는 압축 해제(DecompressionStream)를 지원하지 않습니다');
      try {
        // never inflate past the declared size: a crafted entry cannot balloon in memory
        data = await transform(packed, new DecompressionStream('deflate-raw'), size);
      } catch {
        throw new ZipError(`압축 해제 실패: ${name}`);
      }
    } else throw new ZipError(`지원하지 않는 압축 방식 ${method}: ${name}`);
    if (data.length !== size || crc32(data) !== crc) throw new ZipError(`CRC 불일치(손상된 파일): ${name}`);
    files.set(name, data);
  }
  return files;
}
