import { useEffect, useRef, useState } from 'react';
import type { BridgeSnapshot, ConnectionState } from '../net/BridgeClient';
import type { WorkspaceTab } from '../studio/types';
import { ProjectBar } from './ProjectBar';
import { StatsPanel } from './StatsPanel';

interface Props {
  url: string;
  snapshot: BridgeSnapshot;
  workspace: WorkspaceTab;
  onWorkspace: (tab: WorkspaceTab) => void;
  projectName: string;
  projectBusy: boolean;
  projectMessage: { ok: boolean; text: string } | null;
  onProjectName: (name: string) => void;
  onSaveProject: () => void;
  onOpenProject: (file: File) => void;
}

const WORKSPACE_TABS: { id: WorkspaceTab; label: string }[] = [
  { id: 'model', label: '모델 에디터' },
  { id: 'camera', label: '카메라 에디터' },
  { id: 'library', label: '모델 라이브러리' },
];

const STATE_META: Record<ConnectionState, { label: string; tone: string }> = {
  open: { label: '연결됨', tone: 'good' },
  connecting: { label: '연결 중', tone: 'warning' },
  reconnecting: { label: '재연결', tone: 'warning' },
  closed: { label: '끊김', tone: 'critical' },
};

/** 40px top toolbar: connection + Hz/RTT on left, 3-workspace switcher in center, project controls on right. */
export function TopBar({
  url,
  snapshot,
  workspace,
  onWorkspace,
  projectName,
  projectBusy,
  projectMessage,
  onProjectName,
  onSaveProject,
  onOpenProject,
}: Props) {
  const [statsOpen, setStatsOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!statsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setStatsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStatsOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [statsOpen]);

  const meta = STATE_META[snapshot.state];
  const hz = snapshot.status?.applyHz ?? snapshot.txHz;
  const rtt = snapshot.rttMs !== null ? `${snapshot.rttMs.toFixed(1)}ms` : '–';

  return (
    <header className="topbar">
      <div className="topbar-left" ref={popRef}>
        <span className="app-brand">MC-STUDIO</span>
        <span className="topbar-divider" />
        <button
          type="button"
          className={`status-trigger tone-${meta.tone}`}
          data-testid="connection"
          data-state={snapshot.state}
          aria-expanded={statsOpen}
          title={`${url}${snapshot.welcome ? ` · mod ${snapshot.welcome.modVersion} · v${snapshot.welcome.protocolVersion}` : ''}`}
          onClick={() => setStatsOpen((v) => !v)}
        >
          <span className="status-dot" aria-hidden="true" />
          <span>{meta.label}</span>
          <span className="status-metrics">
            {hz}Hz · {rtt}
          </span>
          <span className="status-caret" aria-hidden="true">
            {statsOpen ? '▴' : '▾'}
          </span>
        </button>
        {snapshot.lastError && (
          <span className="topbar-error" role="alert" title={snapshot.lastError.message}>
            ERR {snapshot.lastError.code}: {snapshot.lastError.message}
          </span>
        )}
        {statsOpen && (
          <div className="stats-popover" data-testid="stats-popover">
            <div className="stats-popover-head">
              <span>동기화 지표</span>
              <span className="muted">
                {url}
                {snapshot.welcome && ` · v${snapshot.welcome.protocolVersion}`}
              </span>
            </div>
            <StatsPanel snapshot={snapshot} sending={snapshot.txHz > 0} />
          </div>
        )}
      </div>

      <nav className="workspace-tabs" role="tablist" aria-label="워크스페이스">
        {WORKSPACE_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={workspace === tab.id}
            data-testid={`ws-tab-${tab.id}`}
            className={`ws-tab${workspace === tab.id ? ' active' : ''}`}
            onClick={() => onWorkspace(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <div className="topbar-right">
        <ProjectBar
          name={projectName}
          busy={projectBusy}
          message={projectMessage}
          onName={onProjectName}
          onSave={onSaveProject}
          onOpen={onOpenProject}
        />
      </div>
    </header>
  );
}
