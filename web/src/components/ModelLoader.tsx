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

/** Drop target + file picker for .bbmodel, with the upload result reported by the mod. */
export function ModelLoader({ file, error, uploadStatus, connected, onFile, onApply }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const { dragging, handlers } = useFileDrop(onFile);
  const status = file && uploadStatus?.modelId === file.id ? uploadStatus : null;

  return (
    <div className={`dropzone${dragging ? ' dragging' : ''}`} {...handlers} data-testid="dropzone">
      <p>
        <strong>.bbmodel</strong> 파일을 이 영역이나 뷰포트에 드롭
      </p>
      <input
        ref={input}
        type="file"
        accept=".bbmodel"
        hidden
        data-testid="file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = ''; // allow re-selecting the same file after editing it in Blockbench
        }}
      />
      <button type="button" onClick={() => input.current?.click()}>
        파일 선택
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {file && (
        <p className="muted small">
          <code>bbmodel:{file.id}</code> · {file.fileName} · {(file.data.length / 1024).toFixed(1)} KiB
          <br />
          {!connected && '모드에 연결되면 업로드됩니다.'}
          {connected && !status && '업로드 중…'}
          {status?.ok && '✓ 모드에 등록됨'}
          {status && !status.ok && <span className="error">모드가 거부함: {status.message}</span>}
        </p>
      )}
      {file && (
        <button type="button" disabled={!connected} onClick={onApply}>
          선택한 대상에 적용
        </button>
      )}
    </div>
  );
}
