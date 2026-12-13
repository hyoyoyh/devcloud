# Tauri v2 + Rust 데스크톱 앱 확장 계획

MC-Studio Bridge의 기존 모노레포(`/mod` + `/web`)를 유지하면서 네이티브 데스크톱 앱(`/desktop`)으로 확장하기 위한 설계 문서입니다.

## 디렉토리 구조

```text
devcloud/
├── mod/                 # NeoForge 1.21.1 모드 (Java 21, Netty WS 127.0.0.1:25580)
├── web/                 # React 19 + TS + Vite + Three.js (브라우저 + Tauri 공용 프론트엔드)
└── desktop/             # Tauri v2 + Rust 데스크톱 쉘 및 네이티브 백엔드
    ├── package.json     # @tauri-apps/cli 스크립트 (dev / build)
    └── src-tauri/
        ├── Cargo.toml
        ├── tauri.conf.json
        ├── capabilities/default.json
        ├── icons/
        └── src/
            ├── main.rs
            ├── lib.rs
            └── commands.rs
```

## 아키텍처 원칙

1. **듀얼 타깃 유지**: `/web`은 일반 브라우저(`npm --prefix web run dev`)와 Tauri 데스크톱(`npm --prefix desktop run dev`) 모두에서 동일하게 동작합니다.
2. **플랫폼 어댑터 격리**: 모든 Tauri IPC 호출은 `web/src/platform/tauri.ts`에 모아 `isTauriRuntime()`으로 분기합니다.
3. **모드 규칙 보존**: Java(`/mod`)는 여전히 Netty WS 서버, PoseStack 렌더링, FBO 캡처만 담당하며, 파일시스템/네이티브 대화상자/사이드카 연동은 Rust(`/desktop`)로 분리합니다.

## 단계별 로드맵

### Phase 1: Tauri v2 부트스트랩 & 브릿지 호환 (구현 완료)
- `mod/.../OriginGuard.java`: Tauri v2 WebView Origin(`http://tauri.localhost`, `https://tauri.localhost`, `tauri://localhost`) 허용 + JUnit 테스트
- `/desktop`: Tauri v2 Rust 크레이트, `tauri.conf.json`(`../../web/dist` 및 `http://localhost:5173` 연결), 기본 아이콘, ACL capabilities
- `desktop/src-tauri/src/commands.rs`: OS별 `.minecraft` 경로 탐색(`app_info`), 경로 이탈 방지 스코프 파일 I/O(`list_png_files`, `read_binary_file`, `write_binary_file`), 네이티브 폴더/프로젝트 대화상자(`pick_directory`, `pick_save_project_path`, `pick_open_project_path`, `read_project_file`, `write_project_file`) + Rust 단위 테스트
- `web/src/platform/tauri.ts` & `web/src/textures/storageAdapter.ts`: `TauriTextureAdapter` 구현 및 `TextureStudioWorkspace` / `App.tsx` `.mcstudio` 네이티브 저장 연결

### Phase 2: 파일 감시 · 자동 복구 · 모델 폴더 동기화 (구현 완료)
- `desktop/src-tauri/src/watcher.rs`: `notify` 크레이트 기반 재귀 파일 감시(`watch_directory` / `unwatch_directory`), 150ms 디바운스, `mcstudio://fs-change` 이벤트 브로드캐스트 + 단위 테스트
- `TextureStudioWorkspace.tsx`: 연결된 로컬 폴더 실시간 감시 — Aseprite/외부 에디터에서 `.png` 저장 시 캔버스 자동 리로드 및 `UPDATE_TEXTURE` 즉시 인게임 반영 (자체 저장 600ms 디바운스로 루프 방지)
- `ModelLibraryWorkspace.tsx` & `App.tsx`: `.minecraft/mcstudio/models` 자동 스캔(`list_bbmodel_files`) + 실시간 감시 — Blockbench에서 `.bbmodel` 저장 시 모델 라이브러리 갱신 및 활성 씬 모델 자동 재업로드(`UPLOAD_MODEL` → `SET_MODEL`)
- `App.tsx` & `ProjectLobby.tsx` & `BottomGlobalBar.tsx`: 네이티브 `.mcstudio` 열기(`Ctrl+O`/대화상자), 최근 프로젝트 `filePath` 디스크 재오픈, 5초 디바운스 원자적 자동 저장(`write_autosave`) 및 시작 시 크래시 복구 배너(`[복구]`/`[무시]`)

### Phase 3: Rust 백엔드 오프로딩 & 데스크톱 전용 워크플로우 (구현 완료)
- `desktop/src-tauri/src/bridge.rs` & `web/src/net/BridgeClient.ts`: `tokio-tungstenite` 루프백 전용 네이티브 WebSocket 전송 계층 + Tauri v2 `Channel` 바이너리 스트리밍(백그라운드 탭 스로틀링 회피, 채널별 `main`/`pip` 분리)
- `desktop/src-tauri/src/shortcuts.rs`: `tauri-plugin-global-shortcut` 기반 글로벌 단축키(`Ctrl+Alt+Space` 재생/일시정지, `Ctrl+Alt+←/→` 프레임 이동, `Ctrl+Alt+P` PIP 오버레이 토글) — 마인크래프트가 포커스된 상태에서도 동작
- `desktop/src-tauri/src/window_ops.rs` & `web/src/components/PipOverlayApp.tsx`: Always-on-Top 프레임리스 미니 PIP 오버레이 창(`index.html?mode=pip`, 독립 `pip` 채널 24fps 스트림 수신, 드래그 이동, 메인 창 제어/포커스) + 메인 창 항상 위 토글
- `desktop/src-tauri/src/media.rs` & `ExportModal.tsx`: FFmpeg 사이드카/PATH 자동 감지(`detect_ffmpeg`), 영상+오디오 합치기(`mux_video_audio`), OS 파일 탐색기 열기(`reveal_in_explorer`)

### Phase 4: 패키징 · 파일 연결 · 모드 도우미 · CI/CD (구현 완료)
- `desktop/src-tauri/tauri.conf.json`: `.mcstudio` / `.bbmodel` OS 파일 연결(`fileAssociations`) 및 Windows NSIS/MSI·macOS·Linux 번들 메타데이터 구성
- `desktop/src-tauri/src/commands.rs` (`LaunchFileState`, `take_launch_file`) + `web/src/App.tsx`: 탐색기/Finder에서 `.mcstudio` 또는 `.bbmodel` 더블클릭 실행 시 즉시 프로젝트/모델 로드
- `desktop/src-tauri/src/mod_helper.rs` + `web/src/App.tsx`: `.minecraft/mods`의 `mcstudio_bridge*.jar` 설치·중복 상태 점검(`check_mod_install`), ZIP 시그니처 검증 및 구버전 자동 정리 후 원클릭 설치/업데이트(`install_mod_jar`)
- `.github/workflows/desktop-release.yml`: 태그(`v*`) 푸시 시 Web/Mod/Rust 전체 검증 → NeoForge 모드 `.jar` 빌드 → Windows/macOS/Linux Tauri 인스톨러 자동 빌드 및 Draft 릴리스 생성

## 실행 방법

```bash
# 개발 모드 (Vite dev 서버 자동 실행 + Tauri 데스크톱 창)
npm --prefix desktop run dev

# 프로덕션 번들 빌드
npm --prefix desktop run build

# Rust 단위 테스트
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```
