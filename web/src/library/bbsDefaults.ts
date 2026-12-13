// Built-in BBS default models bundled under public/models/bbs/.
// Loaded asynchronously once and cached in memory so Model Library and Form Editor can use them immediately.
import { loadedFileFromBytes, type LoadedFile } from '../bbmodel/loadFile';
import { createFormNode } from '../studio/state';
import type { FormNode } from '../studio/types';

export type BbsDefaultCategory = 'player' | 'emoticons';

export interface BbsDefaultEntry {
  /** Protocol-safe model ID (`[A-Za-z0-9_-]{1,64}`). */
  id: string;
  /** Display name shown in the Model Library. */
  name: string;
  category: BbsDefaultCategory;
  /** Relative path under `public/models/bbs/`. */
  relPath: string;
  fileName: string;
}

export const BBS_DEFAULT_ENTRIES: readonly BbsDefaultEntry[] = [
  // Player models
  { id: 'bbs_player_steve', name: 'steve', category: 'player', relPath: 'player/steve/steve.bbmodel', fileName: 'steve.bbmodel' },
  { id: 'bbs_player_alex', name: 'alex', category: 'player', relPath: 'player/alex/alex.bbmodel', fileName: 'alex.bbmodel' },
  { id: 'bbs_player_steve_3d', name: 'steve_3d', category: 'player', relPath: 'player/steve_3d/steve_3d.bbmodel', fileName: 'steve_3d.bbmodel' },
  { id: 'bbs_player_alex_3d', name: 'alex_3d', category: 'player', relPath: 'player/alex_3d/alex_3d.bbmodel', fileName: 'alex_3d.bbmodel' },
  { id: 'bbs_player_steve_bends', name: 'steve_bends', category: 'player', relPath: 'player/steve_bends/steve_bends_by_michaelcreeper_.bbmodel', fileName: 'steve_bends_by_michaelcreeper_.bbmodel' },
  { id: 'bbs_player_alex_bends', name: 'alex_bends', category: 'player', relPath: 'player/alex_bends/alex_bends_by_michaelcreeper_.bbmodel', fileName: 'alex_bends_by_michaelcreeper_.bbmodel' },
  { id: 'bbs_player_steve_bends_3d', name: 'steve_bends_3d', category: 'player', relPath: 'player/steve_bends_3d/steve_bends_3d.bbmodel', fileName: 'steve_bends_3d.bbmodel' },
  { id: 'bbs_player_alex_bends_3d', name: 'alex_bends_3d', category: 'player', relPath: 'player/alex_bends_3d/alex_bends_3d.bbmodel', fileName: 'alex_bends_3d.bbmodel' },
  { id: 'bbs_player_eyes', name: 'eyes', category: 'player', relPath: 'player/eyes/eyes.bbmodel', fileName: 'eyes.bbmodel' },
  { id: 'bbs_player_eyes_1px', name: 'eyes_1px', category: 'player', relPath: 'player/eyes_1px/eyes_1px.bbmodel', fileName: 'eyes_1px.bbmodel' },
  { id: 'bbs_player_eyes_31', name: 'eyes_31', category: 'player', relPath: 'player/eyes_31/eyes_31.bbmodel', fileName: 'eyes_31.bbmodel' },
  { id: 'bbs_player_eyes_31_1px', name: 'eyes_31_1px', category: 'player', relPath: 'player/eyes_31_1px/eyes_1px.bbmodel', fileName: 'eyes_1px.bbmodel' },
  { id: 'bbs_player_mcmuzzle', name: 'mcmuzzle', category: 'player', relPath: 'player/mcmuzzle/mchorse_head.bbmodel', fileName: 'mchorse_head.bbmodel' },
  { id: 'bbs_player_mouth', name: 'mouth', category: 'player', relPath: 'player/mouth/model.bbmodel', fileName: 'model.bbmodel' },

  // Emoticons (.bobj) models
  { id: 'bbs_emoticons_steve', name: 'emoticons/steve', category: 'emoticons', relPath: 'emoticons/steve/default.bobj', fileName: 'default.bobj' },
  { id: 'bbs_emoticons_steve_simple', name: 'emoticons/steve_simple', category: 'emoticons', relPath: 'emoticons/steve_simple/default_simple_plus.bobj', fileName: 'default_simple_plus.bobj' },
  { id: 'bbs_emoticons_alex', name: 'emoticons/alex', category: 'emoticons', relPath: 'emoticons/alex/slim.bobj', fileName: 'slim.bobj' },
  { id: 'bbs_emoticons_alex_simple', name: 'emoticons/alex_simple', category: 'emoticons', relPath: 'emoticons/alex_simple/slim_simple_plus.bobj', fileName: 'slim_simple_plus.bobj' },
];

export function bbsFormFromEntry(entry: BbsDefaultEntry): FormNode {
  return createFormNode({
    id: `bbs-${entry.id}`,
    name: entry.name,
    modelType: 'bbmodel',
    modelId: entry.id,
  });
}

export const BBS_PLAYER_FORMS: FormNode[] = BBS_DEFAULT_ENTRIES
  .filter((e) => e.category === 'player')
  .map(bbsFormFromEntry);

export const BBS_EMOTICON_FORMS: FormNode[] = BBS_DEFAULT_ENTRIES
  .filter((e) => e.category === 'emoticons')
  .map(bbsFormFromEntry);

export const BBS_ALL_FORMS: FormNode[] = [...BBS_PLAYER_FORMS, ...BBS_EMOTICON_FORMS];

export const BBS_DEFAULT_MODEL_IDS = new Set(BBS_DEFAULT_ENTRIES.map((e) => e.id));
export const BBS_DEFAULT_FORM_IDS = new Set(BBS_ALL_FORMS.map((f) => f.id));

let cachedPromise: Promise<LoadedFile[]> | null = null;

/** Fetches and parses all built-in BBS default models from `public/models/bbs/`, caching the result. */
export function loadBbsDefaultModels(): Promise<LoadedFile[]> {
  if (!cachedPromise) {
    cachedPromise = Promise.all(
      BBS_DEFAULT_ENTRIES.map(async (entry): Promise<LoadedFile | null> => {
        try {
          const res = await fetch(`./models/bbs/${entry.relPath}`);
          if (!res.ok) return null;
          const buf = await res.arrayBuffer();
          return loadedFileFromBytes(entry.id, entry.fileName, new Uint8Array(buf));
        } catch {
          return null;
        }
      }),
    ).then((list) => list.filter((f): f is LoadedFile => f !== null));
  }
  return cachedPromise;
}
