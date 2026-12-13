/** Chain length range: number of parent bones above the effector that join the IK chain. */
export const IK_CHAIN_MIN = 2;
export const IK_CHAIN_MAX = 5;

interface Props {
  enabled: boolean;
  hasModel: boolean;
  rotated: number;
  maxRotated: number;
  chain: string[];
  onEnabled: (on: boolean) => void;
  onRotated: (n: number) => void;
}

/** Compact FABRIK IK settings (rendered inside the right inspector tab). */
export function IkPanel({ enabled, hasModel, rotated, maxRotated, chain, onEnabled, onRotated }: Props) {
  const valid = chain.length >= 2;
  return (
    <div className="pane-body compact-stack" data-testid="ik-panel">
      <div className="field-row">
        <label className="toggle">
          <input type="checkbox" data-testid="ik-toggle" checked={enabled} disabled={!hasModel} onChange={(e) => onEnabled(e.target.checked)} />
          IK 활성화
        </label>
        <span className="spacer" />
        <label className="field-inline">
          <span className="muted">체인</span>
          <input
            className="input num-sm"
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
      {hasModel && enabled && valid && (
        <div className="compact-msg muted" data-testid="ik-chain">
          <span className="mono">{chain.join(' → ')}</span>
          {maxRotated < rotated && <span> (상위 {maxRotated}본)</span>}
          {chain.length >= 3 && (
            <span data-testid="ik-pole-hint">
              {' '}
              · <span className="pole-dot">●</span> 폴 활성
            </span>
          )}
        </div>
      )}
      {hasModel && enabled && !valid && <div className="compact-msg muted">상위 본이 있는 말단 본 선택</div>}
      {!hasModel && <div className="compact-msg muted">.bbmodel 필요</div>}
    </div>
  );
}
