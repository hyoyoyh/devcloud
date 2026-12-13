// @ts-nocheck
// @ts-expect-error Node built-in used only in Vitest
import { readFileSync } from 'node:fs';
// @ts-expect-error Node built-in used only in Vitest
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadedFileFromBytes } from '../bbmodel/loadFile';
import { buildSkeleton } from '../bbmodel/skeleton';
import { BBS_DEFAULT_ENTRIES } from './bbsDefaults';

describe('BBS default models', () => {
  it('parses all 18 bundled BBS default models and builds skeletons', () => {
    expect(BBS_DEFAULT_ENTRIES).toHaveLength(18);
    // @ts-expect-error Vitest injects __dirname
    const baseDir = resolve(__dirname, '../../public/models/bbs');
    for (const entry of BBS_DEFAULT_ENTRIES) {
      const filePath = resolve(baseDir, entry.relPath);
      const buf = readFileSync(filePath);
      const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      const loaded = loadedFileFromBytes(entry.id, entry.fileName, bytes);
      expect(loaded.id).toBe(entry.id);
      const skel = buildSkeleton(loaded.model, []);
      expect(skel.bones.length).toBeGreaterThan(0);
    }
  });
});
