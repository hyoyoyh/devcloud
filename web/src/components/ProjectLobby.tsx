import { useRef, useState } from 'react';
import type { NativeAutosaveMeta } from '../platform/tauri';
import { PROJECT_EXT } from '../project/project';
import type { ProjectTab, RecentProjectMeta } from '../studio/types';

interface Props {
  tabs: readonly ProjectTab[];
  recentProjects: readonly RecentProjectMeta[];
  autosaveRecovery?: NativeAutosaveMeta | null;
  onCreateProject: (name: string) => void;
  onOpenProjectFile: (file: File) => void;
  onOpenProjectNative?: () => void;
  onRecoverAutosave?: () => void;
  onDismissAutosave?: () => void;
  onSelectTab: (tabId: string) => void;
  onOpenRecent: (meta: RecentProjectMeta) => void;
  onOpenMinecraftManager?: () => void;
}

/**
 * Lobby Screen (UI_SPEC.md):
 * Centered 520px sharp card (#14171B, 1px #262B33).
 * Left: + Create (immediately creates project & switches to Camera Editor), Open projects list.
 * Right: Recent Projects list.
 */
export function ProjectLobby({
  tabs,
  recentProjects,
  autosaveRecovery = null,
  onCreateProject,
  onOpenProjectFile,
  onOpenProjectNative,
  onRecoverAutosave,
  onDismissAutosave,
  onSelectTab,
  onOpenRecent,
  onOpenMinecraftManager,
}: Props) {
  const projectTabs = tabs.filter((t) => t.kind === 'project');
  const [newName, setNewName] = useState(`Project-${projectTabs.length + 1}`);
  const [showOpenList, setShowOpenList] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const handleCreate = () => {
    const trimmed = newName.trim() || `Project-${projectTabs.length + 1}`;
    onCreateProject(trimmed);
  };

  return (
    <div className="bbs-lobby-host" data-testid="project-lobby">
      <input
        ref={fileInput}
        type="file"
        accept={PROJECT_EXT}
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onOpenProjectFile(f);
          e.target.value = '';
        }}
      />

      <div className="bbs-lobby-card">
        {/* Left: + Create & Open projects list */}
        <section className="bbs-lobby-col bbs-lobby-left">
          <div className="bbs-lobby-heading">MC-STUDIO PROJECTS</div>

          <input
            type="text"
            className="bbs-text-input"
            data-testid="lobby-project-name"
            placeholder="Project name..."
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreate();
            }}
          />

          <button
            type="button"
            className="ui-btn-primary"
            data-testid="lobby-create-btn"
            onClick={handleCreate}
          >
            + Create
          </button>

          <button
            type="button"
            className="ui-btn-secondary"
            style={{ width: '100%' }}
            data-testid="lobby-open-btn"
            onClick={() => setShowOpenList((v) => !v)}
          >
            Open projects list
          </button>

          <button
            type="button"
            className="ui-btn-secondary"
            style={{ width: '100%' }}
            onClick={() => (onOpenProjectNative ? onOpenProjectNative() : fileInput.current?.click())}
          >
            Import {PROJECT_EXT} file
          </button>

          {onOpenMinecraftManager && (
            <button
              type="button"
              className="ui-btn-secondary"
              style={{
                width: '100%',
                borderColor: 'rgba(46, 204, 113, 0.5)',
                color: '#86efac',
              }}
              data-testid="lobby-minecraft-btn"
              onClick={onOpenMinecraftManager}
            >
              ▶ Minecraft 실행 / 모드·쉐이더
            </button>
          )}

          {autosaveRecovery && onRecoverAutosave && (
            <div
              data-testid="autosave-recovery-banner"
              style={{
                marginTop: 6,
                padding: '8px 10px',
                border: '1px solid #1d4ed8',
                background: 'rgba(29, 78, 216, 0.14)',
                fontSize: 11,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ color: '#93c5fd', fontWeight: 600 }}>자동 저장 복구 가능</div>
              <div className="truncate" style={{ color: 'var(--text-primary)' }} title={autosaveRecovery.projectName}>
                {autosaveRecovery.projectName} ({new Date(autosaveRecovery.savedAtMs).toLocaleTimeString()})
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="ui-btn-primary"
                  style={{ flex: 1, padding: '4px 8px' }}
                  data-testid="autosave-recover-btn"
                  onClick={onRecoverAutosave}
                >
                  복구
                </button>
                {onDismissAutosave && (
                  <button
                    type="button"
                    className="ui-btn-secondary"
                    style={{ padding: '4px 8px' }}
                    data-testid="autosave-dismiss-btn"
                    onClick={onDismissAutosave}
                  >
                    무시
                  </button>
                )}
              </div>
            </div>
          )}

          {showOpenList && (
            <div className="bbs-lobby-list">
              {projectTabs.length === 0 ? (
                <div style={{ padding: '6px 8px', color: 'var(--text-muted)', fontSize: 10 }}>
                  열린 프로젝트가 없습니다.
                </div>
              ) : (
                projectTabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="bbs-lobby-row"
                    onClick={() => onSelectTab(t.id)}
                  >
                    <span className="truncate">
                      {t.name}
                      {t.dirty ? '*' : ''}
                    </span>
                    <span className="tabular" style={{ color: 'var(--text-meta)', fontSize: 10 }}>
                      A:{t.state.actors.length} C:{t.state.cameraClips.length}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </section>

        {/* Right: Recent Projects */}
        <section className="bbs-lobby-col">
          <div className="bbs-lobby-heading">Recent Projects</div>

          <div className="bbs-lobby-list" style={{ flex: 1 }}>
            {recentProjects.length === 0 ? (
              <>
                <button
                  type="button"
                  className="bbs-lobby-row"
                  onClick={() => onCreateProject('Project-1')}
                >
                  <span>Project-1</span>
                  <span style={{ color: 'var(--text-meta)', fontSize: 10 }}>Template</span>
                </button>
                <div style={{ padding: '6px 8px', color: 'var(--text-muted)', fontSize: 10 }}>
                  프로젝트를 생성하거나 저장하면 최근 목록에 기록됩니다.
                </div>
              </>
            ) : (
              recentProjects.map((meta) => (
                <button
                  key={meta.id}
                  type="button"
                  className="bbs-lobby-row"
                  data-testid={`recent-project-${meta.name}`}
                  title={meta.filePath ?? meta.name}
                  onClick={() => onOpenRecent(meta)}
                >
                  <span className="truncate">{meta.name}</span>
                  <span className="tabular" style={{ color: 'var(--text-meta)', fontSize: 10 }}>
                    {new Date(meta.updatedAt).toLocaleDateString()}
                  </span>
                </button>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
