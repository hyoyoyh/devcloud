import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { loadBbModelFile, loadedFileFromBytes, type LoadedFile } from '../bbmodel/loadFile';
import { buildSkinBbModelBytes } from '../bbmodel/skinBbModel';
import { getTestSkinLoadedFile } from '../bbmodel/testSkinModel';
import type { BbModel } from '../bbmodel/types';
import { IconTooltip } from '../components/IconTooltip';
import { useFileDrop } from '../hooks/useFileDrop';
import { usePaneResize } from '../hooks/usePaneResize';
import { FormEditorPanel } from '../library/FormEditorPanel';
import {
  loadCustomFolders,
  loadRecentForms,
  loadStoredCustomModels,
  saveCustomFolders,
  saveRecentForms,
  saveStoredCustomModels,
  type CustomFolder,
} from '../library/storage';
import {
  BBS_ALL_FORMS,
  BBS_EMOTICON_FORMS,
  BBS_PLAYER_FORMS,
  loadBbsDefaultModels,
} from '../library/bbsDefaults';
import { PARTICLE_TEMPLATES, PLAYER_TEMPLATES, VANILLA_MOB_TEMPLATES } from '../library/templates';
import { renderFormThumbnail } from '../library/thumbnail';
import {
  getDesktopAppInfo,
  isTauriRuntime,
  listNativeBbModelFiles,
  onNativeFsChange,
  readNativeBinaryFile,
  unwatchNativeDirectory,
  watchNativeDirectory,
} from '../platform/tauri';
import { createFormNode } from '../studio/state';
import type { FormNode } from '../studio/types';

interface Props {
  /** Currently loaded .bbmodel in the Model Editor (shown as available in Models folder too). */
  currentFile: LoadedFile | null;
  /** Optional form to pre-select in the Form Editor (e.g. when opened from Model Editor [Edit]). */
  initialForm?: FormNode | null;
  /** Whether the right Form Editor starts open (true for [Edit], false for [Pick]). */
  initialEditorOpen?: boolean;
  /** Optional banner prompt when picking a model (e.g. for right-click block spawn). */
  pickPrompt?: string | null;
  onCancelPick?: () => void;
  onApplyToScene: (form: FormNode, customFile: LoadedFile | null, asNewActor: boolean) => void;
}

const DEFAULT_TEMPLATE_IDS = new Set([
  ...PLAYER_TEMPLATES.map((f) => f.id),
  ...VANILLA_MOB_TEMPLATES.map((f) => f.id),
  ...PARTICLE_TEMPLATES.map((f) => f.id),
]);

function isCustomNamedForm(form: FormNode): boolean {
  return !DEFAULT_TEMPLATE_IDS.has(form.id) || form.modelType === 'bbmodel' || form.id.startsWith('preset-');
}

/** Single asset card using the shared offscreen 3D thumbnail renderer (transparent PNG, cached once). */
function FormCard({
  form,
  selected,
  sourceFolderId,
  customModels,
  onSelect,
  onDoubleClick,
  onDelete,
}: {
  form: FormNode;
  selected: boolean;
  sourceFolderId?: string;
  customModels: ReadonlyMap<string, BbModel>;
  onSelect: () => void;
  onDoubleClick?: () => void;
  onDelete?: () => void;
}) {
  const [thumb, setThumb] = useState<string | null>(form.thumbnail ?? null);

  useEffect(() => {
    if (form.thumbnail) {
      setThumb(form.thumbnail);
      return;
    }
    let alive = true;
    void renderFormThumbnail(form, customModels).then((url) => {
      if (alive && url) setThumb(url);
    });
    return () => {
      alive = false;
    };
  }, [form, customModels]);

  const showCustomBadge = isCustomNamedForm(form);

  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      className={`lib-card${selected ? ' selected' : ''}`}
      data-testid={`lib-card-${form.id}`}
      onDragStart={(e) => {
        e.dataTransfer.setData(
          'application/x-mcstudio-form',
          JSON.stringify({ form, sourceFolderId: sourceFolderId ?? null }),
        );
        e.dataTransfer.effectAllowed = 'copyMove';
      }}
      onClick={onSelect}
      onDoubleClick={onDoubleClick}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect()}
    >
      <div className="lib-thumb lib-thumb-transparent">
        {thumb ? <img src={thumb} alt={form.name} /> : <span className="muted mono">3D</span>}
        {showCustomBadge && (
          <span className="lib-custom-badge pixel-font truncate" title={form.name}>
            {form.name}
          </span>
        )}
        {onDelete && (
          <button
            type="button"
            className="lib-card-del"
            aria-label={`${form.name} 삭제`}
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            ✕
          </button>
        )}
      </div>
      <div className="lib-card-meta">
        <span className="lib-card-name truncate">{form.name}</span>
        <span className="lib-card-sub truncate mono">{form.modelId}</span>
      </div>
    </div>
  );
}

