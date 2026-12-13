import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BridgeSnapshot } from '../net/BridgeClient';
import {
  addMcAddons,
  getMinecraftEnv,
  getRecommendedModsStatus,
  installModJar,
  installRecommendedMods,
  isTauriRuntime,
  launchMinecraft,
  listMcAddons,
  pickLauncherExe,
  pickNativeDirectory,
  removeMcAddon,
  revealInExplorer,
  toggleMcAddon,
  type McAddonItem,
  type McAddonKind,
  type McLaunchMode,
  type MinecraftEnvInfo,
  type RecommendedModStatus,
} from '../platform/tauri';

interface Props {
  snapshot: BridgeSnapshot;
  onClose: () => void;
}

const KIND_TABS: ReadonlyArray<{ id: McAddonKind; label: string; addLabel: string; hint: string }> = [
  {
    id: 'mods',
    label: '모드 (Mods)',
    addLabel: '+ 모드 추가 (.jar)',
    hint: 'NeoForge 1.21.1 호환 .jar 모드 파일을 추가하세요. (예: Iris, Sodium, mcstudio_bridge)',
  },
  {
    id: 'shaderpacks',
    label: '쉐이더 (Shaders)',
    addLabel: '+ 쉐이더 추가 (.zip)',
    hint: 'shaderpacks 폴더에 .zip 쉐이더팩을 추가합니다. 인게임에서 Iris 쉐이더로 적용됩니다.',
  },
  {
    id: 'resourcepacks',
    label: '리소스팩 (Resource Packs)',
    addLabel: '+ 리소스팩 추가 (.zip)',
    hint: 'resourcepacks 폴더에 .zip 리소스팩을 추가합니다.',
  },
];

