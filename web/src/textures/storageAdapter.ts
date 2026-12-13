/**
 * Platform-agnostic texture storage abstraction.
 * Web uses File System Access API (when a folder is mounted) or IndexedDB/localStorage fallback;
 * Tauri desktop builds use `TauriTextureAdapter` backed by native Rust filesystem commands.
 */
import {
  isTauriRuntime,
  listNativePngFiles,
  pickNativeDirectory,
  readNativeBinaryFile,
  writeNativeBinaryFile,
} from '../platform/tauri';

export interface TextureEntry {
  path: string;
  name: string;
  folder: string;
}

export interface TextureStorageAdapter {
  readonly kind: 'fs-access' | 'local' | 'tauri';
  readonly rootLabel: string;
  listTextures(): Promise<TextureEntry[]>;
  readTexture(path: string): Promise<Uint8Array>;
  saveTexture(path: string, pngBytes: Uint8Array): Promise<void>;
}

const LOCAL_STORAGE_KEY = 'mcstudio.textures.v1';

function splitPath(path: string): { folder: string; name: string } {
  const norm = path.replace(/\\/g, '/').replace(/^\/+/, '');
  const idx = norm.lastIndexOf('/');
  return idx < 0 ? { folder: 'root', name: norm } : { folder: norm.slice(0, idx), name: norm.slice(idx + 1) };
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Creates a 64x64 starter PNG via an offscreen canvas (used to seed local fallback textures). */
async function createStarterPng(palette: {
  skin: string;
  hair: string;
  eye: string;
  shirt: string;
  pants: string;
}): Promise<Uint8Array> {
  if (typeof document === 'undefined') return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    // Head front (0..16, 0..16)
    ctx.fillStyle = palette.skin;
    ctx.fillRect(0, 0, 16, 16);
    ctx.fillStyle = palette.hair;
    ctx.fillRect(0, 0, 16, 4);
    ctx.fillStyle = palette.eye;
    ctx.fillRect(3, 6, 3, 2);
    ctx.fillRect(10, 6, 3, 2);
    // Skin sides (16..32)
    ctx.fillStyle = palette.skin;
    ctx.fillRect(16, 0, 16, 16);
    // Shirt (32..48)
    ctx.fillStyle = palette.shirt;
    ctx.fillRect(32, 0, 16, 16);
    // Pants (48..64)
    ctx.fillStyle = palette.pants;
    ctx.fillRect(48, 0, 16, 16);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return new Uint8Array();
  return new Uint8Array(await blob.arrayBuffer());
}

/** Local fallback adapter backed by in-memory map + localStorage persistence. */
export class LocalFallbackTextureAdapter implements TextureStorageAdapter {
  readonly kind = 'local' as const;
  readonly rootLabel = '로컬 가상 폴더';
  private store = new Map<string, Uint8Array>();
  private seeded = false;

  private async ensureSeeded(): Promise<void> {
    if (this.seeded) return;
    this.seeded = true;
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        for (const [k, v] of Object.entries(parsed)) {
          this.store.set(k, base64ToBytes(v));
        }
      }
    } catch {
      // ignore storage errors
    }
    if (this.store.size === 0) {
      this.store.set(
        'textures/entity/steve.png',
        await createStarterPng({ skin: '#c89b7b', hair: '#4a3222', eye: '#3b4a9a', shirt: '#00a8a8', pants: '#3b4596' }),
      );
      this.store.set(
        'textures/entity/alex.png',
        await createStarterPng({ skin: '#d6ab8c', hair: '#c96b2c', eye: '#3a7a3a', shirt: '#5b8c3e', pants: '#5c4632' }),
      );
      this.store.set(
        'textures/entity/zombie.png',
        await createStarterPng({ skin: '#5d8a4b', hair: '#3e5e32', eye: '#1a1a1a', shirt: '#008c8c', pants: '#3b407d' }),
      );
      this.persist();
    }
  }

  private persist(): void {
    try {
      const obj: Record<string, string> = {};
      for (const [k, v] of this.store.entries()) obj[k] = bytesToBase64(v);
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore quota errors
    }
  }

  async listTextures(): Promise<TextureEntry[]> {
    await this.ensureSeeded();
    return Array.from(this.store.keys())
      .sort()
      .map((path) => ({ path, ...splitPath(path) }));
  }

  async readTexture(path: string): Promise<Uint8Array> {
    await this.ensureSeeded();
    const bytes = this.store.get(path);
    if (!bytes) throw new Error(`Texture not found: ${path}`);
    return new Uint8Array(bytes);
  }

  async saveTexture(path: string, pngBytes: Uint8Array): Promise<void> {
    await this.ensureSeeded();
    this.store.set(path, new Uint8Array(pngBytes));
    this.persist();
  }
}

