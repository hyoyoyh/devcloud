import type { BridgeSnapshot, ConnectionState } from '../net/BridgeClient';

const LABELS: Record<ConnectionState, { text: string; icon: string; tone: string }> = {
  open: { text: '연결됨', icon: '●', tone: 'good' },
  connecting: { text: '연결 중', icon: '◐', tone: 'warning' },
  reconnecting: { text: '재연결 중', icon: '◐', tone: 'warning' },
  closed: { text: '연결 끊김', icon: '✕', tone: 'critical' },
};

export function ConnectionStatus({ url, snapshot }: { url: string; snapshot: BridgeSnapshot }) {
  const { text, icon, tone } = LABELS[snapshot.state];
  return (
    <div className="connection" data-testid="connection" data-state={snapshot.state}>
      <span className={`badge badge-${tone}`}>
        <span aria-hidden="true">{icon}</span> {text}
      </span>
      <span className="muted">{url}</span>
      {snapshot.welcome && (
        <span className="muted">
          mod {snapshot.welcome.modVersion} · {snapshot.welcome.side} · protocol v{snapshot.welcome.protocolVersion}
        </span>
      )}
      {snapshot.lastError && (
        <span className="badge badge-critical" role="alert">
          ✕ 오류 {snapshot.lastError.code}: {snapshot.lastError.message}
        </span>
      )}
    </div>
  );
}
