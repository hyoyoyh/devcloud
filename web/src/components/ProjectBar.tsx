import { useRef } from 'react';
import { PROJECT_EXT } from '../project/project';

interface Props {
  name: string;
  busy: boolean;
  /** Keys or camera keys changed since the last save / open (a reload would lose them). */
  unsaved: boolean;
  message: { ok: boolean; text: string } | null;
  onName: (name: string) => void;
  onSave: () => void;
  onOpen: (file: File) => void;
}

/** Compact topbar controls for saving / opening .mcstudio projects. */
export function ProjectBar({ name, busy, message, onName, onSave, onOpen }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="project-bar" data-testid="project-bar">
      {message && (
        <span
          className={`project-msg ${message.ok ? 'muted' : 'error'}`}
          role={message.ok ? 'status' : 'alert'}
          data-testid="project-message"
          title={message.text}
        >
          {message.text}
        </span>
      )}
      <input
        className="input project-name"
        aria-label="프로젝트 이름"
        data-testid="project-name"
        value={name}
        onChange={(e) => onName(e.target.value)}
      />
      <button type="button" className="btn" data-testid="project-save" disabled={busy} onClick={onSave} title={`${PROJECT_EXT} 저장`}>
        저장
      </button>
      <button type="button" className="btn" data-testid="project-open" disabled={busy} onClick={() => input.current?.click()} title={`${PROJECT_EXT} 불러오기`}>
        불러오기
      </button>
      <input
        ref={input}
        type="file"
        accept={PROJECT_EXT}
        hidden
        data-testid="project-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onOpen(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}
