import { useRef, useState } from 'react';
import type { BridgeSnapshot } from '../net/BridgeClient';
import { PROJECT_EXT } from '../project/project';
import { formatShortcutLabel, type ShortcutMap } from '../studio/shortcuts';
import type { EditorMode, HistoryEntry, PanelOverlay, RecentProjectMeta } from '../studio/types';
import { IconTooltip } from './ui/IconTooltip';
import {
  IconCamera,
  IconFolder,
  IconForm,
  IconHistory,
  IconModel,
  IconProjects,
  IconRedo,
  IconSave,
  IconSettings,
  IconTextures,
  IconUndo,
} from './ui/Icons';

interface Props {
  editorMode: EditorMode;
  panelOverlay: PanelOverlay;
  inLobby: boolean;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  past: readonly HistoryEntry[];
  futureCount: number;
  projectBusy: boolean;
  projectMessage: { ok: boolean; text: string } | null;
  snapshot: BridgeSnapshot;
  shortcuts: ShortcutMap;
  recentProjects?: readonly RecentProjectMeta[];
  autosaveStatus?: 'idle' | 'saving' | 'saved';
  lastSavedAt?: number | null;
  alwaysOnTop?: boolean;
  mcManagerOpen?: boolean;
  replayRecTicks?: number | null;
  onToggleAlwaysOnTop?: () => void;
  onOpenMinecraftManager?: () => void;
  onOpenRecentProject?: (meta: RecentProjectMeta) => void;
  onEditorMode: (mode: EditorMode) => void;
  onPanelOverlay: (panel: PanelOverlay) => void;
  onOpenProject: (file: File) => void;
  onOpenProjectNative?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onJumpHistory: (pastIndex: number) => void;
  onSaveProject: () => void;
}

/**
 * Global Bottom Bar (24px, #080A0D, Left-aligned):
 * [Camera editor] [Model editor] | [Open] [Undo] [Redo] [History] [Save] | [Form] [Projects] [Textures] [설정]
 * Active button uses 24px x 24px #0084FF background.
 */
