import { useRef } from 'react';
import type { LoadedFile } from '../bbmodel/loadFile';
import { useFileDrop } from '../hooks/useFileDrop';
import type { ModelStatus } from '../protocol/packets';

interface Props {
  file: LoadedFile | null;
  error: string | null;
  uploadStatus: ModelStatus | null;
  connected: boolean;
  onFile: (file: File) => void;
  onApply: () => void;
}

/** Compact .bbmodel drop target + file picker + upload status. */
export function ModelLoader({ file, error, uploadStatus, connected, onFile, onApply }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const { dragging, handlers } = useFileDrop(onFile);
  const status = file && uploadStatus?.modelId === file.id ? uploadStatus : null;

  return (
    <div className={`dropzone${dragging ? ' dragging' : ''}`} {...handlers} data-testid="dropzone">
      <div className="dropzone-row">
        <button type="button" className="btn flex-1" onClick={() => input.current?.click()}>
          .bbmodel / .bobj 열기
        </button>
        {file && (
          <button type="button" className="btn btn-accent" disabled={!connected} onClick={onApply} title="선택 대상에 적용">
            적용
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept=".bbmodel,.bobj"
        hidden
        data-testid="file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      {error && (
        <div className="error compact-msg" role="alert">
          {error}
        </div>
      )}
      {file && (
        <div className="compact-msg muted">
          <span className="mono">{file.id}</span> · {(file.data.length / 1024).toFixed(0)}K ·{' '}
          {!connected && '대기'}
          {connected && !status && '업로드 중'}
          {status?.ok && <span className="tone-good">등록됨</span>}
          {status && !status.ok && <span className="error">{status.message}</span>}
        </div>
      )}
    </div>
  );
}
