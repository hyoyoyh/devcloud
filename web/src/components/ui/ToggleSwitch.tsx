interface Props {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  'aria-label'?: string;
  'data-testid'?: string;
}

/**
 * UI_SPEC.md ToggleSwitch:
 * 28px x 14px sharp rectangle.
 * ON: #0084FF left + #FFFFFF right square knob.
 * OFF: #6C7582 left knob + #0C0E11 right.
 */
export function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  'aria-label': ariaLabel,
  'data-testid': testId,
}: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      className={`ui-toggle${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="ui-toggle-knob" />
    </button>
  );
}