/**
 * Step B Folder-Based Model Library & Real-time Form Editor:
 * - Top bar: Left real-time Search..., Right [새 폴더] [.bbmodel 임포트] [편집]
 * - Accordions: Pinned "Recent forms" -> User folders (CRUD + drag move) -> Default categories
 *   (Models, Models (player), Vanilla Mobs, Particles)
 * - Right split: FormEditorPanel (toggleable via [편집]).
 */
export function ModelLibraryWorkspace({
  currentFile,
  initialForm = null,
  initialEditorOpen = true,
  pickPrompt = null,
  onCancelPick,
  onApplyToScene,
}: Props) {
  const { sizes, startResize } = usePaneResize();
  const [search, setSearch] = useState('');
  const [editorOpen, setEditorOpen] = useState(initialEditorOpen);
  const [recentForms, setRecentForms] = useState<FormNode[]>([]);
  const [customFiles, setCustomFiles] = useState<LoadedFile[]>(() => [getTestSkinLoadedFile()]);
  const [bbsFiles, setBbsFiles] = useState<LoadedFile[]>([]);
  const [userFolders, setUserFolders] = useState<CustomFolder[]>([]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [nickname, setNickname] = useState('');
  const [editing, setEditing] = useState<FormNode>(() =>
    initialForm ? { ...initialForm } : { ...PLAYER_TEMPLATES[0] },
  );
  const [selectedCardId, setSelectedCardId] = useState<string>(initialForm?.id ?? PLAYER_TEMPLATES[0].id);
  const [saving, setSaving] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);

  // Sync if opened with a specific initialForm from Model Editor [Edit]
  useEffect(() => {
    if (initialForm) {
      setEditing({
        ...initialForm,
        basePose: { ...initialForm.basePose },
        ik: { ...initialForm.ik },
        children: initialForm.children.map((c) => ({ ...c })),
      });
      setSelectedCardId(initialForm.id);
      setEditorOpen(true);
    }
  }, [initialForm]);

  // Load built-in BBS default models from public/models/bbs/
  useEffect(() => {
    let alive = true;
    void loadBbsDefaultModels().then((loaded) => {
      if (alive && loaded.length > 0) setBbsFiles(loaded);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Load persisted recent presets, custom folders, and imported .bbmodel files from IndexedDB
  useEffect(() => {
    let alive = true;
    void loadRecentForms().then((list) => {
      if (alive && list.length > 0) setRecentForms(list);
    });
    void loadCustomFolders().then((folders) => {
      if (alive && folders.length > 0) setUserFolders(folders);
    });
    void loadStoredCustomModels().then((stored) => {
      if (!alive || stored.length === 0) return;
      const parsed: LoadedFile[] = [];
      for (const s of stored) {
        try {
          parsed.push(loadedFileFromBytes(s.id, s.fileName, s.data));
        } catch {
          // ignore corrupt entry
        }
      }
      if (parsed.length > 0) {
        setCustomFiles((prev) => {
          const byId = new Map(prev.map((m) => [m.id, m]));
          for (const p of parsed) if (!byId.has(p.id)) byId.set(p.id, p);
          return Array.from(byId.values());
        });
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  // Auto-sync & live-watch `.minecraft/mcstudio/models` in Tauri desktop builds
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    const syncFromModelsDir = async (modelsDir: string) => {
      try {
        const entries = await listNativeBbModelFiles(modelsDir);
        if (disposed) return;
        const loaded: LoadedFile[] = [];
        for (const entry of entries) {
          try {
            const bytes = await readNativeBinaryFile(modelsDir, entry.relPath);
            if (disposed) return;
            loaded.push(loadedFileFromBytes(entry.id, entry.fileName, bytes));
          } catch {
            // skip invalid/transient .bbmodel file
          }
        }
        if (disposed || loaded.length === 0) return;
        setCustomFiles((prev) => {
          const byId = new Map(prev.map((m) => [m.id, m]));
          for (const f of loaded) byId.set(f.id, f);
          return Array.from(byId.values());
        });
      } catch {
        // ignore missing/unreadable models dir
      }
    };

    void (async () => {
      try {
        const info = await getDesktopAppInfo();
        const modelsDir = info.modelsDir;
        if (!modelsDir || disposed) return;
        await syncFromModelsDir(modelsDir);
        if (disposed) return;
        const watching = await watchNativeDirectory('models-lib', modelsDir, ['bbmodel', 'bobj']);
        if (!watching || disposed) return;
        unlisten = await onNativeFsChange((ev) => {
          if (disposed || ev.channel !== 'models-lib') return;
          void syncFromModelsDir(modelsDir);
        });
      } catch {
        // ignore desktop sync errors
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
      void unwatchNativeDirectory('models-lib').catch(() => {});
    };
  }, []);

  const allCustomFiles = useMemo(() => {
    if (!currentFile || customFiles.some((c) => c.id === currentFile.id)) return customFiles;
    return [currentFile, ...customFiles];
  }, [customFiles, currentFile]);

  const customModelMap = useMemo(() => {
    const map = new Map<string, BbModel>();
    for (const f of bbsFiles) map.set(f.id, f.model);
    for (const f of allCustomFiles) map.set(f.id, f.model);
    return map;
  }, [bbsFiles, allCustomFiles]);

  const customForms = useMemo<FormNode[]>(
    () =>
      allCustomFiles.map((f) =>
        createFormNode({
          id: `custom-${f.id}`,
          name: f.id,
          modelType: 'bbmodel',
          modelId: f.id,
        }),
      ),
    [allCustomFiles],
  );

  const attachableForms = useMemo(
    () => [
      ...BBS_ALL_FORMS,
      ...PLAYER_TEMPLATES,
      ...VANILLA_MOB_TEMPLATES,
      ...PARTICLE_TEMPLATES,
      ...customForms,
      ...recentForms,
    ],
    [customForms, recentForms],
  );

  const selectForm = (form: FormNode) => {
    setSelectedCardId(form.id);
    setEditing({
      ...form,
      basePose: { ...form.basePose },
      ik: { ...form.ik },
      children: form.children.map((c) => ({ ...c })),
    });
  };

  const toggleSection = (key: string) => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  // User folder CRUD
  const createFolder = () => {
    const folder: CustomFolder = {
      id: `folder-${Date.now().toString(36)}`,
      name: `새 폴더 ${userFolders.length + 1}`,
      forms: [],
    };
    setUserFolders((prev) => {
      const next = [folder, ...prev];
      void saveCustomFolders(next);
      return next;
    });
    setRenamingFolderId(folder.id);
    setRenameDraft(folder.name);
  };

  const commitRenameFolder = (folderId: string) => {
    const name = renameDraft.trim();
    setRenamingFolderId(null);
    if (!name) return;
    setUserFolders((prev) => {
      const next = prev.map((f) => (f.id === folderId ? { ...f, name } : f));
      void saveCustomFolders(next);
      return next;
    });
  };

  const deleteFolder = (folderId: string) => {
    setUserFolders((prev) => {
      const next = prev.filter((f) => f.id !== folderId);
      void saveCustomFolders(next);
      return next;
    });
  };

  const removeFormFromFolder = (folderId: string, formId: string) => {
    setUserFolders((prev) => {
      const next = prev.map((f) =>
        f.id === folderId ? { ...f, forms: f.forms.filter((item) => item.id !== formId) } : f,
      );
      void saveCustomFolders(next);
      return next;
    });
  };

  const handleFolderDrop = (e: DragEvent<HTMLElement>, targetFolderId: string) => {
    e.preventDefault();
    setDragOverFolderId(null);
    const raw = e.dataTransfer.getData('application/x-mcstudio-form');
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { form: FormNode; sourceFolderId: string | null };
      if (!parsed?.form) return;
      if (parsed.sourceFolderId === targetFolderId) return;
      setUserFolders((prev) => {
        const next = prev.map((folder) => {
          // Remove from source user folder (move semantics)
          if (parsed.sourceFolderId && folder.id === parsed.sourceFolderId) {
            return { ...folder, forms: folder.forms.filter((x) => x.id !== parsed.form.id) };
          }
          // Add to target user folder
          if (folder.id === targetFolderId) {
            const exists = folder.forms.some((x) => x.id === parsed.form.id);
            const item: FormNode = exists
              ? { ...parsed.form, id: `${parsed.form.id}-${Date.now().toString(36)}` }
              : parsed.form;
            return { ...folder, forms: [item, ...folder.forms] };
          }
          return folder;
        });
        void saveCustomFolders(next);
        return next;
      });
      setCollapsed((prev) => ({ ...prev, [targetFolderId]: false }));
    } catch {
      // ignore invalid drag payload
    }
  };

  const handleImportFile = useCallback(async (f: File) => {
    try {
      let loaded: LoadedFile;
      if (f.name.toLowerCase().endsWith('.png')) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('PNG 읽기 실패')));
          reader.onerror = () => reject(new Error('PNG 읽기 실패'));
          reader.readAsDataURL(f);
        });
        const stem = f.name.replace(/\.png$/i, '').toLowerCase().replace(/[^a-z0-9_.-]+/g, '_') || 'mc_skin';
        const bytes = buildSkinBbModelBytes(dataUrl, { name: stem, slim: false });
        loaded = loadedFileFromBytes(stem, `${stem}.bbmodel`, bytes);
      } else {
        loaded = await loadBbModelFile(f);
      }
      setImportError(null);
      setCustomFiles((prev) => {
        const next = [loaded, ...prev.filter((x) => x.id !== loaded.id)];
        void saveStoredCustomModels(next.map((x) => ({ id: x.id, fileName: x.fileName, data: x.data })));
        return next;
      });
      const node = createFormNode({
        id: `custom-${loaded.id}`,
        name: loaded.id,
        modelType: 'bbmodel',
        modelId: loaded.id,
      });
      selectForm(node);
      setCollapsed((prev) => ({ ...prev, models: false }));
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const deleteCustomFile = (id: string) => {
    setCustomFiles((prev) => {
      const next = prev.filter((x) => x.id !== id);
      void saveStoredCustomModels(next.map((x) => ({ id: x.id, fileName: x.fileName, data: x.data })));
      return next;
    });
  };

  const deleteRecentForm = (id: string) => {
    setRecentForms((prev) => {
      const next = prev.filter((x) => x.id !== id);
      void saveRecentForms(next);
      return next;
    });
  };

  const loadPlayerNickname = () => {
    const nick = nickname.trim();
    if (!nick) return;
    const node = createFormNode({
      id: `player-nick-${nick.toLowerCase()}`,
      name: nick,
      modelType: 'player',
      modelId: `player:${nick}`,
    });
    selectForm(node);
    setEditorOpen(true);
  };

  const persistPreset = async (formToSave: FormNode): Promise<FormNode> => {
    const thumb = await renderFormThumbnail(formToSave, customModelMap);
    const saved: FormNode = {
      ...formToSave,
      id: formToSave.id.startsWith('preset-') ? formToSave.id : `preset-${Date.now().toString(36)}`,
      thumbnail: thumb ?? formToSave.thumbnail ?? null,
    };
    setRecentForms((prev) => {
      const next = [saved, ...prev.filter((x) => x.id !== saved.id)].slice(0, 24);
      void saveRecentForms(next);
      return next;
    });
    return saved;
  };

  const onSavePreset = async () => {
    setSaving(true);
    try {
      const saved = await persistPreset(editing);
      setSelectedCardId(saved.id);
      setEditing(saved);
    } finally {
      setSaving(false);
    }
  };

  const applySpecificForm = async (formToApply: FormNode, asNewActor: boolean) => {
    const saved = await persistPreset(formToApply);
    const customFile =
      saved.modelType === 'bbmodel'
        ? (allCustomFiles.find((f) => f.id === saved.modelId) ?? bbsFiles.find((f) => f.id === saved.modelId) ?? null)
        : null;
    onApplyToScene(saved, customFile, asNewActor);
  };

  const onApplyForm = async (asNewActor: boolean) => {
    await applySpecificForm(editing, asNewActor);
  };

  // Real-time search filter
  const q = search.trim().toLowerCase();
  const matches = useCallback(
    (f: FormNode) => !q || f.name.toLowerCase().includes(q) || f.modelId.toLowerCase().includes(q),
    [q],
  );

  const filteredRecent = useMemo(() => recentForms.filter(matches), [recentForms, matches]);
  const filteredBbsPlayers = useMemo(() => BBS_PLAYER_FORMS.filter(matches), [matches]);
  const filteredBbsEmoticons = useMemo(() => BBS_EMOTICON_FORMS.filter(matches), [matches]);
  const filteredModels = useMemo(() => customForms.filter(matches), [customForms, matches]);
  const filteredPlayers = useMemo(() => PLAYER_TEMPLATES.filter(matches), [matches]);
  const filteredMobs = useMemo(() => VANILLA_MOB_TEMPLATES.filter(matches), [matches]);
  const filteredParticles = useMemo(() => PARTICLE_TEMPLATES.filter(matches), [matches]);

  const drop = useFileDrop((f) => void handleImportFile(f));
  const rightW = editorOpen ? Math.max(340, sizes.right + 60) : 0;
  const gridStyle = { '--right-w': `${rightW}px` } as CSSProperties;

  return (
    <div
      className={`ws-dock ws-library-split${editorOpen ? '' : ' lib-no-editor'}`}
      style={gridStyle}
      data-testid="workspace-library"
    >
      <input
        ref={importInput}
        type="file"
        accept=".bbmodel,.bobj,.png"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
          e.target.value = '';
        }}
      />

      {/* Left/Center Folder-Based Asset Browser */}
      <div className={`lib-browser${drop.dragging ? ' dragging' : ''}`} {...drop.handlers}>
        {/* Top Bar: Left Search... | Right [새 폴더] [.bbmodel 임포트] [편집] */}
        <div className="lib-topbar" data-testid="lib-topbar">
          <div className="lib-search-wrap">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="text"
              className="lib-search-input pixel-font"
              data-testid="lib-search-input"
              placeholder="Search..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button type="button" className="lib-search-clear" onClick={() => setSearch('')}>
                ✕
              </button>
            )}
          </div>

          <div className="lib-topbar-actions">
            <IconTooltip label="새 폴더">
              <button
                type="button"
                className="gb-btn"
                data-testid="lib-new-folder-btn"
                onClick={createFolder}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  <line x1="12" y1="11" x2="12" y2="17" />
                  <line x1="9" y1="14" x2="15" y2="14" />
                </svg>
              </button>
            </IconTooltip>

            <IconTooltip label=".bbmodel 임포트">
              <button
                type="button"
                className="gb-btn"
                data-testid="lib-import-btn"
                onClick={() => importInput.current?.click()}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
              </button>
            </IconTooltip>

            <IconTooltip label="편집 (폼 에디터)">
              <button
                type="button"
                className={`gb-btn${editorOpen ? ' active' : ''}`}
                data-testid="lib-toggle-editor-btn"
                onClick={() => setEditorOpen((v) => !v)}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                </svg>
              </button>
            </IconTooltip>
          </div>
        </div>

        {importError && (
          <div className="error compact-msg lib-error" role="alert">
            {importError}
          </div>
        )}

        {/* Quick Pick / Apply Bar (shown whenever Form Editor pane is collapsed, e.g. via [Pick] or viewport spawn) */}
        {!editorOpen && (
          <div
            data-testid="lib-pick-bar"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 10px',
              background: 'var(--bg-surface-alt)',
              borderBottom: '1px solid var(--border-hairline)',
              flexShrink: 0,
            }}
          >
            <span className="truncate" style={{ flex: 1, fontSize: 11, color: 'var(--text-primary)' }}>
              {pickPrompt ? `${pickPrompt} · ` : ''}
              선택된 모델: <strong style={{ color: '#93c5fd' }}>{editing.name}</strong>
              <span style={{ marginLeft: 8, fontSize: 10, color: 'var(--text-muted)' }}>
                (더블클릭으로도 바로 적용)
              </span>
            </span>
            <button
              type="button"
              className="ui-btn-primary"
              style={{ width: 'auto', padding: '0 12px' }}
              data-testid="lib-pick-apply"
              onClick={() => void onApplyForm(false)}
            >
              {pickPrompt ? '✓ 여기에 소환' : '✓ 현재 모델로 적용'}
            </button>
            {!pickPrompt && (
              <button
                type="button"
                className="ui-btn-secondary"
                style={{ width: 'auto', padding: '0 10px' }}
                data-testid="lib-pick-spawn-new"
                onClick={() => void onApplyForm(true)}
              >
                + 새 모델로 소환
              </button>
            )}
            {onCancelPick && (
              <button
                type="button"
                className="ui-btn-secondary"
                style={{ width: 'auto', padding: '0 10px' }}
                onClick={onCancelPick}
              >
                취소
              </button>
            )}
          </div>
        )}

        {/* Scrollable Folder Accordion List */}
        <div className="pane-scroll lib-accordions" data-testid="lib-accordions">
          {/* 1. Pinned Top Accordion: Recent forms */}
          <section className="lib-accordion lib-accordion-pinned" data-testid="folder-recent">
            <button type="button" className="lib-acc-head" onClick={() => toggleSection('recent')}>
              <span className="lib-acc-arrow">{collapsed.recent ? '▸' : '▾'}</span>
              <span className="pixel-font">Recent forms</span>
              <span className="lib-acc-count mono">{filteredRecent.length}</span>
            </button>
            {!collapsed.recent && (
              <div className="lib-grid" data-testid="lib-recent-strip">
                {filteredRecent.length === 0 ? (
                  <div className="muted compact-empty">저장된 프리셋 없음</div>
                ) : (
                  filteredRecent.map((f) => (
                    <FormCard
                      key={f.id}
                      form={f}
                      selected={selectedCardId === f.id}
                      customModels={customModelMap}
                      onSelect={() => selectForm(f)}
                      onDoubleClick={() => void applySpecificForm(f, false)}
                      onDelete={() => deleteRecentForm(f.id)}
                    />
                  ))
                )}
              </div>
            )}
          </section>

          {/* 2. User-created Folders (CRUD + Drag & Drop target) */}
          {userFolders.map((folder) => {
            const visibleForms = folder.forms.filter(matches);
            const isOver = dragOverFolderId === folder.id;
            return (
              <section
                key={folder.id}
                className={`lib-accordion lib-user-folder${isOver ? ' drag-over' : ''}`}
                data-testid={`user-folder-${folder.id}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverFolderId(folder.id);
                }}
                onDragLeave={() => setDragOverFolderId((cur) => (cur === folder.id ? null : cur))}
                onDrop={(e) => handleFolderDrop(e, folder.id)}
              >
                <div className="lib-acc-head-row">
                  <button type="button" className="lib-acc-head flex-1" onClick={() => toggleSection(folder.id)}>
                    <span className="lib-acc-arrow">{collapsed[folder.id] ? '▸' : '▾'}</span>
                    {renamingFolderId === folder.id ? (
                      <input
                        type="text"
                        className="input-xs pixel-font"
                        autoFocus
                        value={renameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => commitRenameFolder(folder.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRenameFolder(folder.id);
                          if (e.key === 'Escape') setRenamingFolderId(null);
                        }}
                      />
                    ) : (
                      <span className="pixel-font" style={{ color: 'var(--cam-cyan)' }}>
                        📁 {folder.name}
                      </span>
                    )}
                    <span className="lib-acc-count mono">{visibleForms.length}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    title="폴더 이름 변경"
                    onClick={() => {
                      setRenamingFolderId(folder.id);
                      setRenameDraft(folder.name);
                    }}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    title="폴더 삭제"
                    onClick={() => deleteFolder(folder.id)}
                  >
                    ✕
                  </button>
                </div>

                {!collapsed[folder.id] && (
                  <div className="lib-grid">
                    {visibleForms.length === 0 ? (
                      <div className="muted compact-empty">모델 카드를 이 폴더로 드래그해 추가하세요</div>
                    ) : (
                      visibleForms.map((f) => (
                        <FormCard
                          key={f.id}
                          form={f}
                          sourceFolderId={folder.id}
                          selected={selectedCardId === f.id}
                          customModels={customModelMap}
                          onSelect={() => selectForm(f)}
                      onDoubleClick={() => void applySpecificForm(f, false)}
                          onDelete={() => removeFormFromFolder(folder.id, f.id)}
                        />
                      ))
                    )}
                  </div>
                )}
              </section>
            );
          })}

          {/* 3a. Built-in BBS Default Models (player) */}
          <section className="lib-accordion" data-testid="folder-bbs-player">
            <button type="button" className="lib-acc-head" onClick={() => toggleSection('bbs-player')}>
              <span className="lib-acc-arrow">{collapsed['bbs-player'] ? '▸' : '▾'}</span>
              <span className="pixel-font">BBS 기본 모델 (player)</span>
              <span className="lib-acc-count mono">{filteredBbsPlayers.length}</span>
            </button>
            {!collapsed['bbs-player'] && (
              <div className="lib-grid">
                {filteredBbsPlayers.map((f) => (
                  <FormCard
                    key={f.id}
                    form={f}
                    selected={selectedCardId === f.id}
                    customModels={customModelMap}
                    onSelect={() => selectForm(f)}
                    onDoubleClick={() => void applySpecificForm(f, false)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 3b. Built-in BBS Default Models (emoticons) */}
          <section className="lib-accordion" data-testid="folder-bbs-emoticons">
            <button type="button" className="lib-acc-head" onClick={() => toggleSection('bbs-emoticons')}>
              <span className="lib-acc-arrow">{collapsed['bbs-emoticons'] ? '▸' : '▾'}</span>
              <span className="pixel-font">BBS 기본 모델 (emoticons)</span>
              <span className="lib-acc-count mono">{filteredBbsEmoticons.length}</span>
            </button>
            {!collapsed['bbs-emoticons'] && (
              <div className="lib-grid">
                {filteredBbsEmoticons.map((f) => (
                  <FormCard
                    key={f.id}
                    form={f}
                    selected={selectedCardId === f.id}
                    customModels={customModelMap}
                    onSelect={() => selectForm(f)}
                    onDoubleClick={() => void applySpecificForm(f, false)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 3. Default Category: Models (.bbmodel) */}
          <section className="lib-accordion" data-testid="folder-models">
            <button type="button" className="lib-acc-head" onClick={() => toggleSection('models')}>
              <span className="lib-acc-arrow">{collapsed.models ? '▸' : '▾'}</span>
              <span className="pixel-font">Models</span>
              <span className="lib-acc-count mono">{filteredModels.length}</span>
            </button>
            {!collapsed.models && (
              <div className="lib-grid">
                {filteredModels.length === 0 ? (
                  <div className="muted compact-empty">.bbmodel 파일을 드롭하거나 상단 임포트 아이콘을 클릭하세요</div>
                ) : (
                  filteredModels.map((f) => (
                    <FormCard
                      key={f.id}
                      form={f}
                      selected={selectedCardId === f.id}
                      customModels={customModelMap}
                      onSelect={() => selectForm(f)}
                      onDoubleClick={() => void applySpecificForm(f, false)}
                      onDelete={() => deleteCustomFile(f.modelId)}
                    />
                  ))
                )}
              </div>
            )}
          </section>

          {/* 4. Default Category: Models (player) */}
          <section className="lib-accordion" data-testid="folder-players">
            <div className="lib-acc-head-row">
              <button type="button" className="lib-acc-head flex-1" onClick={() => toggleSection('players')}>
                <span className="lib-acc-arrow">{collapsed.players ? '▸' : '▾'}</span>
                <span className="pixel-font">Models (player)</span>
                <span className="lib-acc-count mono">{filteredPlayers.length}</span>
              </button>
              <div className="field-row" style={{ paddingRight: 6 }}>
                <input
                  className="input-xs"
                  style={{ width: 118 }}
                  placeholder="닉네임 스킨 로드"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadPlayerNickname()}
                />
                <button type="button" className="btn btn-xs" onClick={loadPlayerNickname} disabled={!nickname.trim()}>
                  로드
                </button>
              </div>
            </div>
            {!collapsed.players && (
              <div className="lib-grid">
                {filteredPlayers.map((f) => (
                  <FormCard
                    key={f.id}
                    form={f}
                    selected={selectedCardId === f.id}
                    customModels={customModelMap}
                    onSelect={() => selectForm(f)}
                    onDoubleClick={() => void applySpecificForm(f, false)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 5. Default Category: Vanilla Mobs */}
          <section className="lib-accordion" data-testid="folder-mobs">
            <button type="button" className="lib-acc-head" onClick={() => toggleSection('mobs')}>
              <span className="lib-acc-arrow">{collapsed.mobs ? '▸' : '▾'}</span>
              <span className="pixel-font">Vanilla Mobs</span>
              <span className="lib-acc-count mono">{filteredMobs.length}</span>
            </button>
            {!collapsed.mobs && (
              <div className="lib-grid">
                {filteredMobs.map((f) => (
                  <FormCard
                    key={f.id}
                    form={f}
                    selected={selectedCardId === f.id}
                    customModels={customModelMap}
                    onSelect={() => selectForm(f)}
                    onDoubleClick={() => void applySpecificForm(f, false)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 6. Default Category: Particles */}
          <section className="lib-accordion" data-testid="folder-particles">
            <button type="button" className="lib-acc-head" onClick={() => toggleSection('particles')}>
              <span className="lib-acc-arrow">{collapsed.particles ? '▸' : '▾'}</span>
              <span className="pixel-font">Particles</span>
              <span className="lib-acc-count mono">{filteredParticles.length}</span>
            </button>
            {!collapsed.particles && (
              <div className="lib-grid">
                {filteredParticles.map((f) => (
                  <FormCard
                    key={f.id}
                    form={f}
                    selected={selectedCardId === f.id}
                    customModels={customModelMap}
                    onSelect={() => selectForm(f)}
                    onDoubleClick={() => void applySpecificForm(f, false)}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Right Split: Real-time Form Editor & 3D Turntable Preview */}
      {editorOpen && (
        <div className="slot-right">
          <div
            className="resize-handle resize-v resize-left-edge"
            role="separator"
            aria-orientation="vertical"
            aria-label="폼 에디터 크기 조절"
            onPointerDown={startResize('right')}
          />
          <FormEditorPanel
            form={editing}
            customModels={customModelMap}
            attachableForms={attachableForms}
            saving={saving}
            onChange={setEditing}
            onSavePreset={() => void onSavePreset()}
            onApplyToScene={(asNew) => void onApplyForm(asNew)}
          />
        </div>
      )}
    </div>
  );
}
