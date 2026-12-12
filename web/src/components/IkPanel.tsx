/** Chain length range: number of parent bones above the effector that join the IK chain. */
export const IK_CHAIN_MIN = 2;
export const IK_CHAIN_MAX = 5;

interface Props {
  enabled: boolean;
  /** IK needs a loaded model: the chain follows the bbmodel bone hierarchy. */
  hasModel: boolean;
  /** Parent bones above the effector that join the chain (IK_CHAIN_MIN..IK_CHAIN_MAX). */
  rotated: number;
  /** Parents the selected bone really has; a shorter hierarchy shortens the chain. */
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
          체인 길이 (상위 부모 본){' '}
          <input
            className="num"
            type="number"
            data-testid="ik-count"
            aria-label="체인 길이"
            min={IK_CHAIN_MIN}
            max={IK_CHAIN_MAX}
            value={rotated}
            disabled={!enabled}
            onChange={(e) => {
              const n = Math.floor(Number(e.target.value));
              if (Number.isFinite(n)) onRotated(Math.max(IK_CHAIN_MIN, Math.min(IK_CHAIN_MAX, n)));
            }}
          />
        </label>
      </div>
      {!hasModel ? (
        <p className="muted small">.bbmodel을 불러오면 사용할 수 있습니다.</p>
      ) : enabled ? (
        valid ? (
          <p className="muted small" data-testid="ik-chain">
            {chain.slice(0, -1).join(' → ')} → <strong>{chain[chain.length - 1]}</strong> (타겟). 뷰포트의 이동 기즈모를
            드래그하세요.
            {maxRotated < rotated && <span> 이 본 위에는 부모가 {maxRotated}개뿐이라 체인이 짧아졌습니다.</span>}
            {chain.length >= 3 && (
              <span data-testid="ik-pole-hint">
                {' '}
                <span className="pole-dot">●</span> 주황 구체(폴 타겟)를 끌면 팔꿈치/무릎이 그쪽으로 굽습니다.
              </span>
            )}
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