export function BottomGlobalBar({
  editorMode,
  panelOverlay,
  inLobby,
  canUndo,
  canRedo,
  dirty,
  past,
  futureCount,
  projectBusy,
  projectMessage,
  snapshot,
  shortcuts,
  recentProjects = [],
  autosaveStatus = 'idle',
  lastSavedAt = null,
  alwaysOnTop,
  mcManagerOpen = false,
  replayRecTicks = null,
  onToggleAlwaysOnTop,
  onOpenMinecraftManager,
  onOpenRecentProject,
  onEditorMode,
  onPanelOverlay,
  onOpenProject,
  onOpenProjectNative,
  onUndo,
  onRedo,
  onJumpHistory,
  onSaveProject,
}: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);

  const toggleOverlay = (panel: PanelOverlay) => {
    setHistoryOpen(false);
    setRecentOpen(false);
    onPanelOverlay(panelOverlay === panel ? 'none' : panel);
  };

  const formatTimeShort = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const dotClass =
    snapshot.state === 'open' ? 'good' : snapshot.state === 'reconnecting' ? 'warn' : 'off';

  return (
    <footer className="bbs-bottom-bar" data-testid="global-bottom-bar">
      <input
        ref={fileInput}
        type="file"
        accept={PROJECT_EXT}
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onOpenProject(f);
          e.target.value = '';
        }}
      />

      {/* Left Group: Form / Projects / Textures / Settings */}
      <div className="bbs-bottom-group bbs-bottom-left">
        <IconTooltip label="Form">
          <button
            type="button"
            className={`ui-icon-btn${panelOverlay === 'form' ? ' active' : ''}`}
            data-testid="gb-form"
            onClick={() => toggleOverlay('form')}
          >
            <IconForm />
          </button>
        </IconTooltip>

        <IconTooltip label="Projects">
          <button
            type="button"
            className={`ui-icon-btn${panelOverlay === 'projects' || inLobby ? ' active' : ''}`}
            data-testid="gb-projects"
            onClick={() => toggleOverlay('projects')}
          >
            <IconProjects />
          </button>
        </IconTooltip>

        <IconTooltip label="Textures">
          <button
            type="button"
            className={`ui-icon-btn${panelOverlay === 'textures' ? ' active' : ''}`}
            data-testid="gb-textures"
            onClick={() => toggleOverlay('textures')}
          >
            <IconTextures />
          </button>
        </IconTooltip>

        <IconTooltip label="설정 / 단축키" shortcut={formatShortcutLabel(shortcuts.openSettings)}>
          <button
            type="button"
            className={`ui-icon-btn${panelOverlay === 'settings' ? ' active' : ''}`}
            data-testid="gb-settings"
            onClick={() => toggleOverlay('settings')}
          >
            <IconSettings />
          </button>
        </IconTooltip>

        {onOpenMinecraftManager && (
          <>
            <span className="bbs-bottom-sep" />
            <IconTooltip label="Minecraft 실행 및 모드·쉐이더·리소스팩 관리">
              <button
                type="button"
                className={`ui-icon-btn${mcManagerOpen ? ' active' : ''}`}
                style={{
                  width: 'auto',
                  padding: '0 10px',
                  fontSize: 11,
                  gap: 5,
                  color: snapshot.state === 'open' ? 'var(--good)' : 'var(--text-primary)',
                  border: '1px solid var(--border-hairline)',
                }}
                data-testid="gb-minecraft"
                onClick={onOpenMinecraftManager}
              >
                <span className={`bbs-status-dot ${dotClass}`} />
                <span>Minecraft</span>
              </button>
            </IconTooltip>
          </>
        )}
      </div>

      {/* Center: Save/autosave status & WebSocket status */}
      <div className="bbs-bottom-status">
        {replayRecTicks !== null && (
          <span
            className="tabular"
            data-testid="gb-replay-rec-badge"
            style={{
              padding: '1px 6px',
              background: 'rgba(224, 82, 82, 0.22)',
              border: '1px solid var(--critical)',
              color: '#fca5a5',
              fontSize: 11,
            }}
          >
            ● REC {replayRecTicks}t ({(replayRecTicks / 20).toFixed(1)}s)
          </span>
        )}
        {!inLobby && (
          <span
            className="tabular"
            data-testid="gb-save-status"
            style={{
              fontSize: 11,
              color:
                autosaveStatus === 'saving'
                  ? '#93c5fd'
                  : dirty
                    ? '#f59e0b'
                    : 'var(--text-meta)',
              marginRight: 6,
            }}
          >
            {autosaveStatus === 'saving'
              ? '자동저장 중…'
              : dirty
                ? autosaveStatus === 'saved' && lastSavedAt
                  ? `● 미저장 (자동저장 ${formatTimeShort(lastSavedAt)})`
                  : '● 미저장'
                : lastSavedAt
                  ? `저장됨 ${formatTimeShort(lastSavedAt)}`
                  : '저장됨'}
          </span>
        )}
        {projectMessage ? (
          <span style={{ color: projectMessage.ok ? 'var(--good)' : 'var(--critical)' }}>
            {projectMessage.text}
          </span>
        ) : null}
        <span className={`bbs-status-dot ${dotClass}`} />
        <span>
          {snapshot.state === 'open'
            ? `WS:25580 ${snapshot.status?.rxHz ?? 0}Hz`
            : snapshot.state === 'reconnecting'
              ? 'RECONNECTING'
              : 'OFFLINE'}
        </span>
      </div>

      {/* Right Group: Camera / Model editor | Open / Undo / Redo / History / Save / Recent / PIN */}
      <div className="bbs-bottom-group bbs-bottom-right">
        <IconTooltip label="Camera editor" shortcut={formatShortcutLabel(shortcuts.modeCamera)}>
          <button
            type="button"
            className={`ui-icon-btn${!inLobby && panelOverlay === 'none' && editorMode === 'camera' ? ' active' : ''}`}
            data-testid="gb-camera-editor"
            onClick={() => {
              setHistoryOpen(false);
              setRecentOpen(false);
              onPanelOverlay('none');
              onEditorMode('camera');
            }}
          >
            <IconCamera />
          </button>
        </IconTooltip>

        <IconTooltip label="Model editor" shortcut={formatShortcutLabel(shortcuts.modeModel)}>
          <button
            type="button"
            className={`ui-icon-btn${!inLobby && panelOverlay === 'none' && editorMode === 'model' ? ' active' : ''}`}
            data-testid="gb-model-editor"
            onClick={() => {
              setHistoryOpen(false);
              setRecentOpen(false);
              onPanelOverlay('none');
              onEditorMode('model');
            }}
          >
            <IconModel />
          </button>
        </IconTooltip>

        <span className="bbs-bottom-sep" />

        <IconTooltip label="Open" shortcut={formatShortcutLabel(shortcuts.open)}>
          <button
            type="button"
            className="ui-icon-btn"
            data-testid="gb-open"
            disabled={projectBusy}
            onClick={() => (onOpenProjectNative ? onOpenProjectNative() : fileInput.current?.click())}
          >
            <IconFolder />
          </button>
        </IconTooltip>

        <IconTooltip label="Undo" shortcut={formatShortcutLabel(shortcuts.undo)}>
          <button
            type="button"
            className="ui-icon-btn"
            data-testid="gb-undo"
            disabled={!canUndo || inLobby}
            onClick={onUndo}
          >
            <IconUndo />
          </button>
        </IconTooltip>

        <IconTooltip label="Redo" shortcut={formatShortcutLabel(shortcuts.redo)}>
          <button
            type="button"
            className="ui-icon-btn"
            data-testid="gb-redo"
            disabled={!canRedo || inLobby}
            onClick={onRedo}
          >
            <IconRedo />
          </button>
        </IconTooltip>

        <IconTooltip label="History">
          <button
            type="button"
            className={`ui-icon-btn${historyOpen ? ' active' : ''}`}
            data-testid="gb-history"
            disabled={inLobby}
            onClick={() => {
              setRecentOpen(false);
              setHistoryOpen((v) => !v);
            }}
          >
            <IconHistory />
          </button>
        </IconTooltip>

        <IconTooltip label={dirty ? 'Save*' : 'Save'} shortcut={formatShortcutLabel(shortcuts.save)}>
          <button
            type="button"
            className={`ui-icon-btn${dirty ? ' active-tint' : ''}`}
            data-testid="gb-save"
            disabled={projectBusy || inLobby}
            onClick={onSaveProject}
          >
            <IconSave />
          </button>
        </IconTooltip>

        {onOpenRecentProject && (
          <IconTooltip label="최근 프로젝트 빠르게 열기">
            <button
              type="button"
              className={`ui-icon-btn${recentOpen ? ' active' : ''}`}
              style={{ width: 'auto', padding: '0 8px', fontSize: 11 }}
              data-testid="gb-recent"
              onClick={() => {
                setHistoryOpen(false);
                setRecentOpen((v) => !v);
              }}
            >
              최근
            </button>
          </IconTooltip>
        )}

        {onToggleAlwaysOnTop && (
          <IconTooltip
            label={alwaysOnTop ? '항상 위: 켜짐 (클릭하여 끄기)' : '항상 위: 꺼짐 (클릭하여 켜기)'}
            shortcut={formatShortcutLabel(shortcuts.toggleAlwaysOnTop)}
          >
            <button
              type="button"
              className={`ui-icon-btn${alwaysOnTop ? ' active' : ''}`}
              style={{ width: 'auto', padding: '0 8px', fontSize: 11 }}
              data-testid="gb-always-on-top"
              onClick={onToggleAlwaysOnTop}
            >
              {alwaysOnTop ? 'PIN ON' : 'PIN'}
            </button>
          </IconTooltip>
        )}

        {recentOpen && onOpenRecentProject && (
          <div className="bbs-history-popover" style={{ left: 'auto', right: 0 }} data-testid="recent-popover">
            <div className="bbs-history-head">
              <span>최근 프로젝트 ({recentProjects.length})</span>
              <button type="button" className="bbs-tab-close" onClick={() => setRecentOpen(false)}>
                x
              </button>
            </div>
            <div className="bbs-history-list">
              {recentProjects.length === 0 ? (
                <div style={{ padding: '6px 8px', color: 'var(--text-muted)', fontSize: 10 }}>
                  최근 프로젝트 기록이 없습니다.
                </div>
              ) : (
                recentProjects.slice(0, 8).map((meta) => (
                  <button
                    key={meta.id}
                    type="button"
                    className="bbs-history-row"
                    title={meta.filePath ?? meta.name}
                    onClick={() => {
                      onOpenRecentProject(meta);
                      setRecentOpen(false);
                    }}
                  >
                    <span className="truncate">{meta.name}</span>
                    <span className="tabular" style={{ color: 'var(--text-meta)', fontSize: 10 }}>
                      {formatTimeShort(meta.updatedAt)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {historyOpen && !inLobby && (
          <div className="bbs-history-popover" style={{ left: 'auto', right: 0 }} data-testid="history-popover">
            <div className="bbs-history-head">
              <span>
                History ({past.length} / +{futureCount})
              </span>
              <button
                type="button"
                className="bbs-tab-close"
                onClick={() => setHistoryOpen(false)}
              >
                x
              </button>
            </div>
            <div className="bbs-history-list">
              {past.length === 0 ? (
                <div style={{ padding: '6px 8px', color: 'var(--text-muted)', fontSize: 10 }}>
                  기록된 작업 내역이 없습니다.
                </div>
              ) : (
                [...past].reverse().map((entry, revIdx) => {
                  const origIdx = past.length - 1 - revIdx;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className="bbs-history-row"
                      onClick={() => {
                        onJumpHistory(origIdx);
                        setHistoryOpen(false);
                      }}
                    >
                      <span className="truncate">{entry.label}</span>
                      <span className="tabular" style={{ color: 'var(--text-meta)', fontSize: 10 }}>
                        {new Date(entry.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </footer>
  );
}
