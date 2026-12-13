import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { BbModel } from '../bbmodel/types';
import { IK_CHAIN_MAX, IK_CHAIN_MIN } from '../components/IkPanel';
import { IDENTITY_BONE } from '../protocol/packets';
import type { ActionPreset, FormNode } from '../studio/types';
import { ACTION_PRESETS } from './actions';
import { formBoneNames } from './formBuilder';

const FormPreview3D = lazy(() => import('./FormPreview3D').then((m) => ({ default: m.FormPreview3D })));

type EditorTab = 'texture' | 'pose' | 'children' | 'action';

interface Props {
  form: FormNode;
  customModels: ReadonlyMap<string, BbModel>;
  /** All attachable forms (templates + custom .bbmodel + recent presets) for the child-model picker. */
  attachableForms: FormNode[];
  saving: boolean;
  onChange: (next: FormNode) => void;
  onSavePreset: () => void;
  onApplyToScene: (asNewActor: boolean) => void;
}

/** Right split panel of Model Library: 3D turntable preview on top, 4-tab FormNode editor in middle, action buttons at bottom. */
export function FormEditorPanel({
  form,
  customModels,
  attachableForms,
  saving,
  onChange,
  onSavePreset,
  onApplyToScene,
}: Props) {
  const [tab, setTab] = useState<EditorTab>('texture');
  const [turntable, setTurntable] = useState(false);
  const [gizmoMode, setGizmoMode] = useState<'rotate' | 'translate' | 'off'>('rotate');
  const [playingAction, setPlayingAction] = useState(false);
  const [asNewActor, setAsNewActor] = useState(false);
  const [skinInput, setSkinInput] = useState(form.modelId.startsWith('player:') ? form.modelId.slice(7) : '');

  const bones = useMemo(() => formBoneNames(form, customModels), [form, customModels]);
  const [selectedBone, setSelectedBone] = useState<string>(() => bones[0] ?? 'head');
  const activeBone = bones.includes(selectedBone) ? selectedBone : (bones[0] ?? '');

  const [attachBone, setAttachBone] = useState<string>('right_arm');
  const [attachSourceId, setAttachSourceId] = useState<string>(attachableForms[0]?.id ?? '');
  const texInput = useRef<HTMLInputElement>(null);

  const curBonePose = form.basePose[activeBone] ?? IDENTITY_BONE;
  const setBoneRot = (axis: 'rx' | 'ry' | 'rz', val: number) => {
    if (!activeBone) return;
    onChange({
      ...form,
      basePose: { ...form.basePose, [activeBone]: { ...curBonePose, [axis]: val } },
    });
  };
  const setBoneRotationAll = (boneName: string, rx: number, ry: number, rz: number) => {
    const prev = form.basePose[boneName] ?? IDENTITY_BONE;
    onChange({
      ...form,
      basePose: { ...form.basePose, [boneName]: { ...prev, rx, ry, rz } },
    });
  };
  const setBonePositionAll = (boneName: string, px: number, py: number, pz: number) => {
    const prev = form.basePose[boneName] ?? IDENTITY_BONE;
    onChange({
      ...form,
      basePose: { ...form.basePose, [boneName]: { ...prev, px, py, pz } },
    });
  };

  const onTextureFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') onChange({ ...form, textureOverride: reader.result });
    };
    reader.readAsDataURL(file);
  };

  const applyPlayerNickname = () => {
    const nick = skinInput.trim();
    if (!nick) {
      onChange({ ...form, modelType: 'player', modelId: 'player', name: 'Steve (기본)' });
      return;
    }
    onChange({
      ...form,
      modelType: 'player',
      modelId: `player:${nick}`,
      name: nick,
    });
  };

  const addChildModel = () => {
    const src = attachableForms.find((f) => f.id === attachSourceId) ?? attachableForms[0];
    if (!src) return;
    const child: FormNode = {
      ...src,
      id: `child-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      attachBone: attachBone || bones[0] || null,
      attachOffset: [0, 0, 0],
      attachRotation: [0, 0, 0],
      attachScale: [0.5, 0.5, 0.5],
      children: [],
    };
    onChange({ ...form, children: [...form.children, child] });
  };

  const updateChild = (childId: string, patch: Partial<FormNode>) => {
    onChange({
      ...form,
      children: form.children.map((c) => (c.id === childId ? { ...c, ...patch } : c)),
    });
  };

  const removeChild = (childId: string) => {
    onChange({ ...form, children: form.children.filter((c) => c.id !== childId) });
  };

  const action: ActionPreset = form.defaultAction ?? 'none';

  return (
    <aside className="pane pane-right form-editor" data-testid="form-editor">
      {/* Top: Name & 3D Turntable Preview */}
      <div className="pane-header">
        <input
          className="input form-title-input"
          aria-label="프리셋 이름"
          value={form.name}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
        />
        <div className="igvp-seg" role="group" aria-label="모델 창 기즈모">
          <button
            type="button"
            className={`igvp-seg-btn${gizmoMode === 'rotate' ? ' active' : ''}`}
            onClick={() => setGizmoMode('rotate')}
          >
            회전
          </button>
          <button
            type="button"
            className={`igvp-seg-btn${gizmoMode === 'translate' ? ' active' : ''}`}
            onClick={() => setGizmoMode('translate')}
          >
            이동
          </button>
          <button
            type="button"
            className={`igvp-seg-btn${gizmoMode === 'off' ? ' active' : ''}`}
            onClick={() => setGizmoMode('off')}
          >
            끔
          </button>
        </div>
        <label className="toggle compact-toggle">
          <input type="checkbox" checked={turntable} onChange={(e) => setTurntable(e.target.checked)} />
          턴
        </label>
      </div>

      <div className="form-preview-wrap">
        <Suspense fallback={<p className="viewer-msg">프리뷰 로딩 중…</p>}>
          <FormPreview3D
            form={form}
            customModels={customModels}
            action={action}
            playingAction={playingAction}
            turntable={turntable}
            selectedBone={activeBone}
            gizmoMode={gizmoMode}
            onPickBone={(b) => {
              setSelectedBone(b);
              setTab('pose');
            }}
            onRotateBone={setBoneRotationAll}
            onTranslateBone={setBonePositionAll}
          />
        </Suspense>
        <span className="preview-tag mono">
          {form.modelType}:{form.modelId}
          {activeBone ? ` · ${activeBone}` : ''}
        </span>
      </div>

      {/* Middle: 4-tab FormNode property editor */}
      <div className="pane-tabs" role="tablist">
        {(
          [
            ['texture', '텍스처'],
            ['pose', '포즈/IK'],
            ['children', `자식 (${form.children.length})`],
            ['action', '액션'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            data-testid={`form-tab-${id}`}
            className={`pane-tab${tab === id ? ' active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="pane-scroll">
        <div className="pane-body compact-stack">
          {tab === 'texture' && (
            <>
              {form.modelType === 'player' && (
                <div className="field-row">
                  <span className="field-label">닉네임</span>
                  <input
                    className="input flex-1"
                    placeholder="Minecraft 닉네임"
                    data-testid="skin-nickname-input"
                    value={skinInput}
                    onChange={(e) => setSkinInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && applyPlayerNickname()}
                  />
                  <button type="button" className="btn" onClick={applyPlayerNickname}>
                    적용
                  </button>
                </div>
              )}
              <div className="field-row">
                <button type="button" className="btn flex-1" onClick={() => texInput.current?.click()}>
                  PNG 텍스처 오버라이드
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!form.textureOverride}
                  onClick={() => onChange({ ...form, textureOverride: null })}
                >
                  초기화
                </button>
                <input
                  ref={texInput}
                  type="file"
                  accept="image/png,image/webp"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onTextureFile(f);
                    e.target.value = '';
                  }}
                />
              </div>
              {form.textureOverride && (
                <div className="tex-preview-row">
                  <img src={form.textureOverride} alt="texture override" className="tex-thumb" />
                  <span className="muted compact-msg">커스텀 텍스처 적용 중</span>
                </div>
              )}
            </>
          )}

          {tab === 'pose' && (
            <>
              <div className="field-row">
                <span className="field-label">본</span>
                <select
                  className="input flex-1"
                  value={activeBone}
                  onChange={(e) => setSelectedBone(e.target.value)}
                >
                  {bones.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => onChange({ ...form, basePose: {} })}
                >
                  포즈 리셋
                </button>
              </div>
              {(['rx', 'ry', 'rz'] as const).map((axis, i) => (
                <div className="axis" key={axis}>
                  <span className={`axis-label ax-${['x', 'y', 'z'][i]}`}>{['X', 'Y', 'Z'][i]}</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={curBonePose[axis]}
                    disabled={!activeBone}
                    onChange={(e) => setBoneRot(axis, Number(e.target.value))}
                  />
                  <input
                    type="number"
                    className="input axis-num"
                    value={Math.round(curBonePose[axis])}
                    disabled={!activeBone}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) setBoneRot(axis, n);
                    }}
                  />
                </div>
              ))}
              <div className="prop-group-title">IK 프리셋</div>
              <div className="field-row">
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={form.ik.enabled}
                    onChange={(e) => onChange({ ...form, ik: { ...form.ik, enabled: e.target.checked } })}
                  />
                  기본 IK 활성
                </label>
                <span className="spacer" />
                <label className="field-inline">
                  <span className="muted">체인</span>
                  <input
                    type="number"
                    className="input num-xs"
                    min={IK_CHAIN_MIN}
                    max={IK_CHAIN_MAX}
                    value={form.ik.chainLength}
                    onChange={(e) => {
                      const n = Math.floor(Number(e.target.value));
                      if (Number.isFinite(n)) {
                        onChange({
                          ...form,
                          ik: { ...form.ik, chainLength: Math.max(IK_CHAIN_MIN, Math.min(IK_CHAIN_MAX, n)) },
                        });
                      }
                    }}
                  />
                </label>
              </div>
            </>
          )}

          {tab === 'children' && (
            <>
              <div className="field-row">
                <select
                  className="input flex-1"
                  aria-label="부착 대상 본"
                  value={attachBone}
                  onChange={(e) => setAttachBone(e.target.value)}
                >
                  {bones.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
                <select
                  className="input flex-1"
                  aria-label="부착할 자식 모델"
                  value={attachSourceId}
                  onChange={(e) => setAttachSourceId(e.target.value)}
                >
                  {attachableForms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn btn-accent" data-testid="attach-child-btn" onClick={addChildModel}>
                  +
                </button>
              </div>

              {form.children.length === 0 ? (
                <div className="muted compact-msg">부착된 자식 모델 없음</div>
              ) : (
                form.children.map((child) => {
                  const off = child.attachOffset ?? [0, 0, 0];
                  const rot = child.attachRotation ?? [0, 0, 0];
                  const sc = child.attachScale?.[0] ?? 1;
                  return (
                    <div key={child.id} className="child-item">
                      <div className="child-head">
                        <span className="truncate">
                          {child.name} <span className="muted mono">@{child.attachBone ?? 'root'}</span>
                        </span>
                        <button type="button" className="btn btn-xs" onClick={() => removeChild(child.id)}>
                          ✕
                        </button>
                      </div>
                      <div className="child-grid">
                        <span className="muted">위치</span>
                        {[0, 1, 2].map((idx) => (
                          <input
                            key={`o${idx}`}
                            type="number"
                            className="input num-xs"
                            step={0.5}
                            value={off[idx]}
                            onChange={(e) => {
                              const next: [number, number, number] = [...off];
                              next[idx] = Number(e.target.value) || 0;
                              updateChild(child.id, { attachOffset: next });
                            }}
                          />
                        ))}
                        <span className="muted">회전</span>
                        {[0, 1, 2].map((idx) => (
                          <input
                            key={`r${idx}`}
                            type="number"
                            className="input num-xs"
                            step={5}
                            value={rot[idx]}
                            onChange={(e) => {
                              const next: [number, number, number] = [...rot];
                              next[idx] = Number(e.target.value) || 0;
                              updateChild(child.id, { attachRotation: next });
                            }}
                          />
                        ))}
                        <span className="muted">크기</span>
                        <input
                          type="number"
                          className="input num-xs"
                          step={0.1}
                          min={0.05}
                          value={sc}
                          onChange={(e) => {
                            const s = Math.max(0.05, Number(e.target.value) || 1);
                            updateChild(child.id, { attachScale: [s, s, s] });
                          }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'action' && (
            <>
              <div className="field-row">
                <span className="field-label">액션</span>
                <select
                  className="input flex-1"
                  value={action}
                  onChange={(e) => onChange({ ...form, defaultAction: e.target.value as ActionPreset })}
                >
                  {ACTION_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-row">
                <button
                  type="button"
                  className={`btn flex-1${playingAction ? ' btn-accent' : ''}`}
                  disabled={action === 'none'}
                  onClick={() => setPlayingAction((v) => !v)}
                >
                  {playingAction ? '⏸ 프리뷰 정지' : '▶ 액션 프리뷰 재생'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Bottom pinned action bar */}
      <div className="form-editor-foot">
        <label className="toggle">
          <input type="checkbox" checked={asNewActor} onChange={(e) => setAsNewActor(e.target.checked)} />
          새 액터로 추가
        </label>
        <div className="field-row">
          <button
            type="button"
            className="btn flex-1"
            data-testid="save-preset-btn"
            disabled={saving}
            onClick={onSavePreset}
          >
            {saving ? '저장 중…' : '프리셋 저장'}
          </button>
          <button
            type="button"
            className="btn btn-accent flex-1"
            data-testid="apply-actor-btn"
            onClick={() => onApplyToScene(asNewActor)}
          >
            씬에 액터로 적용
          </button>
        </div>
      </div>
    </aside>
  );
}
