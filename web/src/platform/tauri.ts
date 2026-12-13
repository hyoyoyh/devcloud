/**
 * Tauri v2 desktop runtime bridge.
 * All calls are guarded behind `isTauriRuntime()` so the exact same `/web` bundle
 * continues to run cleanly in standard browsers and Vitest.
 */
import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface DesktopAppInfo {
  appVersion: string;
  platform: string;
  arch: string;
  minecraftDir: string | null;
  modelsDir: string | null;
}

export interface NativeTextureEntry {
  path: string;
  name: string;
  folder: string;
}

export interface NativeModelFileEntry {
  id: string;
  fileName: string;
  relPath: string;
  modifiedMs: number;
}

export interface PickedProjectFile {
  path: string;
  name: string;
}

export interface NativeFsChangeEvent {
  channel: string;
  root: string;
  relPath: string;
  kind: 'create' | 'modify' | 'remove';
}

export interface NativeAutosaveMeta {
  projectName: string;
  savedAtMs: number;
  sourcePath: string | null;
}

export interface NativeBridgeStateEvent {
  channel: string;
  state: 'open' | 'closed' | 'error';
  detail: string | null;
}

export interface GlobalShortcutBinding {
  accelerator: string;
  action: string;
  description: string;
}

export interface GlobalShortcutsStatus {
  enabled: boolean;
  bindings: GlobalShortcutBinding[];
  errors: string[];
}

export type DesktopAction = 'toggle-play' | 'step-prev' | 'step-next' | 'toggle-pip' | 'focus-main';

export interface FfmpegInfo {
  available: boolean;
  path: string | null;
  version: string | null;
}

export interface MuxResult {
  outputPath: string;
  ffmpegPath: string;
}

export interface ModJarInfo {
  fileName: string;
  path: string;
  version: string | null;
}

export interface ModInstallStatus {
  modsDir: string | null;
  modsDirExists: boolean;
  installedJars: ModJarInfo[];
  bundledJarPath: string | null;
  expectedProtocolVersion: number;
  status: 'ok' | 'missing' | 'multiple' | 'no_minecraft_dir';
}

export interface ModInstallResult {
  installedPath: string;
  fileName: string;
  removedOld: string[];
}

export const NATIVE_FS_CHANGE_EVENT = 'mcstudio://fs-change';
export const NATIVE_BRIDGE_STATE_EVENT = 'mcstudio://bridge-state';
export const NATIVE_GLOBAL_SHORTCUT_EVENT = 'mcstudio://global-shortcut';
export const NATIVE_PIP_ACTION_EVENT = 'mcstudio://pip-action';

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isTauri();
  } catch {
    return false;
  }
}

function toUint8Array(data: ArrayBuffer | Uint8Array | number[]): Uint8Array<ArrayBuffer> {
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    return copy;
  }
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data);
}

// --- Phase 1 & 2: App info, scoped FS, dialogs, watcher, autosave ---

export async function getDesktopAppInfo(): Promise<DesktopAppInfo> {
  return invoke<DesktopAppInfo>('app_info');
}

export async function pickNativeDirectory(): Promise<string | null> {
  return invoke<string | null>('pick_directory');
}

export async function listNativePngFiles(root: string): Promise<NativeTextureEntry[]> {
  return invoke<NativeTextureEntry[]>('list_png_files', { root });
}

export async function listNativeBbModelFiles(root: string): Promise<NativeModelFileEntry[]> {
  return invoke<NativeModelFileEntry[]>('list_bbmodel_files', { root });
}

export async function readNativeBinaryFile(root: string, relPath: string): Promise<Uint8Array<ArrayBuffer>> {
  const raw = await invoke<ArrayBuffer | Uint8Array | number[]>('read_binary_file', { root, relPath });
  return toUint8Array(raw);
}

export async function writeNativeBinaryFile(root: string, relPath: string, bytes: Uint8Array): Promise<void> {
  await invoke<void>('write_binary_file', { root, relPath, bytes: Array.from(bytes) });
}

export async function pickSaveProjectPath(defaultName: string): Promise<string | null> {
  return invoke<string | null>('pick_save_project_path', { defaultName });
}

export async function pickOpenProjectPath(): Promise<PickedProjectFile | null> {
  return invoke<PickedProjectFile | null>('pick_open_project_path');
}

export async function readNativeProjectFile(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const raw = await invoke<ArrayBuffer | Uint8Array | number[]>('read_project_file', { path });
  return toUint8Array(raw);
}

export async function writeNativeProjectFile(path: string, bytes: Uint8Array): Promise<void> {
  await invoke<void>('write_project_file', { path, bytes: Array.from(bytes) });
}

export async function watchNativeDirectory(
  channel: string,
  root: string,
  extensions: string[],
): Promise<boolean> {
  return invoke<boolean>('watch_directory', { channel, root, extensions });
}

