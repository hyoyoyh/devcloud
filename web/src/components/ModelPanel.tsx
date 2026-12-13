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
    <div className="field-row">
      <input
        className="input flex-1"
        data-testid="model-id"
        list="model-presets"
        placeholder="player / bbmodel:id"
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
      <button type="button" className="btn" data-testid="apply-model" disabled={disabled || !valid} onClick={apply}>
        모프
      </button>
    </div>
  );
}