/** Browser File System Access API adapter (reads/writes real .png files in a user-selected directory). */
export class FsAccessTextureAdapter implements TextureStorageAdapter {
  readonly kind = 'fs-access' as const;
  readonly rootLabel: string;
  private handles = new Map<string, FileSystemFileHandle>();

  constructor(private readonly dirHandle: FileSystemDirectoryHandle) {
    this.rootLabel = `FS: ${dirHandle.name}`;
  }

  async listTextures(): Promise<TextureEntry[]> {
    this.handles.clear();
    const entries: TextureEntry[] = [];
    await this.walk(this.dirHandle, '', entries);
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }

  private async walk(dir: FileSystemDirectoryHandle, prefix: string, out: TextureEntry[]): Promise<void> {
    const iter = (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
    for await (const handle of iter) {
      const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
      if (handle.kind === 'directory') {
        await this.walk(handle as FileSystemDirectoryHandle, rel, out);
      } else if (handle.kind === 'file' && handle.name.toLowerCase().endsWith('.png')) {
        this.handles.set(rel, handle as FileSystemFileHandle);
        out.push({ path: rel, ...splitPath(rel) });
      }
    }
  }

  async readTexture(path: string): Promise<Uint8Array> {
    const handle = this.handles.get(path);
    if (!handle) throw new Error(`File not found: ${path}`);
    const file = await handle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  }

  async saveTexture(path: string, pngBytes: Uint8Array): Promise<void> {
    let handle = this.handles.get(path);
    if (!handle) {
      const parts = path.split('/').filter(Boolean);
      let dir = this.dirHandle;
      for (let i = 0; i < parts.length - 1; i++) {
        dir = await dir.getDirectoryHandle(parts[i], { create: true });
      }
      handle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      this.handles.set(path, handle);
    }
    const writable = await handle.createWritable();
    await writable.write(new Blob([pngBytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
    await writable.close();
  }
}

/** Tauri desktop adapter backed by scoped Rust filesystem commands (`desktop/src-tauri/src/commands.rs`). */
export class TauriTextureAdapter implements TextureStorageAdapter {
  readonly kind = 'tauri' as const;
  readonly rootLabel: string;

  constructor(readonly rootDir: string) {
    const norm = rootDir.replace(/\\/g, '/').replace(/\/+$/, '');
    const base = norm.slice(norm.lastIndexOf('/') + 1) || norm;
    this.rootLabel = `Desktop: ${base}`;
  }

  async listTextures(): Promise<TextureEntry[]> {
    return listNativePngFiles(this.rootDir);
  }

  async readTexture(path: string): Promise<Uint8Array> {
    return readNativeBinaryFile(this.rootDir, path);
  }

  async saveTexture(path: string, pngBytes: Uint8Array): Promise<void> {
    await writeNativeBinaryFile(this.rootDir, path, pngBytes);
  }
}

export function supportsFsAccessApi(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export function supportsDirectoryPicker(): boolean {
  return isTauriRuntime() || supportsFsAccessApi();
}

export async function pickFsAccessDirectory(): Promise<TextureStorageAdapter | null> {
  if (!supportsFsAccessApi()) return null;
  const picker = (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  const dir = await picker();
  return new FsAccessTextureAdapter(dir);
}

export async function pickTextureDirectory(): Promise<TextureStorageAdapter | null> {
  if (isTauriRuntime()) {
    const dir = await pickNativeDirectory();
    return dir ? new TauriTextureAdapter(dir) : null;
  }
  return pickFsAccessDirectory();
}

export function createDefaultTextureAdapter(): TextureStorageAdapter {
  return new LocalFallbackTextureAdapter();
}
