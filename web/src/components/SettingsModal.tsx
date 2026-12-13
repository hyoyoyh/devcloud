import { useEffect, useMemo, useState } from 'react';
import type { BridgeSnapshot } from '../net/BridgeClient';
import { STREAM_PRESETS, type StreamPresetId } from '../protocol/packets';
import { REPLAY_LIMB_BONES, REPLAY_LIMB_LABELS } from '../studio/replay';
import {
  isTauriRuntime,
  revealInExplorer,
  type DesktopAppInfo,
  type FfmpegInfo,
  type GlobalShortcutsStatus,
  type ModInstallStatus,
} from '../platform/tauri';
import {
  comboFromKeyboardEvent,
  findShortcutConflict,
  formatShortcutLabel,
  getDefaultShortcutMap,
  SHORTCUT_CATEGORY_LABELS,
  SHORTCUT_DEFINITIONS,
  type ShortcutActionId,
  type ShortcutCategory,
  type ShortcutMap,
} from '../studio/shortcuts';

export type SettingsTab = 'general' | 'shortcuts';

interface Props {
  bridgeUrl: string;
  snapshot: BridgeSnapshot;
  desktopInfo: DesktopAppInfo | null;
  uiZoom: number;
  streamPreset: StreamPresetId;
  onChangeStreamPreset: (preset: StreamPresetId) => void;
  replayCountdownSec: number;
  onChangeReplayCountdownSec: (sec: number) => void;
  /** F7 Fix: parts whose angles the replay does not record. */
  replayFixedBones: ReadonlySet<string>;
  onChangeReplayFixedBones: (next: Set<string>) => void;
  pipWindowOpen: boolean;
  alwaysOnTop: boolean;
  pipAlwaysOnTop: boolean;
  shortcutsStatus: GlobalShortcutsStatus | null;
  ffmpegStatus: FfmpegInfo | null;
  modStatus: ModInstallStatus | null;
  modInstallMsg: string | null;
  shortcuts: ShortcutMap;
  onChangeShortcuts: (next: ShortcutMap) => void;
  onCapturingChange: (capturing: boolean) => void;
  onUiZoom: (scale: number) => void;
  onTogglePipWindow: () => void;
  onToggleAlwaysOnTop: (enabled: boolean) => void;
  onTogglePipAlwaysOnTop: (enabled: boolean) => void;
  onToggleGlobalShortcuts: (enabled: boolean) => void;
  onInstallModJar: () => void;
  onClose: () => void;
}

const CATEGORIES: ShortcutCategory[] = ['playback', 'timeline', 'viewport', 'file'];
const STREAM_PRESET_ORDER: StreamPresetId[] = ['low', 'standard', 'hd', 'fhd', 'shorts'];