const LS_MODE_KEY = 'mcstudio.mcLaunchMode.v1';
const LS_GAME_DIR_KEY = 'mcstudio.mcGameDir.v1';
const LS_LAUNCHER_KEY = 'mcstudio.mcLauncherExe.v1';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '폴더';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function MinecraftManagerModal({ snapshot, onClose }: Props) {
  const isDesktop = isTauriRuntime();

  const [launchMode, setLaunchMode] = useState<McLaunchMode>(() => {
    try {
      const saved = localStorage.getItem(LS_MODE_KEY);
      if (saved === 'dev' || saved === 'launcher') return saved;
    } catch {
      // ignore
    }
    return 'dev';
  });
  const [customGameDir, setCustomGameDir] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_GAME_DIR_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [customLauncher, setCustomLauncher] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_LAUNCHER_KEY) ?? '';
    } catch {
      return '';
    }
  });

  const [env, setEnv] = useState<MinecraftEnvInfo | null>(null);
  const [activeKind, setActiveKind] = useState<McAddonKind>('mods');
  const [items, setItems] = useState<McAddonItem[]>([]);
  const [recMods, setRecMods] = useState<RecommendedModStatus[]>([]);
  const [installingRec, setInstallingRec] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const persistMode = (next: McLaunchMode) => {
    setLaunchMode(next);
    try {
      localStorage.setItem(LS_MODE_KEY, next);
    } catch {
      // ignore
    }
  };

  const persistGameDir = (next: string) => {
    setCustomGameDir(next);
    try {
      if (next) localStorage.setItem(LS_GAME_DIR_KEY, next);
      else localStorage.removeItem(LS_GAME_DIR_KEY);
    } catch {
      // ignore
    }
  };

  const persistLauncher = (next: string) => {
    setCustomLauncher(next);
    try {
      if (next) localStorage.setItem(LS_LAUNCHER_KEY, next);
      else localStorage.removeItem(LS_LAUNCHER_KEY);
    } catch {
      // ignore
    }
  };

  const refreshEnvAndList = useCallback(
    async (kindOverride?: McAddonKind, modeOverride?: McLaunchMode, dirOverride?: string) => {
      if (!isDesktop) return;
      const effectiveMode = modeOverride ?? launchMode;
      const effectiveDir = dirOverride !== undefined ? dirOverride : customGameDir;
      const effectiveKind = kindOverride ?? activeKind;
      try {
        const nextEnv = await getMinecraftEnv(effectiveDir || null, effectiveMode);
        // If user selected 'dev' mode but no dev mod project exists, smoothly fall back to 'launcher'
        if (effectiveMode === 'dev' && !nextEnv.devModDir) {
          persistMode('launcher');
          const fallbackEnv = await getMinecraftEnv(effectiveDir || null, 'launcher');
          setEnv(fallbackEnv);
          if (fallbackEnv.activeGameDir) {
            setItems(await listMcAddons(fallbackEnv.activeGameDir, effectiveKind));
            setRecMods(await getRecommendedModsStatus(fallbackEnv.activeGameDir));
          } else {
            setItems([]);
            setRecMods([]);
          }
          return;
        }
        setEnv(nextEnv);
        if (nextEnv.activeGameDir) {
          setItems(await listMcAddons(nextEnv.activeGameDir, effectiveKind));
          setRecMods(await getRecommendedModsStatus(nextEnv.activeGameDir));
        } else {
          setItems([]);
          setRecMods([]);
        }
      } catch (e) {
        setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
      }
    },
    [isDesktop, launchMode, customGameDir, activeKind],
  );

  useEffect(() => {
    void refreshEnvAndList();
  }, [refreshEnvAndList]);

  const activeGameDir = env?.activeGameDir ?? null;

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => it.fileName.toLowerCase().includes(q));
  }, [items, query]);

  const handleLaunch = async () => {
    if (!isDesktop) {
      setNotice({ ok: false, text: '데스크톱 앱(mcstudio-desktop.exe)에서만 Minecraft를 직접 실행할 수 있습니다.' });
      return;
    }
    setLaunching(true);
    setNotice(null);
    try {
      const res = await launchMinecraft({
        gameDir: activeGameDir,
        launchMode,
        customLauncherPath: customLauncher || null,
        ensureBridgeMod: true,
      });
      setNotice({ ok: res.ok, text: res.message });
      await refreshEnvAndList();
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setLaunching(false);
    }
  };

  const handleAddFiles = async () => {
    if (!isDesktop || !activeGameDir) return;
    setBusy(true);
    setNotice(null);
    try {
      const updated = await addMcAddons(activeGameDir, activeKind);
      setItems(updated);
      await refreshEnvAndList(activeKind);
      setNotice({ ok: true, text: `${KIND_TABS.find((t) => t.id === activeKind)?.label ?? activeKind} 목록을 업데이트했습니다.` });
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (fileName: string) => {
    if (!isDesktop || !activeGameDir) return;
    setBusy(true);
    try {
      const updated = await toggleMcAddon(activeGameDir, activeKind, fileName);
      setItems(updated);
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (fileName: string) => {
    if (!isDesktop || !activeGameDir) return;
    setBusy(true);
    try {
      const updated = await removeMcAddon(activeGameDir, activeKind, fileName);
      setItems(updated);
      await refreshEnvAndList(activeKind);
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleInstallBridgeMod = async () => {
    if (!isDesktop || !activeGameDir) return;
    setBusy(true);
    setNotice(null);
    try {
      const modsDir = `${activeGameDir}${activeGameDir.includes('\\') ? '\\' : '/'}mods`;
      const res = await installModJar(env?.bundledJarPath ?? null, modsDir);
      if (res) {
        setNotice({ ok: true, text: `MC-Studio 브릿지 모드 설치 완료: ${res.fileName}` });
        await refreshEnvAndList();
      }
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleInstallRecommendedMods = async () => {
    if (!isDesktop || !activeGameDir) return;
    setInstallingRec(true);
    setNotice(null);
    try {
      const res = await installRecommendedMods(activeGameDir);
      setRecMods(res.statuses);
      await refreshEnvAndList('mods');
      if (res.errors.length > 0) {
        setNotice({
          ok: false,
          text: `설치 ${res.installed.length}개 / 실패 ${res.errors.length}개 (${res.errors[0]})`,
        });
      } else if (res.installed.length > 0) {
        setNotice({
          ok: true,
          text: `기본 최적화·쉐이더 모드 ${res.installed.length}개 설치 완료!`,
        });
      } else {
        setNotice({ ok: true, text: '모든 기본 최적화·쉐이더 모드가 이미 설치되어 있습니다.' });
      }
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setInstallingRec(false);
    }
  };

  const handlePickGameDir = async () => {
    if (!isDesktop) return;
    const picked = await pickNativeDirectory();
    if (picked) {
      persistGameDir(picked);
    }
  };

  const handlePickLauncher = async () => {
    if (!isDesktop) return;
    const picked = await pickLauncherExe();
    if (picked) {
      persistLauncher(picked);
    }
  };

  const openSubfolder = () => {
    if (!isDesktop || !activeGameDir) return;
    const sep = activeGameDir.includes('\\') ? '\\' : '/';
    void revealInExplorer(`${activeGameDir}${sep}${activeKind}`).catch(() => {
      void revealInExplorer(activeGameDir).catch(() => {});
    });
  };

  const currentTabMeta = KIND_TABS.find((t) => t.id === activeKind) ?? KIND_TABS[0];
  const bridgeReady = launchMode === 'dev' || (env?.installedBridgeJars.length ?? 0) > 0;

  return (
    <div className="bbs-modal-backdrop" onClick={onClose} data-testid="minecraft-manager-modal">
      <div
        className="bbs-modal-card"
        style={{ width: 'min(700px, 95vw)', maxHeight: '88vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bbs-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>Minecraft 실행 · 모드 / 쉐이더 / 리소스팩 관리</span>
            <span
              className="tabular"
              style={{
                fontSize: 10,
                padding: '1px 6px',
                background: snapshot.state === 'open' ? 'rgba(46, 204, 113, 0.2)' : 'rgba(108, 117, 130, 0.2)',
                color: snapshot.state === 'open' ? 'var(--good)' : 'var(--text-secondary)',
                border: `1px solid ${snapshot.state === 'open' ? 'var(--good)' : 'var(--border-hairline)'}`,
              }}
            >
              {snapshot.state === 'open' ? '브릿지 연결됨' : '미연결'}
            </span>
          </div>
          <button type="button" className="bbs-tab-close" onClick={onClose}>
            x
          </button>
        </div>

        {/* Launch Control Strip */}
        <div
          style={{
            padding: '10px',
            background: 'var(--bg-surface-alt)',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ui-btn-primary"
              style={{
                width: 'auto',
                height: 30,
                padding: '0 16px',
                fontSize: 12,
                background: snapshot.state === 'open' ? '#16a34a' : 'var(--accent-primary)',
              }}
              data-testid="mc-launch-btn"
              disabled={launching || !isDesktop}
              onClick={() => void handleLaunch()}
            >
              {launching ? 'Minecraft 실행 중…' : '▶ Minecraft 실행'}
            </button>

            {/* Launch Mode Selector */}
            <div style={{ display: 'inline-flex', gap: 2 }}>
              {env?.devModDir && (
                <button
                  type="button"
                  className={launchMode === 'dev' ? 'ui-btn-primary' : 'ui-btn-secondary'}
                  style={{ width: 'auto', height: 26, padding: '0 10px' }}
                  data-testid="mc-mode-dev"
                  onClick={() => {
                    persistMode('dev');
                    persistGameDir('');
                  }}
                >
                  내장 NeoForge (모드 포함)
                </button>
              )}
              <button
                type="button"
                className={launchMode === 'launcher' ? 'ui-btn-primary' : 'ui-btn-secondary'}
                style={{ width: 'auto', height: 26, padding: '0 10px' }}
                data-testid="mc-mode-launcher"
                onClick={() => persistMode('launcher')}
              >
                Minecraft 런처 (.minecraft)
              </button>
            </div>

            <span style={{ flex: 1 }} />

            {/* Bridge Mod Status Badge / Quick Install */}
            {isDesktop && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span
                  style={{
                    fontSize: 10,
                    color: bridgeReady ? 'var(--good)' : 'var(--warning)',
                  }}
                >
                  {launchMode === 'dev'
                    ? '✓ mcstudio_bridge 내장됨'
                    : bridgeReady
                      ? `✓ ${env?.installedBridgeJars[0]?.fileName ?? '브릿지 모드 설치됨'}`
                      : '⚠ 브릿지 모드 미설치'}
                </span>
                {launchMode === 'launcher' && !bridgeReady && (
                  <button
                    type="button"
                    className="ui-btn-secondary"
                    style={{ width: 'auto', padding: '0 8px' }}
                    disabled={busy || !activeGameDir}
                    onClick={() => void handleInstallBridgeMod()}
                  >
                    모드 설치
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Game Dir & Launcher Path Row */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 10 }}>
            <span style={{ color: 'var(--text-muted)' }}>게임 폴더:</span>
            <code
              className="truncate"
              style={{
                flex: 1,
                minWidth: 160,
                padding: '2px 6px',
                background: 'var(--bg-base)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
              title={activeGameDir ?? ''}
            >
              {activeGameDir ?? (isDesktop ? '감지되지 않음' : '데스크톱 앱 전용')}
            </code>
            <button
              type="button"
              className="ui-btn-secondary"
              style={{ width: 'auto', padding: '0 8px' }}
              disabled={!isDesktop}
              onClick={() => void handlePickGameDir()}
            >
              폴더 변경
            </button>
            {customGameDir && (
              <button
                type="button"
                className="ui-btn-secondary"
                style={{ width: 'auto', padding: '0 8px' }}
                onClick={() => persistGameDir('')}
              >
                기본값
              </button>
            )}
            {launchMode === 'launcher' && (
              <button
                type="button"
                className="ui-btn-secondary"
                style={{ width: 'auto', padding: '0 8px' }}
                disabled={!isDesktop}
                title={customLauncher || env?.detectedLauncher || '런처 실행 파일 선택'}
                onClick={() => void handlePickLauncher()}
              >
                {customLauncher ? '런처 변경' : '런처 지정'}
              </button>
            )}
          </div>

          {notice && (
            <div
              style={{
                padding: '4px 8px',
                fontSize: 11,
                background: notice.ok ? 'rgba(46, 204, 113, 0.14)' : 'rgba(224, 82, 82, 0.16)',
                border: `1px solid ${notice.ok ? 'rgba(46, 204, 113, 0.45)' : 'rgba(224, 82, 82, 0.5)'}`,
                color: notice.ok ? '#86efac' : '#fca5a5',
              }}
            >
              {notice.text}
            </div>
          )}
        </div>

        {/* Addon Category Tabs */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid var(--border-hairline)',
            background: 'var(--bg-void)',
          }}
        >
          {KIND_TABS.map((t) => {
            const count = env?.counts[t.id] ?? 0;
            return (
              <button
                key={t.id}
                type="button"
                className={`bbs-tl-tab${activeKind === t.id ? ' active' : ''}`}
                style={{ height: 28, padding: '0 14px' }}
                data-testid={`mc-tab-${t.id}`}
                onClick={() => {
                  setActiveKind(t.id);
                  setQuery('');
                }}
              >
                <span>{t.label}</span>
                <span className="tabular" style={{ fontSize: 10, opacity: 0.8 }}>
                  ({count})
                </span>
              </button>
            );
          })}
        </div>

        {/* Addon Manager Body */}
        <div className="bbs-modal-body" style={{ flex: 1, minHeight: 240, overflow: 'hidden' }}>
          {/* Action Toolbar */}
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ui-btn-primary"
              style={{ width: 'auto', padding: '0 12px' }}
              data-testid="mc-add-addon-btn"
              disabled={!isDesktop || !activeGameDir || busy}
              onClick={() => void handleAddFiles()}
            >
              {currentTabMeta.addLabel}
            </button>
            <button
              type="button"
              className="ui-btn-secondary"
              style={{ width: 'auto', padding: '0 10px' }}
              disabled={!isDesktop || !activeGameDir}
              onClick={openSubfolder}
            >
              폴더 열기
            </button>
            <button
              type="button"
              className="ui-btn-secondary"
              style={{ width: 'auto', padding: '0 10px' }}
              disabled={!isDesktop || busy}
              onClick={() => void refreshEnvAndList()}
            >
              새로고침
            </button>
            <input
              type="text"
              className="bbs-text-input"
              style={{ flex: 1, minWidth: 120 }}
              placeholder="파일 이름 검색..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{currentTabMeta.hint}</div>

          {/* Default Optimization & Shader Modpack Strip (shown in Mods tab) */}
          {activeKind === 'mods' && isDesktop && recMods.length > 0 && (() => {
            const missingCount = recMods.filter((m) => !m.installed).length;
            return (
              <div
                style={{
                  padding: '6px 8px',
                  background: 'var(--bg-surface-alt)',
                  border: '1px solid var(--border-hairline)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
                data-testid="mc-recommended-mods-box"
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 11, color: missingCount === 0 ? 'var(--good)' : '#93c5fd' }}>
                    {missingCount === 0
                      ? `✓ 기본 최적화·쉐이더 모드 ${recMods.length}종 모두 설치됨`
                      : `기본 최적화·쉐이더 모드 (${recMods.length - missingCount}/${recMods.length} 설치됨)`}
                  </span>
                  {missingCount > 0 && (
                    <button
                      type="button"
                      className="ui-btn-primary"
                      style={{ width: 'auto', padding: '0 10px' }}
                      data-testid="mc-install-rec-mods"
                      disabled={installingRec || busy || !activeGameDir}
                      onClick={() => void handleInstallRecommendedMods()}
                    >
                      {installingRec ? '설치 중…' : `⬇ 누락 모드 ${missingCount}개 일괄 설치`}
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {recMods.map((m) => (
                    <span
                      key={m.slug}
                      title={`${m.description}${m.fileName ? ` (${m.fileName})` : ''}`}
                      style={{
                        fontSize: 10,
                        padding: '1px 6px',
                        border: `1px solid ${m.installed ? 'rgba(46, 204, 113, 0.45)' : 'var(--border-hairline)'}`,
                        background: m.installed ? 'rgba(46, 204, 113, 0.14)' : 'var(--bg-base)',
                        color: m.installed ? '#86efac' : 'var(--text-muted)',
                      }}
                    >
                      {m.installed ? '✓ ' : '○ '}
                      {m.name}
                    </span>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Addons List */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              border: '1px solid var(--border-hairline)',
              background: 'var(--bg-base)',
            }}
            data-testid="mc-addon-list"
          >
            {!isDesktop ? (
              <div style={{ padding: 16, textAlign: 'center', color: 'var(--text-muted)' }}>
                모드·쉐이더·리소스팩 파일 관리는 데스크톱 앱(mcstudio-desktop.exe)에서 사용할 수 있습니다.
              </div>
            ) : filteredItems.length === 0 ? (
              <div style={{ padding: 16, textAlign: 'center', color: 'var(--text-muted)' }}>
                설치된 항목이 없습니다. 상단의 [{currentTabMeta.addLabel}] 버튼으로 파일을 추가하세요.
              </div>
            ) : (
              filteredItems.map((item) => {
                const displayName = item.enabled
                  ? item.fileName
                  : item.fileName.replace(/\.disabled$/i, '');
                return (
                  <div
                    key={item.path}
                    className="bbs-list-row"
                    style={{
                      height: 28,
                      cursor: 'default',
                      opacity: item.enabled ? 1 : 0.55,
                    }}
                  >
                    <span className="truncate flex-1" title={item.path}>
                      {displayName}
                    </span>

                    {item.isBridgeMod && (
                      <span
                        style={{
                          fontSize: 9,
                          padding: '1px 5px',
                          background: 'var(--accent-primary)',
                          color: '#fff',
                        }}
                      >
                        BRIDGE
                      </span>
                    )}

                    {!item.enabled && (
                      <span
                        style={{
                          fontSize: 9,
                          padding: '1px 5px',
                          background: 'var(--bg-surface-alt)',
                          border: '1px solid var(--border-hairline)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        비활성
                      </span>
                    )}

                    <span className="tabular" style={{ fontSize: 10, color: 'var(--text-muted)', minWidth: 54, textAlign: 'right' }}>
                      {formatBytes(item.sizeBytes)}
                    </span>

                    {!item.isDirectory && (
                      <button
                        type="button"
                        className={item.enabled ? 'ui-btn-primary' : 'ui-btn-secondary'}
                        style={{ width: 42, height: 20, fontSize: 10, padding: 0 }}
                        disabled={busy}
                        onClick={() => void handleToggle(item.fileName)}
                      >
                        {item.enabled ? 'ON' : 'OFF'}
                      </button>
                    )}

                    <button
                      type="button"
                      className="ui-btn-secondary"
                      style={{ width: 40, height: 20, fontSize: 10, padding: 0, color: '#fca5a5' }}
                      disabled={busy}
                      onClick={() => void handleRemove(item.fileName)}
                    >
                      삭제
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="bbs-modal-foot">
          <button type="button" className="ui-btn-primary" style={{ width: 80 }} onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