export async function unwatchNativeDirectory(channel: string): Promise<void> {
  await invoke<void>('unwatch_directory', { channel });
}

export async function onNativeFsChange(
  handler: (event: NativeFsChangeEvent) => void,
): Promise<() => void> {
  return listen<NativeFsChangeEvent>(NATIVE_FS_CHANGE_EVENT, (ev) => handler(ev.payload));
}

export async function writeNativeAutosave(
  projectName: string,
  sourcePath: string | null,
  bytes: Uint8Array,
): Promise<NativeAutosaveMeta> {
  return invoke<NativeAutosaveMeta>('write_autosave', {
    projectName,
    sourcePath,
    bytes: Array.from(bytes),
  });
}

export async function readNativeAutosaveMeta(): Promise<NativeAutosaveMeta | null> {
  return invoke<NativeAutosaveMeta | null>('read_autosave_meta');
}

export async function readNativeAutosaveBytes(): Promise<Uint8Array<ArrayBuffer>> {
  const raw = await invoke<ArrayBuffer | Uint8Array | number[]>('read_autosave_bytes');
  return toUint8Array(raw);
}

export async function clearNativeAutosave(): Promise<void> {
  await invoke<void>('clear_autosave');
}

// --- Phase 3: Native Rust WebSocket bridge, PIP overlay, global shortcuts, FFmpeg ---

export async function connectNativeBridge(
  channel: string,
  url: string,
  onBinaryFrame: (frame: ArrayBuffer) => void,
): Promise<void> {
  const ch = new Channel<ArrayBuffer | Uint8Array | number[]>();
  ch.onmessage = (payload) => {
    if (payload instanceof ArrayBuffer) {
      onBinaryFrame(payload);
    } else {
      const u8 = toUint8Array(payload);
      onBinaryFrame(u8.buffer);
    }
  };
  await invoke<void>('bridge_connect', { channel, url, onFrame: ch });
}

export async function sendNativeBridgeFrame(
  channel: string,
  bytes: Uint8Array,
  dropIfFull: boolean,
): Promise<boolean> {
  return invoke<boolean>('bridge_send_frame', {
    channel,
    bytes: Array.from(bytes),
    dropIfFull,
  });
}

export async function disconnectNativeBridge(channel: string): Promise<void> {
  await invoke<void>('bridge_disconnect', { channel });
}

export async function onNativeBridgeState(
  handler: (event: NativeBridgeStateEvent) => void,
): Promise<() => void> {
  return listen<NativeBridgeStateEvent>(NATIVE_BRIDGE_STATE_EVENT, (ev) => handler(ev.payload));
}

export async function togglePipOverlay(): Promise<boolean> {
  return invoke<boolean>('toggle_pip_overlay');
}

export async function isPipOverlayOpen(): Promise<boolean> {
  return invoke<boolean>('is_pip_overlay_open');
}

export const DEFAULT_DESKTOP_UI_ZOOM = 1.3;

export async function setMainAlwaysOnTop(enabled: boolean): Promise<boolean> {
  return invoke<boolean>('set_main_always_on_top', { enabled });
}

export async function getMainAlwaysOnTop(): Promise<boolean> {
  return invoke<boolean>('get_main_always_on_top');
}

export async function setPipAlwaysOnTop(enabled: boolean): Promise<boolean> {
  return invoke<boolean>('set_pip_always_on_top', { enabled });
}

export async function setDesktopUiZoom(factor: number): Promise<number> {
  return invoke<number>('set_ui_zoom', { factor });
}

export async function emitPipAction(action: DesktopAction): Promise<void> {
  await invoke<void>('emit_pip_action', { action });
}

export async function onPipAction(handler: (action: DesktopAction) => void): Promise<() => void> {
  return listen<{ action: DesktopAction }>(NATIVE_PIP_ACTION_EVENT, (ev) => handler(ev.payload.action));
}

export async function setGlobalShortcutsEnabled(enabled: boolean): Promise<GlobalShortcutsStatus> {
  return invoke<GlobalShortcutsStatus>('set_global_shortcuts_enabled', { enabled });
}

export async function getGlobalShortcutsStatus(): Promise<GlobalShortcutsStatus> {
  return invoke<GlobalShortcutsStatus>('get_global_shortcuts_status');
}

export async function onGlobalShortcut(handler: (action: DesktopAction) => void): Promise<() => void> {
  return listen<{ action: DesktopAction }>(NATIVE_GLOBAL_SHORTCUT_EVENT, (ev) => handler(ev.payload.action));
}

export async function detectFfmpeg(): Promise<FfmpegInfo> {
  return invoke<FfmpegInfo>('detect_ffmpeg');
}

