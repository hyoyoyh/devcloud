import { BONE_NAME } from '../protocol/packets';
import type { BbGroup } from '../bbmodel/types';
import type { PoseMap } from '../hooks/usePoseLoop';

interface Props {
  root: BbGroup;
  pose: PoseMap;
  selected: string | null;
  onSelect: (bone: string) => void;
}

/** Bone hierarchy of the loaded model. Top-level cubes without a group live in the unnamed root and have no bone. */
export function Outliner({ root, pose, selected, onSelect }: Props) {
  if (root.children.length === 0) return <p className="muted small">이 모델에는 본(그룹)이 없습니다.</p>;
  return (
    <ul className="outliner" role="tree" aria-label="본 계층">
      {root.children.map((g, i) => (
        <Node key={`${g.name}-${i}`} group={g} pose={pose} selected={selected} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function Node({ group, pose, selected, onSelect }: Omit<Props, 'root'> & { group: BbGroup }) {
  // The mod only accepts [A-Za-z0-9_.-]{1,64}; other names cannot be posed in game.
  const sendable = BONE_NAME.test(group.name);
  return (
    <li role="treeitem" aria-expanded={group.children.length > 0 ? true : undefined} aria-selected={selected === group.name}>
      <button
        type="button"
        className={`bone${selected === group.name ? ' active' : ''}${pose[group.name] ? ' edited' : ''}`}
        disabled={!sendable}
        title={sendable ? undefined : '게임에서 사용할 수 없는 본 이름입니다 (영문, 숫자, _ . - 만 가능)'}
        onClick={() => onSelect(group.name)}
      >
        {group.name || '(이름 없음)'}
        {group.cubes.length > 0 && <span className="muted"> · {group.cubes.length}</span>}
      </button>
      {group.children.length > 0 && (
        <ul role="group">
          {group.children.map((g, i) => (
            <Node key={`${g.name}-${i}`} group={g} pose={pose} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}
