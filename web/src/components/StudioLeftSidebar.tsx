import { useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { LoadedFile } from '../bbmodel/loadFile';
import type { PoseMap } from '../hooks/usePoseLoop';
import { Target } from '../protocol/packets';
import type { Actor, CameraClip, CameraClipMode, EditorMode } from '../studio/types';
import { Outliner } from './Outliner';
import { ContextMenu } from './ui/ContextMenu';
import { IconTooltip } from './ui/IconTooltip';
import { IconCamera, IconDopeSheet, IconPlus, IconTrash } from './ui/Icons';

const MODE_OPTIONS: ReadonlyArray<{ value: CameraClipMode; label: string }> = [
  { value: 'path', label: 'Path' },
  { value: 'idle', label: 'Idle' },
  { value: 'look_at', label: 'Look At' },
  { value: 'first_person', label: 'First Person' },
  { value: 'orbit', label: 'Orbit' },
];

interface Props {
  editorMode: EditorMode;
  // Camera mode
  cameraClips: readonly CameraClip[];
  activeClip: CameraClip;
  onSelectClip: (id: string) => void;
  onAddClip: () => void;
  onDuplicateClip: (id: string) => void;
  onDeleteClip: (id: string) => void;
  onMoveClipOrder: (id: string, dir: -1 | 1) => void;
  onUpdateClip: (id: string, updater: (c: CameraClip) => CameraClip) => void;
  onSeek: (frame: number) => void;
  onAddCameraKey: () => void;
  onDeleteCameraKey: (localFrame: number) => void;
  // Model mode
  actors: readonly Actor[];
  activeActor: Actor;
  file: LoadedFile | null;
  pose: PoseMap;
  selectedBone: string;
  keyedBones: Set<string>;
  onSelectActor: (actorId: string) => void;
  onAddActor: (pos?: [number, number, number]) => void;
  onDeleteActor: (actorId: string) => void;
  onDespawnActor?: (actorId: string) => void;
  onSelectBone: (bone: string) => void;
  onPickModelForm: () => void;
  onEditModelForm: () => void;
}

/**
 * Left Sidebar (default 240px):
 * - Camera editor: Top icon tabs [Dope sheet] and [Cameras].
 * - Model editor: Models list (selected row #0084FF full fill + right mini thumbnail),
 *   right-click "Add a model" (origin), Bone Outliner, sticky bottom [Pick] / [Edit].
 */
export function StudioLeftSidebar({
  editorMode,
  cameraClips,
  activeClip,
  onSelectClip,
  onAddClip,
  onDuplicateClip,
  onDeleteClip,
  onMoveClipOrder,
  onUpdateClip,
  onSeek,
  onAddCameraKey,
  onDeleteCameraKey,
  actors,
  activeActor,
  file,
  pose,
  selectedBone,
  keyedBones,
  onSelectActor,
  onAddActor,
  onDeleteActor,
  onDespawnActor,
  onSelectBone,
  onPickModelForm,
  onEditModelForm,
}: Props) {
  const [camTab, setCamTab] = useState<'dope' | 'cameras'>('cameras');
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; actorId?: string } | null>(null);

  if (editorMode === 'camera') {
    return (
      <aside className="bbs-pane bbs-pane-left" data-testid="left-sidebar-camera">
        <div className="bbs-pane-tabs">
          <IconTooltip label="Dope sheet" placement="bottom">
            <button
              type="button"
              className={`bbs-pane-tab${camTab === 'dope' ? ' active' : ''}`}
              style={{ width: '100%' }}
              data-testid="left-cam-tab-dope"
              onClick={() => setCamTab('dope')}
            >
              <IconDopeSheet />
              <span>Dope sheet</span>
            </button>
          </IconTooltip>
          <IconTooltip label="Cameras" placement="bottom">
            <button
              type="button"
              className={`bbs-pane-tab${camTab === 'cameras' ? ' active' : ''}`}
              style={{ width: '100%' }}
              data-testid="left-cam-tab-cameras"
              onClick={() => setCamTab('cameras')}
            >
              <IconCamera />
              <span>Cameras</span>
            </button>
          </IconTooltip>
        </div>

        {camTab === 'cameras' ? (
          <>
            <div className="bbs-pane-header">
              <span>Cameras ({cameraClips.length})</span>
              <div style={{ display: 'inline-flex', gap: 2 }}>
                <IconTooltip label="Add Camera" placement="bottom">
                  <button type="button" className="ui-icon-btn" style={{ width: 20, height: 20 }} onClick={onAddClip}>
                    <IconPlus />
                  </button>
                </IconTooltip>
                <IconTooltip label="Delete Camera" placement="bottom">
                  <button
                    type="button"
                    className="ui-icon-btn"
                    style={{ width: 20, height: 20 }}
                    disabled={cameraClips.length <= 1}
                    onClick={() => onDeleteClip(activeClip.id)}
                  >
                    <IconTrash />
                  </button>
                </IconTooltip>
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto' }}>
              {cameraClips.map((clip, idx) => (
                <div
                  key={clip.id}
                  className={`bbs-list-row${clip.id === activeClip.id ? ' active' : ''}`}
                  onClick={() => onSelectClip(clip.id)}
                >
                  <span className="truncate flex-1">{clip.name}</span>
                  <span className="tabular" style={{ fontSize: 10, opacity: 0.8 }}>
                    {clip.startFrame}-{clip.startFrame + clip.duration}f
                  </span>
                  <button
                    type="button"
                    className="bbs-tab-close"
                    disabled={idx === 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveClipOrder(clip.id, -1);
                    }}
                  >
                    ^
                  </button>
                  <button
                    type="button"
                    className="bbs-tab-close"
                    disabled={idx === cameraClips.length - 1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveClipOrder(clip.id, 1);
                    }}
                  >
                    v
                  </button>
                </div>
              ))}
            </div>

            <div className="bbs-section-title">Selected Camera</div>
            <div className="bbs-section-body">
              <div className="bbs-field-row">
                <span className="bbs-field-label">Name</span>
                <input
                  type="text"
                  className="bbs-text-input"
                  value={activeClip.name}
                  onChange={(e) => onUpdateClip(activeClip.id, (c) => ({ ...c, name: e.target.value }))}
                />
              </div>
              <div className="bbs-field-row">
                <span className="bbs-field-label">Mode</span>
                <select
                  className="bbs-select"
                  value={activeClip.mode}
                  onChange={(e) => onUpdateClip(activeClip.id, (c) => ({ ...c, mode: e.target.value as CameraClipMode }))}
                >
                  {MODE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="ui-btn-secondary"
                style={{ width: '100%' }}
                onClick={() => onDuplicateClip(activeClip.id)}
              >
                Duplicate Camera
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="bbs-pane-header">
              <span>{activeClip.name} Keys ({activeClip.transformTrack.keys.length})</span>
              <IconTooltip label="Add Key" placement="bottom">
                <button type="button" className="ui-icon-btn" style={{ width: 20, height: 20 }} onClick={onAddCameraKey}>
                  <IconPlus />
                </button>
              </IconTooltip>
            </div>
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {activeClip.transformTrack.keys.length === 0 ? (
                <div style={{ padding: 8, color: 'var(--text-muted)', fontSize: 10 }}>
                  키프레임이 없습니다. '+' 버튼이나 F9로 추가하세요.
                </div>
              ) : (
                activeClip.transformTrack.keys.map((k) => (
                  <div
                    key={k.frame}
                    className="bbs-list-row"
                    onClick={() => onSeek(activeClip.startFrame + k.frame)}
                  >
                    <span className="tabular" style={{ color: 'var(--text-meta)', width: 36 }}>
                      {k.frame}f
                    </span>
                    <span className="tabular truncate flex-1" style={{ fontSize: 10 }}>
                      {k.pose.x.toFixed(1)}, {k.pose.y.toFixed(1)}, {k.pose.z.toFixed(1)}
                    </span>
                    <button
                      type="button"
                      className="bbs-tab-close"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCameraKey(k.frame);
                      }}
                    >
                      x
                    </button>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </aside>
    );
  }

  // Model editor mode
  const openListContext = (e: ReactMouseEvent<HTMLElement>) => {
    e.preventDefault();
    setCtxMenu({ x: e.clientX, y: e.clientY });
  };

  return (
    <aside
      className="bbs-pane bbs-pane-left"
      data-testid="left-sidebar-model"
      onContextMenu={openListContext}
    >
      <div className="bbs-pane-header">
        <span>Models ({actors.length})</span>
        <IconTooltip label="인게임 시선 위치에 모델 스폰" placement="bottom">
          <button
            type="button"
            className="ui-icon-btn"
            data-testid="add-actor-btn"
            style={{ width: 20, height: 20 }}
            onClick={() => onAddActor()}
          >
            <IconPlus />
          </button>
        </IconTooltip>
      </div>

      {/* Models list */}
      <div style={{ maxHeight: '42%', overflowY: 'auto', borderBottom: '1px solid var(--border-hairline)' }}>
        {actors.length === 0 ? (
          <div style={{ padding: '10px 8px', color: 'var(--text-muted)', fontSize: 10, lineHeight: 1.5 }}>
            소환된 모델이 없습니다.
            <br />
            뷰포트 우클릭 또는 <b>+</b> / <b>Pick</b>으로 모델을 추가하세요.
          </div>
        ) : (
          actors.map((actor) => {
            const isSelected = actor.id === activeActor.id;
            const slotBadge =
              actor.targetEntity === Target.PLAYER
                ? 'P'
                : typeof actor.actorSlot === 'number' && actor.actorSlot >= 2
                  ? `#${actor.actorSlot}`
                  : actor.entityUuid
                    ? 'ID'
                    : null;
            return (
              <div
                key={actor.id}
                className={`bbs-list-row${isSelected ? ' active' : ''}`}
                data-testid={`actor-row-${actor.id}`}
                onClick={() => onSelectActor(actor.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({ x: e.clientX, y: e.clientY, actorId: actor.id });
                }}
              >
                <span className="truncate flex-1">{actor.name}</span>
                {slotBadge && (
                  <span
                    className="tabular"
                    style={{
                      fontSize: 9,
                      padding: '0 4px',
                      borderRadius: 3,
                      background: 'rgba(255,255,255,0.12)',
                      color: 'var(--text-meta)',
                      marginRight: 4,
                    }}
                    title={actor.entityUuid ? `UUID: ${actor.entityUuid}` : '연동된 인게임 엔티티'}
                  >
                    {slotBadge}
                  </span>
                )}
                <span className="bbs-model-thumb" title={actor.form.modelId}>
                  {actor.form.thumbnail ? (
                    <img src={actor.form.thumbnail} alt={actor.name} />
                  ) : (
                    actor.form.modelType === 'bbmodel' ? 'BB' : actor.form.modelType === 'player' ? 'PL' : 'MB'
                  )}
                </span>
                <button
                  type="button"
                  className="bbs-tab-close"
                  data-testid={`delete-actor-${actor.id}`}
                  aria-label="Remove model"
                  title="목록 및 인게임 엔티티 삭제"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteActor(actor.id);
                  }}
                >
                  x
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Bone Outliner */}
      <div className="bbs-pane-header">
        <span>Bones</span>
        <span style={{ fontSize: 10, color: 'var(--text-meta)' }}>{selectedBone || '-'}</span>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {file ? (
          <Outliner
            root={file.model.root}
            selected={selectedBone}
            pose={pose}
            onSelect={onSelectBone}
          />
        ) : (
          ['head', 'body', 'right_arm', 'left_arm', 'right_leg', 'left_leg'].map((bn) => (
            <div
              key={bn}
              className={`bbs-list-row${selectedBone === bn ? ' active' : ''}`}
              onClick={() => onSelectBone(bn)}
            >
              <span className="truncate flex-1">{bn}</span>
              {keyedBones.has(bn) ? <span style={{ color: 'var(--text-meta)', fontSize: 10 }}>◆</span> : null}
            </div>
          ))
        )}
      </div>

      {/* Sticky Bottom [Pick] / [Edit] Primary Buttons (22px, #0084FF) */}
      <div className="bbs-sidebar-footer">
        <button
          type="button"
          className="ui-btn-primary"
          data-testid="model-pick-btn"
          onClick={onPickModelForm}
        >
          Pick
        </button>
        <button
          type="button"
          className="ui-btn-primary"
          data-testid="model-edit-btn"
          onClick={onEditModelForm}
        >
          Edit
        </button>
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          title="Models"
          data-testid="left-model-ctx"
          items={[
            {
              id: 'add-model',
              label: 'Add a model (In-game Raycast)',
              onClick: () => onAddActor(),
            },
            {
              id: 'pick-form',
              label: 'Pick from Form Library...',
              onClick: onPickModelForm,
            },
            {
              id: 'edit-form',
              label: 'Edit Model Rig / IK...',
              onClick: onEditModelForm,
            },
            ...(ctxMenu.actorId && onDespawnActor
              ? [
                  {
                    id: 'despawn-entity',
                    label: 'Despawn in-game entity',
                    onClick: () => onDespawnActor(ctxMenu.actorId!),
                  },
                ]
              : []),
            ...(ctxMenu.actorId && actors.length > 1
              ? [
                  {
                    id: 'remove-actor',
                    label: 'Remove model & despawn',
                    onClick: () => onDeleteActor(ctxMenu.actorId!),
                  },
                ]
              : []),
          ]}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </aside>
  );
}
