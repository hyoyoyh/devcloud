import { useState } from 'react';
import type { LoadedFile } from '../bbmodel/loadFile';
import { HUMANOID_BONES, type PoseMap } from '../hooks/usePoseLoop';
import { BONE_NAME, Target, type ModelStatus } from '../protocol/packets';
import { ModelLoader } from './ModelLoader';
import { ModelPanel } from './ModelPanel';
import { Outliner } from './Outliner';

interface Props {
  target: Target;
  file: LoadedFile | null;
  fileError: string | null;
  uploadStatus: ModelStatus | null;
  connected: boolean;
  pose: PoseMap;
  bone: string;
  onTarget: (t: Target) => void;
  onFile: (f: File) => void;
  onApplyUploaded: () => void;
  onApplyModelId: (id: string) => void;
  onSelectBone: (bone: string) => void;
}

/** Left docking sidebar: target + model/morph controls on top, bone outliner filling the remaining height. */
export function SidebarLeft({
  target,
  file,
  fileError,
  uploadStatus,
  connected,
  pose,
  bone,
  onTarget,
  onFile,
  onApplyUploaded,
  onApplyModelId,
  onSelectBone,
}: Props) {
  const [customBones, setCustomBones] = useState<string[]>([]);
  const [newBone, setNewBone] = useState('');

  const addBone = () => {
    const name = newBone.trim();
    if (!BONE_NAME.test(name)) return;
    if (!customBones.includes(name) && !(HUMANOID_BONES as readonly string[]).includes(name)) {
      setCustomBones([...customBones, name]);
    }
    onSelectBone(name);
    setNewBone('');
  };

  return (
    <aside className="pane pane-left">
      <div className="pane-section">
        <div className="pane-header">대상 · 모델</div>
        <div className="pane-body compact-stack">
          <div className="field-row">
            <span className="field-label">대상</span>
            <select
              className="input flex-1"
              data-testid="target-select"
              value={target}
              onChange={(e) => onTarget(Number(e.target.value) as Target)}
            >
              <option value={Target.SELECTED}>선택된 엔티티</option>
              <option value={Target.PLAYER}>내 플레이어</option>
            </select>
          </div>
          <ModelLoader
            file={file}
            error={fileError}
            uploadStatus={uploadStatus}
            connected={connected}
            onFile={onFile}
            onApply={onApplyUploaded}
          />
          <ModelPanel disabled={!connected} onApply={onApplyModelId} />
        </div>
      </div>

      <div className="pane-section pane-grow">
        <div className="pane-header">
          <span>아웃라이너</span>
          <span className="muted">{file ? file.id : '휴머노이드'}</span>
        </div>
        <div className="pane-scroll">
          {file ? (
            <Outliner root={file.model.root} pose={pose} selected={bone} onSelect={onSelectBone} />
          ) : (
            <div className="humanoid-list">
              <div className="outliner" role="tablist" aria-label="본 선택">
                {[...HUMANOID_BONES, ...customBones].map((name) => (
                  <button
                    type="button"
                    role="tab"
                    key={name}
                    aria-selected={bone === name}
                    className={`bone${bone === name ? ' active' : ''}${pose[name] ? ' edited' : ''}`}
                    onClick={() => onSelectBone(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <div className="inline-add">
                <input
                  className="input flex-1"
                  placeholder="본 이름 추가"
                  value={newBone}
                  onChange={(e) => setNewBone(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addBone()}
                />
                <button type="button" className="btn" onClick={addBone} disabled={!BONE_NAME.test(newBone.trim())}>
                  +
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
