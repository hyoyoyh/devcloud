import { useState } from 'react';
import { MODEL_ID } from '../protocol/packets';

interface Props {
  disabled: boolean;
  onApply: (modelId: string) => void;
}

export function ModelPanel({ disabled, onApply }: Props) {
  const [modelId, setModelId] = useState('player');
  const valid = MODEL_ID.test(modelId);
  const apply = () => valid && onApply(modelId);
  return (
    <section className="card">
      <h2>모델</h2>
      <div className="row">
        <input
          className="model-input"
          data-testid="model-id"
          list="model-presets"
          value={modelId}
          onChange={(e) => setModelId(e.target.value.trim())}
          onKeyDown={(e) => e.key === 'Enter' && apply()}
          aria-invalid={!valid}
        />
        <datalist id="model-presets">
          <option value="player" />
          <option value="player:Notch" />
          <option value="bbmodel:" />
        </datalist>
        <button type="button" data-testid="apply-model" disabled={disabled || !valid} onClick={apply}>
          적용
        </button>
      </div>
      <p className="muted small">
        <code>player</code> 기본/자기 스킨 · <code>player:&lt;이름&gt;</code> 해당 계정 스킨 ·{' '}
        <code>bbmodel:&lt;id&gt;</code> <code>.minecraft/mcstudio/models/&lt;id&gt;.bbmodel</code>
        {!valid && <span className="invalid"> · 형식이 올바르지 않습니다</span>}
      </p>
    </section>
  );
}
