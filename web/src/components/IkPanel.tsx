interface Props {
  enabled: boolean;
  /** IK needs a loaded model: the chain follows the bbmodel bone hierarchy. */
  hasModel: boolean;
  /** Bones above the effector that may rotate (1..max). */
  rotated: number;
  maxRotated: number;
  /** Resolved chain [root-most rotated bone, …, effector]; shorter than 2 means the selected bone has no parent. */
  chain: string[];
  onEnabled: (on: boolean) => void;
  onRotated: (n: number) => void;
}

/** FABRIK IK mode: the selected bone is the wrist/ankle (effector); dragging its target rotates the bones above it. */
export function IkPanel({ enabled, hasModel, rotated, maxRotated, chain, onEnabled, onRotated }: Props) {
  const valid = chain.length >= 2;
  return (
    <section className="card" data-testid="ik-panel">
      <h2>IK (FABRIK)</h2>
      <div className="row">
        <label className="toggle">
          <input type="checkbox" data-testid="ik-toggle" checked={enabled} disabled={!hasModel} onChange={(e) => onEnabled(e.target.checked)} />
          IK 모드
        </label>
        <label>
          회전할 상위 본 수{' '}
          <input
            className="num"
            type="number"
            data-testid="ik-count"
            min={1}
            max={Math.max(1, maxRotated)}
            value={rotated}
            disabled={!enabled}
            onChange={(e) => onRotated(Math.max(1, Math.min(Math.max(1, maxRotated), Math.floor(Number(e.target.value)) || 1)))}
          />
        </label>
      </div>
      {!hasModel ? (
        <p className="muted small">.bbmodel을 불러오면 사용할 수 있습니다.</p>
      ) : enabled ? (
        valid ? (
          <p className="muted small" data-testid="ik-chain">
            {chain.slice(0, -1).join(' → ')} → <strong>{chain[chain.length - 1]}</strong> (타겟). 뷰포트의 이동 기즈모를 드래그하세요.
          </p>
        ) : (
          <p className="muted small">상위 본이 있는 본(손목/발목)을 선택하세요. 선택한 본이 타겟이 됩니다.</p>
        )
      ) : (
        <p className="muted small">손목/발목 본을 선택하고 켜면, 타겟을 끌어 상위 관절 회전을 자동으로 계산합니다.</p>
      )}
    </section>
  );
}
