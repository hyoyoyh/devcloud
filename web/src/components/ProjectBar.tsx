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

/** Save / open a .mcstudio project (models + bone timeline + camera track). */
export function ProjectBar({ name, busy, unsaved, message, onName, onSave, onOpen }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="project-bar" data-testid="project-bar">
      <input
        className="model-input project-name"
        aria-label="프로젝트 이름"
        data-testid="project-name"
        value={name}
        onChange={(e) => onName(e.target.value)}
      />
      <button type="button" data-testid="project-save" disabled={busy} onClick={onSave}>
        💾 저장 ({PROJECT_EXT})
      </button>
      {unsaved && (
        <span className="small warning-text" data-testid="project-unsaved" title="새로고침하거나 탭을 닫으면 사라집니다">
          ● 저장 안 됨
        </span>
      )}
      <button type="button" data-testid="project-open" disabled={busy} onClick={() => input.current?.click()}>
        📂 불러오기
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
      {message && (
        <span className={`small ${message.ok ? 'muted' : 'error'}`} role={message.ok ? 'status' : 'alert'} data-testid="project-message">
          {message.text}
        </span>
      )}
    </div>
  );
}