export function SettingsModal({
  bridgeUrl,
  snapshot,
  desktopInfo,
  uiZoom,
  streamPreset,
  onChangeStreamPreset,
  replayCountdownSec,
  onChangeReplayCountdownSec,
  replayFixedBones,
  onChangeReplayFixedBones,
  pipWindowOpen,
  alwaysOnTop,
  pipAlwaysOnTop,
  shortcutsStatus,
  ffmpegStatus,
  modStatus,
  modInstallMsg,
  shortcuts,
  onChangeShortcuts,
  onCapturingChange,
  onUiZoom,
  onTogglePipWindow,
  onToggleAlwaysOnTop,
  onTogglePipAlwaysOnTop,
  onToggleGlobalShortcuts,
  onInstallModJar,
  onClose,
}: Props) {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [query, setQuery] = useState('');
  const [capturingId, setCapturingId] = useState<ShortcutActionId | null>(null);
  const [conflictNote, setConflictNote] = useState<string | null>(null);

  useEffect(() => {
    onCapturingChange(capturingId !== null);
    return () => onCapturingChange(false);
  }, [capturingId, onCapturingChange]);

  // Capture the next key combo when rebinding a shortcut
  useEffect(() => {
    if (!capturingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturingId(null);
        setConflictNote(null);
        return;
      }
      const combo = comboFromKeyboardEvent(e);
      if (!combo) return;

      const conflict = findShortcutConflict(shortcuts, capturingId, combo);
      const next: ShortcutMap = { ...shortcuts, [capturingId]: combo };
      if (conflict) {
        // Clear previous owner so there are no duplicate bindings
        next[conflict.id] = '';
        setConflictNote(`"${conflict.label}"의 기존 단축키(${formatShortcutLabel(combo)})를 해제하고 변경했습니다.`);
      } else {
        setConflictNote(null);
      }
      onChangeShortcuts(next);
      setCapturingId(null);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturingId, shortcuts, onChangeShortcuts]);

  const filteredDefs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SHORTCUT_DEFINITIONS;
    return SHORTCUT_DEFINITIONS.filter((d) => {
      const bound = shortcuts[d.id] ?? '';
      return (
        d.label.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        bound.toLowerCase().includes(q) ||
        formatShortcutLabel(bound).toLowerCase().includes(q)
      );
    });
  }, [query, shortcuts]);

  const resetOne = (id: ShortcutActionId) => {
    const def = SHORTCUT_DEFINITIONS.find((d) => d.id === id);
    if (!def) return;
    const conflict = findShortcutConflict(shortcuts, id, def.defaultKey);
    const next: ShortcutMap = { ...shortcuts, [id]: def.defaultKey };
    if (conflict) next[conflict.id] = '';
    onChangeShortcuts(next);
    setConflictNote(null);
  };

  const clearOne = (id: ShortcutActionId) => {
    onChangeShortcuts({ ...shortcuts, [id]: '' });
    setConflictNote(null);
  };

  const resetAll = () => {
    onChangeShortcuts(getDefaultShortcutMap());
    setConflictNote('모든 단축키를 Premiere / Blender 기본값으로 복원했습니다.');
  };

  const isDesktop = isTauriRuntime();

  return (
    <div className="bbs-modal-backdrop" onClick={onClose} data-testid="settings-modal">
      <div
        className="bbs-modal-card"
        style={{ width: 'min(620px, 95vw)', maxHeight: '86vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bbs-modal-head">
          <span>MC-Studio 설정</span>
          <button type="button" className="bbs-tab-close" onClick={onClose}>
            x
          </button>
        </div>

        {/* Settings Tab Bar */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid var(--border-hairline)',
            background: 'var(--bg-surface-alt)',
          }}
        >
          <button
            type="button"
            className={`bbs-tl-tab${tab === 'general' ? ' active' : ''}`}
            style={{ height: 26, padding: '0 12px' }}
            data-testid="settings-tab-general"
            onClick={() => setTab('general')}
          >
            일반 / 해상도
          </button>
          <button
            type="button"
            className={`bbs-tl-tab${tab === 'shortcuts' ? ' active' : ''}`}
            style={{ height: 26, padding: '0 12px' }}
            data-testid="settings-tab-shortcuts"
            onClick={() => setTab('shortcuts')}
          >
            단축키 (Shortcuts)
          </button>
        </div>

        <div className="bbs-modal-body tabular" style={{ fontSize: 11, overflowY: 'auto', flex: 1 }}>
          {tab === 'shortcuts' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Search & Reset toolbar */}
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  className="ui-input"
                  style={{ flex: 1, height: 24, fontSize: 11 }}
                  placeholder="단축키 또는 기능 검색 (예: 재생, 키프레임, Ctrl+Z)..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  data-testid="shortcut-search"
                />
                <button
                  type="button"
                  className="ui-btn-secondary"
                  style={{ width: 'auto', padding: '3px 10px', whiteSpace: 'nowrap' }}
                  data-testid="shortcut-reset-all"
                  onClick={resetAll}
                >
                  기본값 복원
                </button>
              </div>

              {conflictNote && (
                <div
                  style={{
                    fontSize: 10,
                    padding: '4px 8px',
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    color: '#fcd34d',
                  }}
                >
                  {conflictNote}
                </div>
              )}

              {/* Mouse wheel Premiere guide */}
              <div
                style={{
                  padding: '6px 8px',
                  background: 'var(--bg-surface-alt)',
                  border: '1px solid var(--border-hairline)',
                  fontSize: 10,
                  color: 'var(--text-secondary)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                }}
              >
                <div style={{ fontWeight: 600, color: '#93c5fd' }}>타임라인 / 클립 마우스 조작 (Premiere 스타일)</div>
                <div>
                  <code>Alt + 휠</code> / <code>Ctrl + 휠</code> : 커서 기준 타임라인 확대 · 축소
                </div>
                <div>
                  <code>Shift + 휠</code> / <code>휠 클릭 드래그 (Middle Drag)</code> : 타임라인 좌우 이동 (패닝)
                </div>
                <div>
                  <code>Shift + 드래그</code> (룰러 / 키프레임) : 0.1f 서브틱 정밀 이동
                </div>
              </div>

              {/* Categorized shortcut list */}
              {CATEGORIES.map((cat) => {
                const items = filteredDefs.filter((d) => d.category === cat);
                if (items.length === 0) return null;
                return (
                  <div key={cat} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        color: '#93c5fd',
                        fontSize: 10,
                        paddingBottom: 3,
                        borderBottom: '1px solid var(--border-hairline)',
                        marginTop: 4,
                      }}
                    >
                      {SHORTCUT_CATEGORY_LABELS[cat]}
                    </div>
                    {items.map((def) => {
                      const bound = shortcuts[def.id] ?? '';
                      const isCapturing = capturingId === def.id;
                      const isModified = bound !== def.defaultKey;
                      return (
                        <div
                          key={def.id}
                          data-testid={`shortcut-row-${def.id}`}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '4px 4px',
                            borderBottom: '1px solid rgba(255,255,255,0.04)',
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{def.label}</div>
                            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{def.description}</div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                            <button
                              type="button"
                              className={isCapturing ? 'ui-btn-primary' : 'ui-btn-secondary'}
                              style={{
                                minWidth: 96,
                                padding: '3px 8px',
                                fontFamily: 'var(--font-mono, monospace)',
                                fontSize: 10,
                              }}
                              data-testid={`shortcut-bind-${def.id}`}
                              onClick={() => {
                                setConflictNote(null);
                                setCapturingId(isCapturing ? null : def.id);
                              }}
                            >
                              {isCapturing ? '키 입력 대기…' : formatShortcutLabel(bound)}
                            </button>
                            {isModified && (
                              <button
                                type="button"
                                className="ui-btn-secondary"
                                style={{ padding: '3px 6px', fontSize: 10 }}
                                title={`기본값(${formatShortcutLabel(def.defaultKey)})으로 복원`}
                                onClick={() => resetOne(def.id)}
                              >
                                ↺
                              </button>
                            )}
                            {bound && (
                              <button
                                type="button"
                                className="ui-btn-secondary"
                                style={{ padding: '3px 6px', fontSize: 10 }}
                                title="단축키 해제"
                                onClick={() => clearOne(def.id)}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {filteredDefs.length === 0 && (
                <div style={{ padding: 12, textAlign: 'center', color: 'var(--text-muted)' }}>
                  검색 결과가 없습니다.
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {/* Viewport Stream Resolution Preset */}
              <div
                style={{
                  padding: '8px',
                  background: 'var(--bg-surface-alt)',
                  border: '1px solid var(--border-hairline)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, color: '#93c5fd' }}>뷰포트 스트림 해상도</span>
                  <span style={{ fontSize: 10, color: 'var(--text-meta)' }}>
                    {STREAM_PRESETS[streamPreset].profile.width}×{STREAM_PRESETS[streamPreset].profile.height} @{' '}
                    {STREAM_PRESETS[streamPreset].profile.fps}fps
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }} data-testid="settings-resolution-presets">
                  {STREAM_PRESET_ORDER.map((id) => {
                    const meta = STREAM_PRESETS[id];
                    const active = streamPreset === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        className={active ? 'ui-btn-primary' : 'ui-btn-secondary'}
                        style={{ width: 'auto', padding: '3px 10px' }}
                        data-testid={`settings-res-${id}`}
                        title={`${meta.profile.width}×${meta.profile.height} @ ${meta.profile.fps}fps`}
                        onClick={() => onChangeStreamPreset(id)}
                      >
                        {meta.label}
                        {id === 'shorts' ? ' (9:16)' : ''}
                      </button>
                    );
                  })}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  인게임 FBO 스트림 화질과 화면 비율을 변경합니다. 1080×1920 선택 시 9:16 세로 화면에 딱 맞게 표시됩니다.
                </div>
              </div>

              {/* F7 Replay Recording Countdown */}
              <div
                style={{
                  padding: '8px',
                  background: 'var(--bg-surface-alt)',
                  border: '1px solid var(--border-hairline)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, color: '#93c5fd' }}>F7 리플레이 녹화 카운트다운</span>
                  <span style={{ fontSize: 10, color: 'var(--text-meta)' }}>
                    {replayCountdownSec === 0 ? '즉시 시작 (0초)' : `${replayCountdownSec}초`}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }} data-testid="settings-replay-countdown">
                  {[0, 1, 2, 3, 5, 10].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={replayCountdownSec === sec ? 'ui-btn-primary' : 'ui-btn-secondary'}
                      style={{ width: 'auto', padding: '3px 10px' }}
                      data-testid={`settings-replay-cd-${sec}`}
                      onClick={() => onChangeReplayCountdownSec(sec)}
                    >
                      {sec === 0 ? '없음' : `${sec}초`}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    max={15}
                    className="bbs-text-input tabular"
                    style={{ width: 54, height: 22, textAlign: 'center' }}
                    value={replayCountdownSec}
                    onChange={(e) => {
                      const n = Math.max(0, Math.min(15, Math.round(Number(e.target.value) || 0)));
                      onChangeReplayCountdownSec(n);
                    }}
                  />
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  인게임에서 <code>F7</code>을 누르면 카운트다운 후 매 틱(20Hz)마다 키프레임을 자동 기록합니다. 다시 <code>F7</code>을 누르면 녹화가 종료됩니다.
                  모델 모드에서는 선택한 모델이 녹화 중 숨겨지고, 내 위치·회전과 팔다리 각도를 모두 가져갑니다.
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                  <span style={{ fontWeight: 600, color: '#93c5fd' }}>Fix (녹화하지 않을 부위)</span>
                  <span style={{ fontSize: 10, color: 'var(--text-meta)' }}>
                    {replayFixedBones.size === 0 ? '모든 부위 녹화' : `${replayFixedBones.size}개 고정`}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }} data-testid="settings-replay-fix">
                  {REPLAY_LIMB_BONES.map((bone) => {
                    const fixed = replayFixedBones.has(bone);
                    return (
                      <button
                        key={bone}
                        type="button"
                        aria-pressed={fixed}
                        className={fixed ? 'ui-btn-primary' : 'ui-btn-secondary'}
                        style={{ width: 'auto', padding: '3px 10px' }}
                        data-testid={`settings-replay-fix-${bone}`}
                        title={fixed ? '고정됨: 이 부위 각도는 녹화하지 않음' : '녹화함'}
                        onClick={() => {
                          const next = new Set(replayFixedBones);
                          if (fixed) next.delete(bone);
                          else next.add(bone);
                          onChangeReplayFixedBones(next);
                        }}
                      >
                        {fixed ? '📌 ' : ''}
                        {REPLAY_LIMB_LABELS[bone]}
                      </button>
                    );
                  })}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  고정한 부위는 녹화 키가 생기지 않아 지금 포즈(기존 키)를 그대로 유지합니다.
                </div>
              </div>

              {/* Always on Top section (always visible so users can find and disable it immediately) */}
              <div
                style={{
                  padding: '8px',
                  background: 'var(--bg-surface-alt)',
                  border: '1px solid var(--border-hairline)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ fontWeight: 600, color: '#93c5fd' }}>창 표시 / Always on Top</div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div>
                    <div>메인 창 항상 위 (Always on Top)</div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                      단축키: <code>{formatShortcutLabel(shortcuts.toggleAlwaysOnTop)}</code>
                      {!isDesktop && ' (데스크톱 앱 전용)'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={alwaysOnTop ? 'ui-btn-primary' : 'ui-btn-secondary'}
                    style={{ width: 'auto', padding: '4px 12px' }}
                    data-testid="settings-toggle-aot"
                    disabled={!isDesktop}
                    onClick={() => onToggleAlwaysOnTop(!alwaysOnTop)}
                  >
                    {alwaysOnTop ? 'ON (켜짐)' : 'OFF (꺼짐)'}
                  </button>
                </div>

                {isDesktop && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div>
                      <div>PIP 오버레이 창 항상 위</div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                        PIP 창 상단의 [고정 ON/OFF] 버튼으로도 언제든 끌 수 있습니다.
                      </div>
                    </div>
                    <button
                      type="button"
                      className={pipAlwaysOnTop ? 'ui-btn-primary' : 'ui-btn-secondary'}
                      style={{ width: 'auto', padding: '4px 12px' }}
                      data-testid="settings-toggle-pip-aot"
                      onClick={() => onTogglePipAlwaysOnTop(!pipAlwaysOnTop)}
                    >
                      {pipAlwaysOnTop ? 'ON (켜짐)' : 'OFF (꺼짐)'}
                    </button>
                  </div>
                )}
              </div>

              {/* Bridge Connection Info */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div style={{ fontWeight: 600, color: '#93c5fd' }}>Minecraft Bridge 상태</div>
                <div>Bridge WebSocket: {bridgeUrl}</div>
                <div>
                  전송 계층: {isDesktop ? 'Rust Native WebSocket (tokio-tungstenite)' : 'Browser WebSocket'}
                </div>
                <div>연결 상태: {snapshot.state}</div>
                <div>
                  프로토콜: v{snapshot.welcome?.protocolVersion ?? 4} · Mod {snapshot.welcome?.modVersion ?? '-'}
                </div>
                <div>
                  TX {snapshot.txHz}Hz · RX {snapshot.status?.rxHz ?? 0}Hz · Apply {snapshot.status?.applyHz ?? 0}Hz
                </div>
                <div>대상: {snapshot.status?.targetDesc ?? '미연결'}</div>
              </div>

              {isDesktop && (
                <div
                  style={{
                    marginTop: 4,
                    paddingTop: 10,
                    borderTop: '1px solid var(--border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ fontWeight: 600, color: '#93c5fd' }}>
                    Desktop Studio (v{desktopInfo?.appVersion ?? '0.1.0'} · {desktopInfo?.platform ?? ''})
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>UI 배율 (Ctrl + / - / 0)</span>
                      <span>{Math.round(uiZoom * 100)}%</span>
                    </div>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {[1.0, 1.15, 1.25, 1.3, 1.4, 1.5, 1.75].map((scale) => (
                        <button
                          key={scale}
                          type="button"
                          className={Math.abs(uiZoom - scale) < 0.01 ? 'ui-btn-primary' : 'ui-btn-secondary'}
                          style={{ width: 'auto', padding: '2px 8px' }}
                          onClick={() => onUiZoom(scale)}
                        >
                          {Math.round(scale * 100)}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={pipWindowOpen ? 'ui-btn-primary' : 'ui-btn-secondary'}
                      style={{ padding: '4px 10px' }}
                      data-testid="desktop-toggle-pip"
                      onClick={onTogglePipWindow}
                    >
                      {pipWindowOpen ? 'PIP 오버레이 닫기' : 'PIP 오버레이 창 열기'}
                    </button>

                    {desktopInfo?.modelsDir && (
                      <button
                        type="button"
                        className="ui-btn-secondary"
                        style={{ padding: '4px 10px' }}
                        onClick={() => void revealInExplorer(desktopInfo.modelsDir!).catch(() => {})}
                      >
                        models 폴더 열기
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span>글로벌 단축키 (게임 포커스 중 동작)</span>
                    <button
                      type="button"
                      className={shortcutsStatus?.enabled ? 'ui-btn-primary' : 'ui-btn-secondary'}
                      style={{ padding: '3px 10px' }}
                      onClick={() => onToggleGlobalShortcuts(!(shortcutsStatus?.enabled ?? false))}
                    >
                      {shortcutsStatus?.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  {shortcutsStatus && (
                    <div style={{ fontSize: 10, color: 'var(--text-meta)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {shortcutsStatus.bindings.map((b) => (
                        <div key={b.action}>
                          <code>{b.accelerator}</code> — {b.description}
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ fontSize: 10, color: 'var(--text-meta)' }}>
                    FFmpeg:{' '}
                    {ffmpegStatus?.available
                      ? ffmpegStatus.version ?? ffmpegStatus.path
                      : '미설치 (PATH 또는 앱 폴더에 ffmpeg 배치)'}
                  </div>

                  <div
                    style={{
                      marginTop: 4,
                      paddingTop: 8,
                      borderTop: '1px solid var(--border)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ fontWeight: 600, color: '#93c5fd' }}>NeoForge 1.21.1 모드 (.jar) 도우미</div>
                    <div style={{ fontSize: 10, color: 'var(--text-meta)' }}>
                      상태:{' '}
                      {modStatus?.status === 'ok'
                        ? `설치됨 (${modStatus.installedJars[0]?.fileName ?? ''})`
                        : modStatus?.status === 'multiple'
                          ? `중복 JAR 감지 (${modStatus.installedJars.map((j) => j.fileName).join(', ')})`
                          : modStatus?.status === 'missing'
                            ? '미설치 (.minecraft/mods에 mcstudio_bridge.jar 없음)'
                            : '.minecraft 경로를 찾지 못했습니다'}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="ui-btn-primary"
                        style={{ padding: '4px 10px' }}
                        data-testid="desktop-install-mod"
                        onClick={onInstallModJar}
                      >
                        {modStatus?.bundledJarPath ? '모드 .jar 원클릭 설치/업데이트' : '모드 .jar 선택 후 설치'}
                      </button>
                      {modStatus?.modsDir && modStatus.modsDirExists && (
                        <button
                          type="button"
                          className="ui-btn-secondary"
                          style={{ padding: '4px 10px' }}
                          onClick={() => void revealInExplorer(modStatus.modsDir!).catch(() => {})}
                        >
                          mods 폴더 열기
                        </button>
                      )}
                    </div>
                    {modInstallMsg && <div style={{ fontSize: 10, color: 'var(--good)' }}>{modInstallMsg}</div>}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="bbs-modal-foot">
          <button type="button" className="ui-btn-primary" style={{ width: 80 }} onClick={onClose}>
            확인
          </button>
        </div>
      </div>
    </div>
  );
}
