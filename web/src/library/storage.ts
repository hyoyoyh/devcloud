// IndexedDB persistence for the Model Library: recent/saved FormNode presets and imported custom .bbmodel files.
import type { FormNode } from '../studio/types';

export interface StoredCustomModel {
  id: string;
  fileName: string;
  data: Uint8Array<ArrayBuffer>;
}

const DB_NAME = 'mcstudio-library-v1';
const STORE = 'kv';
const KEY_RECENT = 'recent-forms';
const KEY_CUSTOM = 'custom-bbmodels';
const KEY_FOLDERS = 'custom-folders';

export interface CustomFolder {
  id: string;
  name: string;
  forms: FormNode[];
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getItem<T>(key: string, fallback: T): Promise<T> {
  const db = await openDb();
  if (!db) return fallback;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? fallback);
      req.onerror = () => resolve(fallback);
    } catch {
      resolve(fallback);
    }
  });
}

async function setItem(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export const loadRecentForms = (): Promise<FormNode[]> => getItem<FormNode[]>(KEY_RECENT, []);
export const saveRecentForms = (forms: FormNode[]): Promise<void> => setItem(KEY_RECENT, forms.slice(0, 24));

export const loadStoredCustomModels = (): Promise<StoredCustomModel[]> => getItem<StoredCustomModel[]>(KEY_CUSTOM, []);
export const saveStoredCustomModels = (models: StoredCustomModel[]): Promise<void> => setItem(KEY_CUSTOM, models);

export const loadCustomFolders = (): Promise<CustomFolder[]> => getItem<CustomFolder[]>(KEY_FOLDERS, []);
export const saveCustomFolders = (folders: CustomFolder[]): Promise<void> => setItem(KEY_FOLDERS, folders);
