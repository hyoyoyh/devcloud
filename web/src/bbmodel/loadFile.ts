import { MAX_UPLOAD_BYTES } from '../protocol/packets';
import { isBobjFileName, parseBobj, serializeBobjAsBbModelBytes } from './bobjParser';
import { BbModelError, parseBbModel } from './parser';
import type { BbModel } from './types';

export interface LoadedFile {
  /** Model id for UPLOAD_MODEL / `bbmodel:<id>`, derived from the file name. */
  id: string;
  fileName: string;
  model: BbModel;
  /** The serialized `.bbmodel` bytes (original for `.bbmodel`, or converted JSON for `.bobj`) sent to the mod. */
  data: Uint8Array<ArrayBuffer>;
}

/** `My Dragon (2).bbmodel` / `steve.bobj` -> `My_Dragon__2_` / `steve`; ids are limited to [A-Za-z0-9_-]{1,64}. */
export function modelIdFromFileName(fileName: string): string {
  const stem = fileName.replace(/\.(bbmodel|bobj)$/i, '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return stem || 'model';
}

export async function loadBbModelFile(file: File): Promise<LoadedFile> {
  if (!/\.(bbmodel|bobj)$/i.test(file.name)) throw new BbModelError('.bbmodel 또는 .bobj 파일만 지원합니다');
  return loadedFileFromBytes(modelIdFromFileName(file.name), file.name, new Uint8Array(await file.arrayBuffer()));
}

/** Parses original `.bbmodel` or BBS `.bobj` bytes (from a dropped file, disk folder, or `.mcstudio` project). */
export function loadedFileFromBytes(id: string, fileName: string, data: Uint8Array<ArrayBuffer>): LoadedFile {
  if (data.length > MAX_UPLOAD_BYTES) throw new BbModelError(`파일이 너무 큽니다 (최대 ${MAX_UPLOAD_BYTES / 1024 / 1024} MiB)`);
  const text = new TextDecoder().decode(data);
  const trimmed = text.trimStart();
  if (isBobjFileName(fileName) || (!trimmed.startsWith('{') && !/\.bbmodel$/i.test(fileName))) {
    const model = parseBobj(text);
    const serialized = serializeBobjAsBbModelBytes(id, model);
    return { id, fileName, model, data: serialized };
  }
  const model = parseBbModel(text);
  return { id, fileName, model, data };
}
