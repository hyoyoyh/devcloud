import { BONE_NAME } from '../protocol/packets';
import type { BbGroup } from '../bbmodel/types';
import type { PoseMap } from '../hooks/usePoseLoop';

interface Props {
  root: BbGroup;
  pose: PoseMap;
  selected: string | null;
  onSelect: (bone: string) => void;
}

/** Bone hierarchy of the loaded model. */
export function Outliner({ root, pose, selected, onSelect }: Props) {
  if (root.children.length === 0) return <p className="muted compact-empty">본 없음</p>;
  return (
    <ul className="outliner" role="tree" aria-label="본 계층">
      {root.children.map((g, i) => (
        <Node key={`${g.name}-${i}`} group={g} pose={pose} selected={selected} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function Node({ group, pose, selected, onSelect }: Omit<Props, 'root'> & { group: BbGroup }) {
  const sendable = BONE_NAME.test(group.name);
  return (
    <li role="treeitem" aria-expanded={group.children.length > 0 ? true : undefined} aria-selected={selected === group.name}>
      <button
        type="button"
        className={`bone${selected === group.name ? ' active' : ''}${pose[group.name] ? ' edited' : ''}`}
        disabled={!sendable}
        title={sendable ? group.name : '사용 불가 본 이름'}
        onClick={() => onSelect(group.name)}
      >
        <span className="bone-name">{group.name || '(unnamed)'}</span>
        {group.cubes.length > 0 && <span className="bone-count">{group.cubes.length}</span>}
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
