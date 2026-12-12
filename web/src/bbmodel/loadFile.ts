import { MAX_UPLOAD_BYTES } from '../protocol/packets';
import { BbModelError, parseBbModel } from './parser';
import type { BbModel } from './types';

export interface LoadedFile {
  /** Model id for UPLOAD_MODEL / `bbmodel:<id>`, derived from the file name. */
  id: string;
  fileName: string;
  model: BbModel;
  /** The original file bytes: what the mod receives and parses with its own parser. */
  data: Uint8Array<ArrayBuffer>;
}

/** `My Dragon (2).bbmodel` -> `My_Dragon__2_`; ids are limited to [A-Za-z0-9_-]{1,64}. */
export function modelIdFromFileName(fileName: string): string {
  const stem = fileName.replace(/\.bbmodel$/i, '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return stem || 'model';
}

export async function loadBbModelFile(file: File): Promise<LoadedFile> {
  if (!/\.bbmodel$/i.test(file.name)) throw new BbModelError('.bbmodel 파일만 지원합니다');
  return loadedFileFromBytes(modelIdFromFileName(file.name), file.name, new Uint8Array(await file.arrayBuffer()));
}

/** Parses original .bbmodel bytes (from a dropped file or a .mcstudio project). */
export function loadedFileFromBytes(id: string, fileName: string, data: Uint8Array<ArrayBuffer>): LoadedFile {
  if (data.length > MAX_UPLOAD_BYTES) throw new BbModelError(`파일이 너무 큽니다 (최대 ${MAX_UPLOAD_BYTES / 1024 / 1024} MiB)`);
  const model = parseBbModel(new TextDecoder().decode(data));
  return { id, fileName, model, data };
}
