import type { BridgeSnapshot } from '../net/BridgeClient';

const TARGET_HZ = 60;

function Tile({ label, value, unit, tone, testId }: { label: string; value: string; unit?: string; tone?: string; testId: string }) {
  return (
    <div className="tile" data-testid={testId}>
      <div className="tile-label">{label}</div>
      <div className="tile-value">
        {value}
        {unit && <span className="tile-unit"> {unit}</span>}
      </div>
      {tone && <div className={`tile-tone tone-${tone}`}>{tone === 'good' ? '● 정상' : '▲ 60 미만'}</div>}
    </div>
  );
}

/** Values within this margin of 60 Hz count as on-target (1 s windows are never exact). */
const hzTone = (hz: number) => (hz >= TARGET_HZ - 3 ? 'good' : 'warning');

export function StatsPanel({ snapshot, sending }: { snapshot: BridgeSnapshot; sending: boolean }) {
  const s = snapshot.status;
  const dash = '–';
  const lag = s && snapshot.lastSentSeq > 0 ? Math.max(0, snapshot.lastSentSeq - s.lastAppliedSeq) : null;
  return (
    <section className="card">
      <h2>동기화 지표</h2>
      <div className="tiles">
        <Tile testId="tx-hz" label="웹 송신" value={String(snapshot.txHz)} unit="Hz" tone={sending ? hzTone(snapshot.txHz) : undefined} />
        <Tile testId="rx-hz" label="모드 수신" value={s ? String(s.rxHz) : dash} unit="Hz" tone={s && sending ? hzTone(s.rxHz) : undefined} />
        <Tile testId="apply-hz" label="렌더 반영" value={s ? String(s.applyHz) : dash} unit="Hz" tone={s && sending ? hzTone(s.applyHz) : undefined} />
        <Tile testId="rtt" label="왕복 지연 (RTT)" value={snapshot.rttMs !== null ? snapshot.rttMs.toFixed(1) : dash} unit="ms" />
        <Tile testId="seq-lag" label="seq 차이 (송신−반영)" value={lag !== null ? String(lag) : dash} />
        <Tile testId="target" label="선택된 엔티티" value={s ? (s.targetFound ? '로드됨' : '없음') : dash} />
      </div>
      <p className="muted small target-desc" data-testid="target-desc">
        {s?.targetDesc ? `선택: ${s.targetDesc}` : '선택 정보 없음'}
      </p>
      <p className="muted small">
        웹 송신, 모드 수신, 렌더 반영이 모두 60Hz 근처이고 seq 차이가 0~2라면 지연 없이 동기화되고 있는 것입니다.
        렌더 반영 Hz는 대상이 화면에 그려질 때만 올라갑니다 (내 플레이어는 F5 3인칭). 프레임 건너뜀(소켓 적체):{' '}
        {snapshot.droppedFrames}
      </p>
    </section>
  );
}