export async function muxVideoAudio(
  videoPath: string,
  audioPath: string,
  outputPath: string,
): Promise<MuxResult> {
  return invoke<MuxResult>('mux_video_audio', { videoPath, audioPath, outputPath });
}

export async function pickMediaFile(filterName: string, extensions: string[]): Promise<string | null> {
  return invoke<string | null>('pick_media_file', { filterName, extensions });
}

export async function revealInExplorer(path: string): Promise<void> {
  await invoke<void>('reveal_in_explorer', { path });
}

// --- Phase 4: Launch file association & NeoForge mod jar helper ---

export async function takeLaunchFile(): Promise<PickedProjectFile | null> {
  return invoke<PickedProjectFile | null>('take_launch_file');
}

export async function checkModInstall(customModsDir?: string): Promise<ModInstallStatus> {
  return invoke<ModInstallStatus>('check_mod_install', {
    customModsDir: customModsDir ?? null,
  });
}

export async function installModJar(
  sourceJar?: string | null,
  targetModsDir?: string | null,
): Promise<ModInstallResult | null> {
  return invoke<ModInstallResult | null>('install_mod_jar', {
    sourceJar: sourceJar ?? null,
    targetModsDir: targetModsDir ?? null,
  });
}

// --- Phase 5: Integrated Minecraft launcher & Mods / Shaderpacks / Resourcepacks manager ---

export type McAddonKind = 'mods' | 'shaderpacks' | 'resourcepacks';
export type McLaunchMode = 'dev' | 'launcher';

export interface MinecraftEnvInfo {
  defaultMinecraftDir: string | null;
  devModDir: string | null;
  devRunDir: string | null;
  activeGameDir: string | null;
  detectedLauncher: string | null;
  bundledJarPath: string | null;
  installedBridgeJars: ModJarInfo[];
  counts: {
    mods: number;
    shaderpacks: number;
    resourcepacks: number;
  };
}

export interface McAddonItem {
  fileName: string;
  path: string;
  sizeBytes: number;
  modifiedMs: number;
  enabled: boolean;
  isDirectory: boolean;
  isBridgeMod: boolean;
}

export interface LaunchMinecraftResult {
  ok: boolean;
  method: string;
  message: string;
  installedBridgeMod: string | null;
}

export async function getMinecraftEnv(
  customGameDir?: string | null,
  mode?: McLaunchMode,
): Promise<MinecraftEnvInfo> {
  return invoke<MinecraftEnvInfo>('get_minecraft_env', {
    customGameDir: customGameDir ?? null,
    mode: mode ?? null,
  });
}

export async function listMcAddons(gameDir: string, kind: McAddonKind): Promise<McAddonItem[]> {
  return invoke<McAddonItem[]>('list_mc_addons', { gameDir, kind });
}

export async function addMcAddons(gameDir: string, kind: McAddonKind): Promise<McAddonItem[]> {
  return invoke<McAddonItem[]>('add_mc_addons', { gameDir, kind });
}

export async function toggleMcAddon(
  gameDir: string,
  kind: McAddonKind,
  fileName: string,
): Promise<McAddonItem[]> {
  return invoke<McAddonItem[]>('toggle_mc_addon', { gameDir, kind, fileName });
}

export async function removeMcAddon(
  gameDir: string,
  kind: McAddonKind,
  fileName: string,
): Promise<McAddonItem[]> {
  return invoke<McAddonItem[]>('remove_mc_addon', { gameDir, kind, fileName });
}

export async function pickLauncherExe(): Promise<string | null> {
  return invoke<string | null>('pick_launcher_exe');
}

export async function launchMinecraft(options: {
  gameDir?: string | null;
  launchMode: McLaunchMode;
  customLauncherPath?: string | null;
  ensureBridgeMod?: boolean;
}): Promise<LaunchMinecraftResult> {
  return invoke<LaunchMinecraftResult>('launch_minecraft', {
    gameDir: options.gameDir ?? null,
    launchMode: options.launchMode,
    customLauncherPath: options.customLauncherPath ?? null,
    ensureBridgeMod: options.ensureBridgeMod ?? true,
  });
}

export interface RecommendedModStatus {
  slug: string;
  name: string;
  category: 'shader' | 'optimization' | string;
  description: string;
  installed: boolean;
  fileName: string | null;
}

export interface InstallRecommendedResult {
  installed: string[];
  skipped: string[];
  errors: string[];
  statuses: RecommendedModStatus[];
}

export async function getRecommendedModsStatus(gameDir: string): Promise<RecommendedModStatus[]> {
  return invoke<RecommendedModStatus[]>('get_recommended_mods_status', { gameDir });
}

export async function installRecommendedMods(gameDir: string): Promise<InstallRecommendedResult> {
  return invoke<InstallRecommendedResult>('install_recommended_mods', { gameDir });
}
