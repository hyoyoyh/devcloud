# 프로젝트 개발 상태 명세서
*최종 업데이트: 2026-12-13*

## 1. 현재까지 완료된 구현 내역
- 프로젝트 초기 설정, DevCloud 환경, CLAUDE.md 워크플로우, Claude Code 세션 훅(자동 pull/push) 구성 완료
- 프로젝트 정의(MC-Studio Bridge) 및 핵심 아키텍처 규칙을 `CLAUDE.md`에 명시
- **Phase 1: 브릿지 통신 코어 MVP** (브랜치 `feature/phase1-bridge-core`)
  - 모노레포: `/mod` (NeoForge 21.1.268, MC 1.21.1, Java 21, ModDevGradle 2.0.150, Gradle 9.2.1), `/web` (React 19 + TS + Vite)
  - Netty WebSocket(127.0.0.1:25580, daemon 스레드, 비동기 bind), MessagePack 코덱, Origin 검사, 프로토콜 버전 검사
  - `netty-codec-http`는 MC 번들 버전 4.1.97.Final로 고정해 jarJar로 내장 (`strictly` + `prefer`)
  - 웹: 연결 배지와 자동 재연결, RTT, 동기화 지표(송신/수신/반영 Hz, seq 차이), 60Hz rAF 송신 루프
- **Phase 1.5: 싱글플레이 전용 구조로 리팩토링 + 포즈 파이프라인** (같은 브랜치)
  - 데디케이티드 서버 지원과 서버 측 로직 제거: `ServerApplier`(20Hz), 서버 명령어, 갑옷 거치대 타깃, 카메라 회전 방식 `ClientApplier`
  - WS 서버는 `ClientBridge`(`@EventBusSubscriber(value = Dist.CLIENT)`, `FMLClientSetupEvent`)에서만 시작
  - `ClientPoseRegistry` (`Map<UUID, PoseState>`): Netty 스레드가 직접 갱신하고 렌더 스레드가 읽음. UUID 키라서 청크를 다시 로드해도 포즈가 즉시 유지됨
  - `PoseState`: 로컬 nanoTime 기반 보간(직전 업데이트 간격만큼 blend, 최대 50ms) → 게임 틱과 분리된 60fps 이상 렌더링
  - `StudioActorEntity` (AI 없음, 밀리지 않음, 피해 없음. 크리에이티브에서 공격하면 제거)
  - `StudioHumanoidRenderer`: 액터 전용 렌더러이자, `RenderPlayerEvent.Pre`(로컬 플레이어 포함)와 `RenderLivingEvent.Pre`(그 밖의 생물)에서 대체 렌더러로 쓰여 **모든 엔티티가 같은 모델/본 파이프라인**을 탐. 갑옷/손 아이템/머리 레이어 유지
  - 모델 ID: `player`, `player:<이름>`(스킨 비동기 로드), `bbmodel:<id>`(`.minecraft/mcstudio/models`, 2초마다 다시 로드, Blockbench 4/5 outliner 지원)
  - 클라이언트 명령어 `/mcsb actor spawn|select|model|clear|status` (내장 서버를 직접 호출하므로 OP 불필요)
  - 프로토콜 v2: `SET_BONES`(부분 업데이트, 회전/위치/스케일), `SET_MODEL`, `RESET_POSE`, STATUS `targetDesc`. `SET_HEAD_ROT`은 호환용으로 유지
  - 웹: 본 선택 칩(휴머노이드 6개 + bbmodel 본 추가), 회전/위치/스케일 슬라이더, 모델 ID 입력, 포즈 리셋, 여러 본 사인파 테스트
  - 버그 수정: 포즈가 있는 엔티티가 여러 개일 때 applyHz가 두 배로 집계되던 문제 → 더 새로운 seq만 집계(uint32 순환 고려)
  - 검증: mod 테스트 29개, web 테스트 8개 통과. standalone 브릿지 E2E에서 송신 61, 수신 60, 렌더 반영 60Hz, RTT 1.6ms, seq 차이 1, 모델/본/리셋/대상 전환 반영 확인

- **Phase 2: `.bbmodel` 로더 + 모델 업로드 + 웹 뷰어** (같은 브랜치, 프로토콜 v3)
  - 좌표 변환·행렬·UV 규칙을 `docs/bbmodel.md`에 정리. Java(`BbPose`/`BbMesh`)와 TS(`skeleton.ts`/`mesh.ts`)가 같은 규칙을 구현하고, `docs/fixtures/arm_rig.bbmodel`의 기준 숫자(독립 계산)를 **양쪽 테스트가 같은 값으로 검증**
  - 양쪽 `.bbmodel` 파서: 본 트리(Blockbench 4/5), pivot, 큐브 크기/위치/회전/inflate, UV(`box_uv` 보완 포함), 내장 Base64 텍스처
  - 모드: `UPLOAD_MODEL`(0x14, 최대 16 MiB, 다른 패킷은 64 KiB 유지) → `ClientModelRegistry`(MC 비의존, 최대 32개) → `MODEL_STATUS`(0x91) 응답. 업로드가 같은 id의 파일보다 우선. `BbModelLibrary`가 렌더 스레드에서 `DynamicTexture` 등록, 재업로드 시 버전으로 교체
  - 모드 렌더: 로드 시 `BbMesh`로 면 정점/UV를 미리 계산(프레임당 표 조회·배열 할당 없음), `BbPose` 행렬을 `pushPose`/`mulPose`로 부모→자식 누적. `RenderPlayerEvent.Pre`/`RenderLivingEvent.Pre` 후킹은 Phase 1.5 그대로
  - `UPDATE_BONE_POSE`는 기존 `SET_BONES`(0x11)의 별칭(새 패킷 없음). 웹은 64개 초과 본을 여러 패킷으로 분할
  - 웹: Three.js 뷰포트(OrbitControls, 격자, 선택 본 pivot 마커), `.bbmodel` 드래그 앤 드롭/파일 선택, 본 트리 Outliner, X/Y/Z 회전·위치·스케일 슬라이더, 업로드 결과 표시, 재연결 시 모델 자동 재전송, 게임에서 못 쓰는 본 이름은 비활성. Three.js는 lazy 로드
  - 검증: mod 테스트 44개, web 테스트 20개, `tsc`/`vite build` 통과. Playwright(headless Chromium + standalone 브릿지)로 드롭 → 트리 → 업로드 등록 → SET_MODEL → 슬라이더 포즈 수신, 잘못된 파일 오류 표시, 뷰포트 렌더(스크린샷) 확인

- **Phase 3 (A): 웹 타임라인 + 3D 회전 기즈모** (같은 브랜치, 프로토콜 변경 없음, **웹 전용 변경**)
  - 전체 계획: (A) 타임라인+기즈모 → (B) FABRIK IK → (C) 인게임 F8 모션 녹화. 이번에 (A) 완료
  - `web/src/timeline/model.ts`(순수 로직): 트랙/키프레임(프레임 정수, 키마다 `linear`|`bezier` + CSS cubic-bezier 핸들 4개, 오버슈트 허용), `sampleTimeline`(소수 프레임 샘플링, 범위 밖은 첫/끝 키 유지), setKey/deleteKey/moveKey/setInterpolation/setLength/setFps, `advanceFrame`(실시간 기준 재생 시계, 반복/종료)
  - `usePoseLoop`를 제너레이터 방식으로 일반화(사인파 테스트와 타임라인 재생이 같은 60Hz 송신 경로). `useTimelinePlayer`: 재생은 경과 시간으로 샘플링하므로 30fps 타임라인도 60Hz로 매 패킷 다른 값 전송. 일시정지/스크러빙은 정수 프레임에 스냅
  - **`UPDATE_POSE_BATCH`는 별도 패킷이 아니라 `SET_BONES`(0x11)**: 키가 있는 모든 본을 한 번에 담아 보냄(`docs/protocol.md`에 명시)
  - UI(`Timeline.tsx`, `BezierEditor.tsx`): 재생/일시정지, 처음/끝, 반복, 프레임/길이/FPS 입력, 눈금자 드래그 스크러빙, 본별 트랙, 키 추가/삭제/드래그 이동(다른 키 위로는 이동 불가), 선택 키의 선형/베지어 전환 + 곡선 편집(핸들 드래그, 프리셋 4종), 자동 키(기본 ON), 단축키(Space 재생, ←/→ 1프레임, Delete 키 삭제)
  - 3D 기즈모(`ModelViewer.tsx`): 본 메쉬 클릭으로 선택, `TransformControls`(회전, local)로 직접 조작 → `timeline/boneRotation.ts`가 본 쿼터니언을 포즈 오일러(ZYX)로 변환(현재 값에 가장 가까운 표현 선택, ±180° 연속 보정) → 슬라이더/자동 키/인게임 즉시 반영. 재생·사인파 중에는 기즈모 비활성
  - 검증: web 테스트 33개(+13: 보간/베지어/편집/시계/기즈모 변환), `tsc`/`vite build` 통과. Playwright(headless Chromium + standalone 브릿지) E2E: 자동 키, 스크러빙 값(프레임 15 → rx 50), 눈금자 드래그, 베지어 곡선 변경, **재생 58Hz·단조 증가·패킷마다 다른 값**, 뷰포트 클릭 선택, 기즈모 링 드래그 → 슬라이더/키/와이어 반영, 드래그 후 카메라 복구 확인. E2E 훅 `window.__mcsbViewer`는 `import.meta.env.DEV`에서만 존재(프로덕션 번들에 없음 확인)

- **Phase 3 (B): 웹 FABRIK IK 엔진** (같은 브랜치, 프로토콜 변경 없음, **웹 전용**)
  - `web/src/ik/fabrik.ts`: 순수 FABRIK(루트 고정, 마디 길이 보존, 도달 불가 시 타겟 방향으로 직선, 겹친 관절/1점 체인 안전). `ik/chain.ts`: bbmodel 본 계층에서 체인 계산(선택한 본 = 이펙터(손목/발목), 그 위 N개 본이 회전). `ik/solveChain.ts`: 솔버 결과를 본별 최단 호(swing) 회전으로 바꾸고 `poseEulerFromQuaternion`으로 포즈 오일러 변환(비틀림 유지, 오일러 연속성 보정)
  - 뷰포트: IK 모드에서 이펙터 피벗에 이동 `TransformControls` 타겟 기즈모(드래그 중이 아니면 손목을 따라다님). 드래그 중 포인터 이동마다 솔브 → `commitBones`(포즈 + 자동 키 + 60Hz SET_BONES) → 인게임 즉시 반영. IK 중에는 회전 기즈모 비활성, 재생/사인파 중에는 둘 다 비활성
  - UI(`IkPanel.tsx`): IK 모드 토글, 회전할 상위 본 수, 체인 표시. 이펙터 본 자체는 회전/키잉하지 않음
  - 검증: web 테스트 42개(+9: FABRIK 길이 보존/도달/도달 불가/퇴화, 체인 선택, arm_rig 스켈레톤에서 반환된 각도만으로 포즈를 재구성해 손목이 타겟에 도달·루트/본 길이 유지·도달 불가 시 정렬). Playwright E2E: 체인 표시, 기즈모 드래그 중 손목-타겟 오차 0.0001블록 이하, 본·arm만 전송/키잉, 도달 불가 시 NaN 없이 쭉 뻗음, 재생 중 기즈모 숨김

- **Phase 3 (B+): IK 체인 길이 UI + 폴 타겟** (같은 브랜치, 웹 전용, 프로토콜 변경 없음. FABRIK/FK 베이킹 방식은 그대로)
  - 체인 길이: IK 패널에서 이펙터 위 부모 본 수를 **2~5**(기본 2)로 지정. 부모가 더 적은 본이면 체인이 짧아지고 안내 표시
  - 폴 타겟: 중간 관절이 있는 체인(본 3개 이상)에서 뷰포트에 **주황 구체 핸들 + 이동 기즈모 + 중간 관절까지 연결선** 표시. 월드 좌표에 고정되며(체인이 바뀔 때만 현재 굽힘 방향으로 재배치, 일직선이면 앞쪽 -Z), 드래그하면 같은 타겟으로 다시 풀어 인게임에 반영
  - `fabrik(…, { pole, poleStrength })`: 반복 시작 직전에 중간 관절을 루트→타겟 축 기준 폴 쪽 반평면으로 투영(`nudgeToPole`). 관절의 축에서 떨어진 거리는 유지하되 거의 일직선이면 본 길이의 절반까지 부풀려 아치를 만듦. 이후 FABRIK은 폴 평면 안에서만 움직이므로 팔꿈치가 뒤집히지 않음. 폴이 축 위에 있으면 일반 FABRIK로 폴백. 넛지 직후엔 최소 1회 반복을 보장(타겟이 가만히 있어도 폴만 끌 수 있음)
  - 검증: web 테스트 48개(+6: 양쪽 폴에서 팔꿈치 방향, 잘못된 쪽 뒤집기, 폴 없음 하위 호환, 긴 체인 평면 유지, 부분 강도, arm_rig 스켈레톤에서 반대 폴 두 개). E2E: 체인 길이 2~5 클램프/짧은 계층 안내, 폴 드래그 중·후 팔꿈치가 폴 쪽으로 굽고 손목 오차 ~0, NaN 없음. 3A/3B 회귀 통과(3A 스크립트의 뷰포트 높이·피킹 좌표는 IK 패널로 바뀐 레이아웃에 맞춰 수정)

- **Phase 4: 가상 카메라 FBO 스트리밍 · F9 구도 스냅샷 · `.mcstudio` 프로젝트** (같은 브랜치, 프로토콜 v4)
  - 설계 정본: `docs/phase4-camera.md`, 프로토콜 정본: `docs/protocol.md` (v4, Java/TS 골든 벡터 일치)
  - 모드 오프스크린 캡처 & 호환(`client/camera/`, `mixin/`):
    - `VirtualCameraCapture`: `RenderFrameEvent.Pre`(WORLD 모드, 가상 카메라로 `TextureTarget` 640×360 렌더) / `RenderLevelStageEvent.AFTER_LEVEL`(MIRROR 모드, 메인 화면 16:9 크롭 blit) / `RenderFrameEvent.Post`(PBO 논블로킹 폴링). 구독자 없을 때 3초 후 GL 리소스 해제
    - Mixin 3종(`MinecraftAccessor`, `CameraMixin`, `LevelRendererMixin`): `mainRenderTarget` 교체, 가상 카메라 `Camera.setup` 덮어쓰기(`detached=true`), 바닐라 청크 오클루전 그래프 재사용 + 엔티티 외곽선 스킵
    - 호환 폴백(`RenderCompat`): Iris 셰이더팩 활성(`MIRROR_SHADER`), Fabulous 그래픽(`MIRROR_FABULOUS`), 가상 렌더 예외 시 세션 미러 고정(`MIRROR_FALLBACK`)
    - 비동기 스트리밍(`PboReadback`, `FrameStreamer`, `JpegFrameEncoder`, `StreamPacer`): 2-슬롯 PBO + `glFenceSync` 폴링 → 데몬 인코더 스레드(`mcsb-cam-encoder`, latest-wins 3-버퍼 풀) → 24fps JPEG 75% 인코딩 → 구독 채널 중 `isWritable()`에만 전송
    - F9 구도 스냅샷(`CameraSnapshotKey`): 키 매핑 등록(`F9`), 메인 카메라 위치·회전·실제 FOV 캡처 → `CAMERA_SNAPSHOT`(0x93) 전송. `ClientEvents`에서 `STATUS.anchor` 보고
  - 웹 카메라 트랙 · PIP · `.mcstudio` 프로젝트:
    - `timeline/camera.ts` + `components/cameraOverlay.ts` + `ModelViewer.tsx`: Catmull-Rom 탄젠트 3차 베지어 카메라 경로, 최단 회전 yaw unwrap, `STATUS.anchor` 기반 3D 뷰포트 경로/키 마커/프러스텀 렌더링
    - `components/CameraPip.tsx`: 뷰포트 우상단 320×180 PIP 캔버스(`createImageBitmap` 비동기 latest-wins 디코딩, 구독 토글, 모드/FPS/용량 표시)
    - `components/CameraPanel.tsx` + `Timeline.tsx` + `App.tsx`: F9 수신 시 플레이헤드 프레임에 카메라 키 자동 추가, 타임라인 카메라 트랙(이동/삭제/베지어 타이밍 편집), 60Hz `SET_VIRTUAL_CAMERA` 송신(카메라 단독 타임라인 60Hz 페이싱 포함)
    - `project/zip.ts` + `project/project.ts` + `components/ProjectBar.tsx`: `.bbmodel` 원본 + 본 타임라인 + 카메라 트랙 + 수동 포즈를 `.mcstudio`(ZIP) 파일로 저장/불러오기(드래그 앤 드롭 지원), 불러오기 시 모드에 `UPLOAD_MODEL` → `SET_MODEL` → `RESET_POSE` 자동 동기화
  - 검증: mod JUnit 테스트 59개(+15), web Vitest 테스트 69개(+21), `tsc --noEmit`, `vite build` 모두 통과. (Phase 1.5~3B+ 인게임 실환경 테스트에서 `.bbmodel` UV/회전 부호, `DynamicTexture`, 타임라인 재생, 3D 기즈모, FABRIK IK + 폴 타겟 정상 동작 확인 완료)

- **Tauri v2 + Rust 데스크톱 앱 기반 확장 (Phase 1)** (설계 정본: `docs/tauri-plan.md`)
  - `/desktop` Tauri v2 + Rust 크레이트(`mcstudio-desktop`) 구성: `tauri.conf.json`이 `../../web/dist`와 `http://localhost:5173`을 참조하는 웹/데스크톱 듀얼 타깃 구조, 기본 RGBA/ICO 앱 아이콘 및 `capabilities/default.json`
  - `desktop/src-tauri/src/commands.rs`: OS별 `.minecraft` 경로 탐색(`app_info`), 경로 이탈 방지 스코프 파일 I/O(`list_png_files`, `read_binary_file`, `write_binary_file`), 네이티브 OS 폴더·프로젝트 대화상자(`pick_directory`, `pick_save_project_path`, `pick_open_project_path`, `read_project_file`, `write_project_file`) + Rust 단위 테스트 3개
  - 모드 호환: `OriginGuard.java`에 `tauri.localhost` 허용 추가(`http://tauri.localhost`, `https://tauri.localhost`, `tauri://localhost`) + `BridgeServerTest` 검증
  - 웹 플랫폼 어댑터: `web/src/platform/tauri.ts`(`isTauriRuntime()`), `TauriTextureAdapter` 구현 및 `TextureStudioWorkspace` 폴더 연결 / `App.tsx` `.mcstudio` 네이티브 저장(탭별 경로 기억 덮어쓰기) 연동
  - 검증: `cargo test`/`cargo build` 통과(Rust 테스트 3개), `npm --prefix web test` 92개 통과, `tsc --noEmit`/`vite build` 통과, `mod` Gradle JUnit 테스트 통과
- **Tauri v2 + Rust 데스크톱 앱 Phase 2: 실시간 파일 감시 · 모델 폴더 동기화 · 네이티브 열기/자동 복구** (`docs/tauri-plan.md`)
  - `desktop/src-tauri/src/watcher.rs`: `notify` 기반 재귀 파일 감시(`watch_directory`/`unwatch_directory`, 150ms 디바운스, `mcstudio://fs-change` 이벤트)
  - `desktop/src-tauri/src/commands.rs`: `.bbmodel` 스캐너(`list_bbmodel_files` + 프로토콜 ID 정규화) 및 원자적 자동 저장/복구(`write_autosave`/`read_autosave_meta`/`read_autosave_bytes`/`clear_autosave`)
  - `web`: 텍스처 외부 변경 자동 리로드+인게임 반영(`TextureStudioWorkspace`), `.minecraft/mcstudio/models` 자동 동기화 및 Blockbench 저장 시 활성 모델 핫리로드(`ModelLibraryWorkspace`, `App`), 네이티브 열기(`Ctrl+O`)·최근 프로젝트 `filePath` 디스크 재오픈·5초 디바운스 자동 저장 및 로비 복구 배너(`ProjectLobby`, `BottomGlobalBar`, `App`)
- **Tauri v2 + Rust 데스크톱 앱 Phase 3: Rust 네이티브 WS 브릿지 · 글로벌 단축키 · 미니 PIP 창 · FFmpeg Mux** (`docs/tauri-plan.md`)
  - `desktop/src-tauri/src/bridge.rs` + `web/src/net/BridgeClient.ts`: `tokio-tungstenite` 루프백 네이티브 WebSocket + Tauri v2 `Channel` 바이너리 프레임 전송(웹 브라우저와 동일 API 유지, 채널 `main`/`pip` 분리)
  - `desktop/src-tauri/src/shortcuts.rs`: `tauri-plugin-global-shortcut` 글로벌 단축키(`Ctrl+Alt+Space`, `Ctrl+Alt+←/→`, `Ctrl+Alt+P`) 및 설정 모달 ON/OFF 토글
  - `desktop/src-tauri/src/window_ops.rs` + `web/src/components/PipOverlayApp.tsx` + `main.tsx`: Always-on-Top 미니 PIP 오버레이 창(`?mode=pip`) 및 메인 창 항상 위 토글
  - `desktop/src-tauri/src/media.rs` + `ExportModal.tsx`: FFmpeg 사이드카/PATH 감지, 영상+오디오 합치기(`mux_video_audio`), 출력 폴더 탐색기 열기(`reveal_in_explorer`)
- **Tauri v2 + Rust 데스크톱 앱 Phase 4: 파일 연결 · 모드 `.jar` 도우미 · CI/CD 릴리스 파이프라인** (`docs/tauri-plan.md`)
  - `desktop/src-tauri/tauri.conf.json` + `commands.rs`(`LaunchFileState`, `take_launch_file`) + `App.tsx`: `.mcstudio`/`.bbmodel` OS 파일 연결 및 더블클릭 실행 시 즉시 열기
  - `desktop/src-tauri/src/mod_helper.rs` + `App.tsx`: `.minecraft/mods`의 `mcstudio_bridge*.jar` 감지/중복 검사(`check_mod_install`) 및 ZIP 검증·구버전 정리·원클릭 설치(`install_mod_jar`)
  - `.github/workflows/desktop-release.yml`: Web/Mod/Rust 검증 → NeoForge `.jar` 아티팩트 → Windows/macOS/Linux Tauri 번들 Draft 릴리스 자동화
- **인게임 카메라 뷰포트 Phase 1 + Step A/B/C 완료 (인게임 메인 뷰포트 · 셰이더 WYSIWYG · 가변 고해상도 스트리밍 · 투명 3D AR 관절/기즈모 오버레이)**
  - **Step A (인게임 카메라 제어 정상화 · 셰이더 WYSIWYG · 기본 화면 통합)**:
    - 모드 `ClientEvents.java`: 선택 액터가 없을 때 `STATUS.anchor`를 로컬 플레이어(`mc.player`)로 자동 폴백해 가상 카메라가 월드 원점 지하 `(0, 1.9, -3.5)`로 빠지는 문제 해결
    - 모드 `VirtualCameraCapture.java`: `overrideActive=true`일 때 별도 이중 렌더를 생략하고 메인 패스(`AFTER_LEVEL`)를 1회 캡처(`VIDEO_MODE_WORLD`) → Iris 셰이더·Fabulous 그래픽 100% WYSIWYG 지원 및 GPU 부하 절반 감소, `RenderHighlightEvent.Block` 취소로 블록 외곽선 제거
    - 웹 `App.tsx` + `StudioEditor.tsx` + `InGameCameraViewport.tsx`: 카메라/모델 에디터 모두 **인게임 카메라 화면**을 기본 뷰포트로 전환, 모델 에디터에서 필요 시에만 `모델 격리 편집 (3D)` 전환, `웹 카메라 제어 ↔ 인게임 자유 이동` 토글 추가, `overrideActive` 상태에서 Iris 셰이더여도 Orbit/Fly 드래그 허용
  - **Step B / Phase 2 (뷰포트 가변 해상도·FPS·품질 스트리밍)**:
    - 프로토콜 하위 호환 확장(`CAMERA_STREAM 0x15`): `[0x15, enabled, width?, height?, fps?, quality?]` (기본 640×360@24fps는 기존 2바이트 호환 유지)
    - 모드 `BridgeState.StreamProfile` + `BridgeServer.recomputeStreamProfile()` + `VirtualCameraCapture.ensureResources()`: 다중 구독자 중 최대 화질 1회 캡처·동적 FBO/PBO/인코더 재할당
    - 웹 `packets.ts` + `BridgeClient.ts` + `useVideoFrameCanvas.ts` + `StudioEditor.tsx`: `360p (640×360@24)` / `540p (960×540@30, 기본)` / `720p (1280×720@30)` 실시간 전환 UI
  - **Step C (인게임 화면 클릭 관절/기즈모/IK 투명 3D AR 오버레이 정밀화)**:
    - `web/src/bbmodel/humanoidModel.ts` + `humanoidModel.test.ts`: `StudioHumanoidRenderer`의 `0.9375` 플레이어 스케일, 좌우 대칭(`+X` 오른팔/오른다리), `HumanoidPoser`의 `scale(-1,-1,1)` 회전/이동 부호 매핑(`convertHumanoidBoneSpace`)을 정확히 일치시키고 마네킹 텍스처를 내장해 `모델 격리 편집 (3D)`에서도 `player` 모델 표시·편집 가능
    - `web/src/components/InGameArOverlay.tsx`: 16:9 인게임 비디오 위에 배경 투명 Three.js 캔버스(`alpha: true`)를 1:1 카메라 동기화(`worldToScene`, `sceneCameraEuler`, `fov`)로 중첩. 관절 피벗 점 + 와이어프레임 표시 토글(`관절 ON/OFF`), 플로팅 AR 툴바(`AR 정렬` 상태, `회전/이동/IK`, `관절 리셋`, `격리 3D`), 관절 직접 클릭 선택 및 60Hz `SET_BONES` 기즈모 드래그(빈 공간 드래그는 카메라 Orbit/Fly로 라우팅)
  - **Step D + 64×64 마인크래프트 스킨 규격 테스트 `.bbmodel` 제작·적용**:
    - `web/src/bbmodel/skinBbModel.ts` + `skinBbModel.test.ts`: 64×64 마인크래프트 스킨 공식 UV 규격(1레이어 6부위 + 2레이어 Hat/Jacket/Sleeves/Pants 6부위, 클래식 4px/슬림 3px 지원, `root → body → head/right_arm/left_arm + right_leg/left_leg` 계층)의 Blockbench 4/5 `.bbmodel` 생성기 구현
    - `docs/fixtures/test_skin_player.bbmodel`, `web/public/models/test_skin_player.bbmodel`, `web/src/bbmodel/testSkinModel.ts`: 사용자 제공 64×64 스킨 PNG를 내장한 테스트 `.bbmodel` 생성 및 앱 기본 모델(`App.tsx`)·모델 라이브러리(`ModelLibraryWorkspace.tsx`)에 자동 로드/업로드 적용 (`.png` 스킨 파일 드롭/선택 시 자동 `.bbmodel` 변환 포함)
    - 별도 모델 창(`FormPreview3D.tsx` + `FormEditorPanel.tsx`): 턴테이블 전용에서 **관절 클릭 피킹 + 회전/이동 `TransformControls` 기즈모**가 동작하는 독립 3D 편집 뷰포트로 업그레이드
    - 오프라인 셰이더 영상 익스포트(`OfflineVideoExporter.java` + `VirtualCameraCapture.java` + `ExportModal.tsx` + `StudioEditor.tsx` + `OfflineVideoExporterTest.java`): `AFTER_LEVEL` 셰이더 프레임 공급 연결(`captureExportFrame`), FFmpeg stdout 파이프 데드락 방지 로그 드레이너 추가, `mp4`/`webm`/`prores(.mov)` 및 FFmpeg 없이도 동작하는 `png_seq` 시퀀스 출력 지원, 익스포트 시작 시 타임라인 자동 재생 연동
  - **실사용 버그 3종 수정 (Undo 병합 · 부위별 본 선택/회전/이동 · 앱 내 모델 추가/스폰)**:
    - **Undo 연속 드래그 병합** (`projectTabs.ts`, `App.tsx`, `projectTabs.test.ts`): `HistoryEntry.coalesceKey` + 글로벌 `pointerup` 제스처 에포크 도입 → 슬라이더/`NumericInput`/3D·AR 기즈모/키프레임을 `1→10` 연속 드래그 후 Undo 시 `9`가 아닌 **`1`로 한 번에 복귀**
    - **모델 부위별 선택·회전/이동 정상화** (`ClientTargets.java`, `StudioInspector.tsx`, `InGameArOverlay.tsx`, `ModelViewer.tsx`, `FormPreview3D.tsx`): ① `Target.SELECTED` 미선택 시 `localPlayer()` 자동 폴백으로 `/mcsb select` 전에도 본 포즈 즉시 적용, ② 모델 인스펙터 기본 탭을 `Pose`로 변경 + 본 선택 시 자동 포커스 + 오프라인에서도 `PoseEditor` 활성 + `Pos` 탭 변경값을 `root` 본에 동기화, ③ `TransformControls` `dragging-changed` 시작 시 `dragPosition`/`dragQuaternion` 초기화 누락(본 이동 시 원점 스냅) 수정
    - **앱 내 모델 추가·인게임 스폰** (`Protocol.java` `C2S_SPAWN_ACTOR 0x1B`, `StudioCommands.spawnActorAt`, `ClientEvents.java`, `packets.ts`, `BridgeClient.ts`, `App.tsx`): 좌측 `+` 버튼 / 우클릭 `Add a model` / 모델 라이브러리 `새 모델로 추가` 시 액터별 `.bbmodel` 맵(`actorFiles`)에 저장하고 **`SPAWN_ACTOR`로 인게임에 실제 `StudioActorEntity` 스폰 및 자동 선택**
    - **인게임 PoseStack 직접 윤곽선·기즈모 렌더링 (0ms 동기화)** (`Protocol.java` `C2S_SET_GIZMO_STATE 0x1C`, `InGameGizmoRenderer.java`, `BbModelRenderer.java`, `StudioHumanoidRenderer.java`, `InGameArOverlay.tsx`): 연결 중에는 웹 AR 캔버스를 투명 입력/계산 전용(`opacity: 0`)으로 두고, 실제 본 윤곽선과 RGB 회전/이동 기즈모는 마인크래프트의 `PoseStack` 위에 직접 그려 영상 스트림과의 시각적 어긋남 제거(`OfflineVideoExporter` 실행 중 자동 숨김)
  - **멀티 액터 프로토콜 v5 확장 및 배치/삭제 UX 완성**:
    - **프로토콜 v5 다형 `Target`** (`Protocol.java`, `Target.java`, `PacketCodec.java`, `packets.ts`, `docs/protocol.md`): 기존 1바이트 Enum(`SELECTED=0`/`PLAYER=1`)을 `sealed interface Target`(정수 액터 슬롯 ID `>= 2` 및 36자 엔티티 UUID 문자열 직접 지정)으로 확장하고, `C2S_DESPAWN_ACTOR (0x1E)`, `C2S_SET_ACTOR_TRANSFORM (0x1F)`, `S2C_ACTOR_SPAWNED (0x94)`, `S2C_STATUS.actors` 후미 필드 및 `C2S_SPAWN_ACTOR` `clientActorId` / `C2S_SET_GIZMO_STATE` `target` 추가 (Java/TS 골든 벡터 일치)
    - **모드 멀티 액터 런타임·트랜스폼·레이캐스트 스폰·즉시 삭제** (`ClientTargets.java`, `ClientPoseRegistry.java`, `PoseState.java`, `ActorTransform.java`, `ClientPoseSink.java`, `BridgeState.java`, `ClientEvents.java`, `StudioCommands.java`, `StudioActorEntity.java`, `StudioHumanoidRenderer.java`, `BbModelRenderer.java`, `InGameGizmoRenderer.java`):
      - 2명 이상의 `StudioActorEntity`가 각자 UUID/슬롯 ID로 독립 포즈·속성·월드 위치/회전·`PoseStack` 비균일 스케일을 동시 반영 (`StudioActorEntity.isNoGravity() = true`)
      - 플레이어 앞 고정 스폰 대신 **인게임 시선 레이캐스트(최대 32블록) + 바닥 스냅** 구현 및 스폰 직후 `S2C_ACTOR_SPAWNED` 브로드캐스트, 10Hz `S2C_STATUS.actors` 월드 트랜스폼 보고
      - `C2S_DESPAWN_ACTOR` 수신 시 내장 서버에서 `StudioActorEntity.discard()` 즉시 실행 및 레지스트리/슬롯 매핑 정리 (로컬 플레이어 보호)
    - **웹 멀티 액터 동시 재생 · `cameraEvaluator.ts` 멀티 액터 추적 · 배치/삭제 UX** (`usePoseLoop.ts`, `useActorPropertyLoop.ts`, `cameraEvaluator.ts`, `bbsEvaluator.ts`, `BridgeClient.ts`, `App.tsx`, `StudioEditor.tsx`, `StudioLeftSidebar.tsx`, `StudioInspector.tsx`, `InGameArOverlay.tsx`):
      - `useMultiActorPoseLoop` + `useMultiActorSyncLoop`로 타임라인 재생·스크러빙 시 모든 액터의 본 포즈·액션 클립·BBS 속성·월드 트랜스폼을 동시에 60Hz 전송 (`BridgeClient` 버퍼 임계치 16 KiB 확장, 기존 `StudioInspector` `root` 본 미러링 임시 해킹 제거)
      - `cameraEvaluator.ts`가 `Map<ActorId, WorldTransform>`과 `Map<ActorId, BbModel | null>`을 참조해 멀티 액터 환경에서 특정 액터 Look-At / Orbit / First-Person / Tracker 및 비균일 스케일·애니메이션 경로 추적 지원
      - 3D 뷰포트 우클릭 커서를 `sceneToWorld`로 월드 좌표 변환해 정확한 위치에 스폰, 좌측 `+` 버튼은 인게임 시선 레이캐스트 스폰, 웹 목록 삭제 시 `C2S_DESPAWN_ACTOR`로 인게임 엔티티 즉시 제거, 인스펙터에서 라이브 인게임 액터 목록 바인딩·시선 스폰·엔티티 제거 지원
  - 검증: `npm --prefix web test` 130개 통과, `tsc --noEmit`, `vite build`, `mod` Gradle JUnit 70개 테스트 및 `mcstudio_bridge-0.1.0.jar` 빌드 통과

- **전체 코드 리뷰 + 버그 수정 (2026-12-13, 브랜치 `claude/trusting-mayer-pz86ez` = `feature/phase1-bridge-core` + 수정)**. 프로토콜 v4 유지, 패킷 바이트 변경 없음
  - [P0] 잘못된 `.bbmodel` 업로드(짧은 `uv`/`origin` 배열, `null` 원소, 객체 텍스처 인덱스)가 `BbModelParser`에서 `IndexOutOfBounds`/`UnsupportedOperation`/NPE로 새어 나가 Netty가 연결을 끊음 → 웹이 재연결할 때마다 같은 모델을 다시 올려 **무한 재연결 루프**. 파서가 모든 `RuntimeException`을 `BbModelException`으로 바꾸고, `ClientPoseSink.uploadModel`도 `MODEL_STATUS(ok=false)`로 보고, `BridgeFrameHandler`는 처리 예외를 `ERROR(2)`로 답하고 연결 유지
  - [P0] 타임라인/카메라 키가 메모리에만 있는데 새로고침·탭 닫기 경고가 없었음 → 마지막 저장/불러오기 이후 키가 바뀌었으면 `beforeunload` 확인 + 헤더에 "● 저장 안 됨" 표시
  - [P1] 웹을 새로고침하면 seq가 1부터 다시 시작하는데 모드의 `lastAppliedSeq`가 이전 세션 값이라 **applyHz 0 / seq 차이 폭증**이 수 분~수 시간 지속 → HELLO 시 `BridgeState.resetAppliedSeq()` + `ClientPoseRegistry.clearSeqs()`(포즈는 유지, seq만 0)
  - [P1] `usePoseLoop`이 전송 실패(연결 끊김/소켓 적체) 시 매 rAF(120~144Hz)마다 생성기·`setPose`를 돌려 앱 전체가 화면 주사율로 리렌더 → 실패해도 60Hz 슬롯 소비. `droppedFrames`도 프레임마다가 아니라 1초마다 게시
  - [P1] `BridgeClient`: 이전 소켓의 늦은 `close`가 새 연결의 핑 타이머를 지워 RTT가 멈추던 경합 → 모든 핸들러가 현재 소켓이 아니면 무시
  - [P1] 재생 중 타임라인이 60Hz(+STATUS 10Hz)로 모든 키 버튼을 다시 그림 → 눈금자·트랙 행을 `memo`(`TrackRows`) + 안정 핸들러, 플레이헤드만 갱신
  - [P2] Space/←/→가 사인파 테스트를 끄지 않아 재생 상태인데 플레이헤드가 멈추던 문제, 길이/FPS/프레임 입력을 지우면 `Number('')=0`으로 길이 1·FPS 1이 되던 문제(`NumberField`: 입력 중 초안 유지, 빈 값 무시), 프로토콜 불일치 오류가 재연결마다 지워지던 문제(WELCOME에서만 지움), 연결이 끊겨도 PIP에 마지막 프레임이 남던 문제
  - 검증: mod 테스트 63개(+4), web 테스트 72개(+3, 새 `BridgeClient.test.ts`는 수정 전 코드에서 3개 모두 실패 확인), `tsc`/`vite build`/`gradlew build` 통과. Playwright(headless Chromium + standalone 브릿지 + `vite preview`) 16항목: 업로드·자동 키·저장 안 됨 표시·beforeunload·길이/FPS 입력·Space로 사인파 해제 후 재생·키 버튼 DOM 유지·재생 60Hz·콘솔 오류 없음. 짧은 `uv` 모델 업로드 → "모드가 거부함 … IndexOutOfBoundsException" 표시, 연결 유지(소켓 1개)
  - [P2→완료] `UPLOAD_MODEL` 파싱을 Netty I/O 스레드 밖으로 이동: `BridgeServer`의 단일 데몬 스레드 `mcsb-model-parser`에서 파싱하고 그 스레드에서 `MODEL_STATUS` 전송(Netty가 이벤트 루프로 넘김). 대기 중인 업로드가 있으면 `SET_MODEL`도 같은 대기열 뒤에서 적용(업로드 → 모델 전환 순서 보장, 대기 작업 카운터는 작업 실행 후 감소하므로 뒤 패킷이 앞지르지 못함). 대기·파싱 동시 최대 4개, 초과 시 `MODEL_STATUS(ok=false)`. 서버 정지 시 `shutdownNow`. 테스트 +2(파싱 중 PING·SET_BONES 즉시 응답 + SET_MODEL은 업로드 후 적용 + 파서 스레드 이름 확인, 초과 업로드 거절) → mod 테스트 65개. 첫 테스트는 예전 동기 처리로 되돌리면 PING 타임아웃으로 실패함을 확인. standalone E2E 16항목 + 잘못된 `uv` 업로드 거절·연결 유지 재확인
  - 환경: 이 세션용 개인 클라우드 환경 `devcloud` 생성(maven.neoforged.net, maven.parchmentmc.org, Mojang 호스트 허용) → DevCloud에서 `./gradlew build` 가능
  - [P0 수정] 64 KiB보다 큰 텍스처 PNG가 게임을 크래시시키던 문제: `NativeImage.read(byte[])`는 PNG를 LWJGL 스레드 스택(기본 64 KiB)에 복사해 `OutOfMemoryError: Out of stack space`를 던지는데, 기존 코드는 렌더 스레드에서 `IOException`만 잡았음. `read(InputStream)`(memAlloc)으로 교체. 실제 MC 1.21.1 `NativeImage`로 262 KB PNG가 byte[] 경로에서 OOM, 스트림 경로에서 워커 스레드 디코드 성공을 확인(스크래치 실행)
  - [P2→완료] PNG 디코드와 텍스처 등록을 렌더 스레드 밖으로 이동(`BbModelLibrary`): 파일 읽기·파싱·`BbMesh.bake`·PNG 디코드는 `Util.backgroundExecutor()`, GPU 업로드(`new DynamicTexture` + 등록)는 GL 컨텍스트가 하나라 렌더 스레드에 남기되 `RenderFrameEvent.Post`에서 프레임당 2 ms 예산(최소 1장)으로 분산. 텍스처 위치를 버전(세대)별로 나눠 새 버전이 다 올라갈 때까지 이전 버전 유지 후 한 번에 교체·해제. 새 업로드/파일 수정이 진행 중인 로드를 대체하면 디코드된 이미지·올린 텍스처를 해제(`cancel()`은 쓰지 않음: 실행 중 작업 결과가 새기 때문). 첫 로드 중에는 휴머노이드로 깜빡이지 않고 그리지 않음(`isLoading`), 없는/깨진 모델은 기존처럼 휴머노이드 폴백. MC 비의존 `StagedUploads` + 테스트 5개 → mod 테스트 70개
  - 큰 텍스처도 행 단위로 분할 업로드: `BbModelLibrary.BandedTexture`(`AbstractTexture`)가 저장 공간만 먼저 잡고(`TextureUtil.prepareImage`) 최대 256K 픽셀(1 MiB) 띠씩 `NativeImage.upload(…, yOffset, unpackSkipRows, …)`(`glTexSubImage2D`)로 채움. `StagedUploads`를 텍스처 단위에서 단계(Job.step) 단위로 일반화, 띠 계산은 MC 비의존 `RowBands`. 다 올라간 뒤에만 `TextureManager`에 등록하고 CPU 쪽 픽셀 사본은 해제(이전 `DynamicTexture`는 계속 보유 → 텍스처 메모리 절반). 중간 취소 시 GL 텍스처 해제. 테스트 70 → 73개. Xvfb + Mesa llvmpipe에서 실제 MC 클래스로 띠 업로드 후 `glGetTexImage` 비교: 1000×777(64행 띠), 333×257(1행 띠), 64×64, 4096×4096 모두 픽셀 불일치 0. 4096×4096은 한 번에 올리면 11–13 ms, 띠로 나누면 단계당 최대 0.3–0.5 ms(총합은 같음)
  - 텍스처 저장 공간 할당까지 렌더 스레드 밖으로: 측정해 보니 llvmpipe에서 4096² `glTexImage2D(null)` 할당만 31 ms(이전 측정은 할당을 시간 밖에 둬서 놓침). GL 호출은 컨텍스트가 있는 스레드에서만 가능하므로 `GlTextureWorker`(LWJGL만 사용)가 게임 창과 객체를 공유하는 숨은 GLFW 창을 만들고(메인 창의 API·버전·프로파일 속성 복사), 전용 데몬 스레드 `mcsb-texture-upload`가 텍스처 생성·파라미터·`glTexImage2D`(할당+복사 한 번에)·펜스·`glFlush`. 렌더 스레드는 `glClientWaitSync(0)`로 폴링 후 `ExternalTexture`로 등록(GlStateManager 캐시와 섞이지 않게 작업 스레드는 raw GL, 메인 쪽 삭제는 `TextureUtil.releaseTextureId`). 취소는 대기 중이면 작업 스레드가, 업로드 후면 렌더 스레드가 해제. PNG 디코드는 `NativeImage` 대신 `DecodedImage`(stb_image 직접, PNG 시그니처 확인, 포인터 제공). 공유 컨텍스트 실패·스레드 실패 시 행 단위 렌더 스레드 업로드로 자동 폴백, `-Dmcsb.sharedGlUpload=false`로 강제 폴백. `GameShuttingDownEvent`에서 스레드 정지(창 파괴 전). Xvfb+llvmpipe에서 실제 클래스로 검증: 16²~4096² 6장 6프레임 안에 완료, 메인 스레드 제출 0.12 ms·프레임당 폴링 최대 0.10 ms, 픽셀 불일치 0·NEAREST 필터, 업로드 후 취소/대기 중 취소/정지 후 제출/폴백 띠 경로 확인. 남는 렌더 스레드 비용: 숨은 창 생성 1회 약 16 ms(GLFW는 창을 메인 스레드에서만 만듦)
  - 숨은 창 생성을 타이틀 화면으로 앞당김: `RenderFrameEvent.Post`에서 `TitleScreen`이 보이고 로딩 오버레이가 끝난 첫 프레임에 `GlTextureWorker` 시작. 타이틀 화면을 거치지 않는 경우(퀵 플레이로 바로 월드 진입, 메뉴를 바꾸는 모드)는 기존처럼 첫 모델 로드 때 시작. `-Dmcsb.sharedGlUpload=false`면 만들지 않음
  - 숨은 창이 작업 표시줄·Alt+Tab에 안 뜨게 보강(`GlTextureWorker.keepOffTaskbar`): 원래 `GLFW_VISIBLE=false`로 한 번도 표시되지 않음(작업 표시줄은 표시된 창만 나열). 추가로 생성 직후 보이는 상태면 다시 숨기고, Windows에서는 `WS_EX_TOOLWINDOW` 추가·`WS_EX_APPWINDOW` 제거(LWJGL `User32`, 실패 시 무시) → 표시되더라도 작업 표시줄·Alt+Tab에 나오지 않음. Xvfb에서 `xwininfo`로 숨은 창 `IsUnMapped`, 메인 창 `IsViewable` 확인. Windows 쪽은 이 환경에서 실행 불가(컴파일만 확인)
  - Alt+Tab·작업 보기 숨김 확인: Linux는 Xvfb + openbox(EWMH 창 관리자)에서 Alt+Tab 전환기·작업 표시줄이 읽는 `_NET_CLIENT_LIST`에 메인 창만 있고 숨은 창은 없음을 확인. 대조 실험으로 숨은 창을 강제로 표시하면 목록에 나타나고 `keepOffTaskbar()` 후 다시 사라짐(검사가 실제로 잡아낸다는 증거). 단 Linux에서는 '표시되지 않음'만이 보호 수단(EWMH skip-taskbar 힌트는 LWJGL 3.3.3에 `XChangeProperty`가 없어 미적용). Windows는 사용자 PC(DESKTOP-GV5IK2M) 폴더가 클라우드 세션에 제공되지 않아 직접 실행 불가 → `mod/tools/check-upload-window.ps1` 추가: java/javaw의 최상위 창을 열거해 작업 표시줄·Alt+Tab·작업 보기 규칙(보임 && 클로킹 아님 && (WS_EX_APPWINDOW || (소유자 없음 && !WS_EX_TOOLWINDOW)), Alt+Tab은 WS_EX_NOACTIVATE 제외)을 적용하고, 메인 창이 목록에 있어야 하는 대조 검사 포함(종료 코드 0 PASS/1 FAIL/2 확인 불가). pwsh 7.4로 구문·C# 컴파일 확인, 판정 로직은 가짜 창 5가지로 PASS/FAIL/대조 실패 확인
- **2026-12-13 PC 작업 병합 + F7 리플레이 녹화 팔다리 각도** (브랜치 `claude/trusting-mayer-pz86ez`)
  - PC에서 푸시한 `feature/phase1-bridge-core`(`bb15ec1`: UI 개편, Tauri 데스크톱·런처, `.bobj`, F7 리플레이, 액터 소환/멀티 액터, 프로토콜 v5)를 이 브랜치에 병합. 충돌: `BridgeServer`는 양쪽(모델 업로드 전용 스레드 + 스트림 프로필 병합) 유지, `PoseState.withSeq`에 props/transform 인자 보완. 웹 충돌 파일(`App.tsx`, `Timeline.tsx`, `ProjectBar.tsx`, `CameraPip.tsx`, `styles.css`)은 푸시된 버전 그대로 사용, `BridgeClient.ts`는 푸시된 구조에 이전 수정(적체 드롭 집계 1초 단위, WELCOME 전까지 lastError 유지, 교체된 소켓 이벤트 무시)만 다시 적용
  - **F7 팔다리 각도 녹화(사용자 보고 버그 수정)**: 이전에는 위치·회전만 기록돼 모델의 팔다리가 가만히 있었음
    - 모드: `ReplayLimbSampler`가 렌더링하지 않는 전용 `PlayerModel`에 바닐라 애니메이션(`prepareMobModel` + `setupAnim`, 입력값은 `LivingEntityRenderer`/`PlayerRenderer`와 동일, 팔 포즈는 Mixin 인보커 `PlayerRendererInvoker`로 바닐라 `getArmPose` 호출)을 매 틱 돌려 `head, body, right_arm, left_arm, right_leg, left_leg`의 레스트 대비 회전·위치를 읽음(1인칭에서도 동작, 자체 수학 없음). `REPLAY_FRAME` 18번째 필드 `bones`로 전송(뒤에 추가라 하위 호환, 버전 유지)
    - 웹: `studio/replay.ts`의 `applyReplayFrameToActor`가 위치·회전 BBS 키와 함께 6개 부위 본 키를 넣음. `player` 액터는 그대로, `.bbmodel`/`.bobj` 액터는 `convertHumanoidBoneSpace`로 Blockbench 공간 변환 후 모델에 있는 본만
    - **Fix**: 설정 > F7 리플레이에 부위별 Fix 토글(머리·몸통·양팔·양다리, localStorage 저장). Fix 부위는 키를 만들지 않아 기존 포즈/키 유지(위치·회전은 항상 기록)
    - **녹화 중 선택 모델 숨김**: 첫 틱에 활성 액터를 녹화 대상으로 고정하고, 종료(또는 연결 끊김)까지 `useMultiActorSyncLoop`가 그 액터의 `visible`을 false로 보냄. 녹화 도중 활성 액터를 바꿔도 처음 액터에 계속 기록
    - 틱→프레임 변환 수정: 20Hz 틱을 타임라인 fps로 환산(`replayTickToFrame`). 이전에는 틱 번호를 그대로 프레임으로 써서 30fps 타임라인에서 1.5배 빠르게 재생됨
    - `docs/protocol.md`에 `SET_REPLAY_CONFIG`(0x20)·`REPLAY_FRAME`(0x95)·`CAMERA_RELEASED`(0x96) 문서화
    - 검증: mod JUnit 전체 통과(새 `replayFrameCarriesLimbPoseAsTrailingField`, Java↔TS 공용 골든 바이트), web Vitest 144개 통과(새 `replay.test.ts` 6개, `packets.test.ts` 1개), `tsc -b` 통과. 게임 안 동작은 GUI가 없어 미검증

## 2. 아직 해결되지 않은 이슈 및 버그
- **F7 리플레이 팔다리 녹화 한계 (게임 안 미검증)**
  - 실제 게임에서 팔다리 키가 들어가고 재생 시 모델이 같은 동작을 하는지, 녹화 중 선택 모델이 숨겨지는지, Mixin 인보커(`PlayerRendererInvoker`)가 적용되는지 확인 필요(실패하면 로그 경고 후 손에 든 아이템 기본 포즈로 대체)
  - `.bbmodel`/`.bobj` 액터는 본 이름이 `head, body, right_arm, left_arm, right_leg, left_leg`인 휴머노이드만 팔다리가 따라옴(다른 이름은 건너뜀, 이름 매핑 UI 없음). 피벗이 바닐라와 다르면 위치 오프셋(웅크리기)이 어긋날 수 있음
  - 녹화 대상 표시는 첫 틱부터라 카운트다운 동안에는 모델이 보임(모드가 카운트다운 시작을 알리지 않음)
  - 20틱 기록을 30fps 등에 반올림해 넣으므로 키 간격이 1~2프레임으로 고르지 않음(보간으로 메워짐)
  - 망토·엘리트라 날개짓, 아이템 사용 중 손 흔들림 같은 렌더 레이어 동작은 기록되지 않음(본 6개만)
- **병합으로 사라진 이전 웹 수정**: 푸시된 `App.tsx`/`Timeline.tsx`/`ProjectBar.tsx`를 그대로 써서, 이 브랜치의 이전 웹 수정 중 "저장 안 됨" 표시·새로고침 경고, 타임라인 숫자 입력(지우는 중 길이 1로 바뀌는 문제), 재생 중 키 버튼 메모이즈, Space/←/→가 사인파 테스트를 끄는 처리는 빠짐. 새 UI(자동저장·Undo)에서 여전히 필요한지 확인 후 다시 적용
- 리뷰에서 찾았지만 고치지 않은 항목(P2)
  - `ClientModelRegistry`는 서로 다른 id 32개를 올리면 게임 재시작 전까지 새 업로드를 거부(축출 없음, 의도된 메모리 상한). 웹에는 거부 메시지가 표시됨
  - 대상(SELECTED/PLAYER)을 바꿔도 불러온 bbmodel이 새 대상에 자동 적용되지 않음("선택한 대상에 적용" 버튼 필요)
  - 본 이름 `__proto__`/`constructor`가 `BONE_NAME` 정규식을 통과함. 웹의 `PoseMap`(일반 객체)에서 오동작 가능(실제 모델에서는 드묾)
- **게임 안 렌더링은 미검증**: 이 DevCloud 환경에는 GUI가 없어 `runClient`를 실행할 수 없음. 아래 항목은 컴파일만 확인한 상태
  - `RenderPlayerEvent`/`RenderLivingEvent` 취소 후 재렌더링, 스킨/슬림 모델 전환, 레이어(갑옷/아이템) 추종
  - **bbmodel 렌더링의 면 UV 방향(특히 down/up 면)과 회전 부호**는 Blockbench 규칙을 추정해 구현했으므로 실제 모델로 확인 필요. 웹 뷰어와 모드가 같은 표를 쓰므로, **실제 Blockbench와 웹 뷰어를 비교해 어긋나면 `BbMesh.java`와 `mesh.ts`를 함께 고칠 것**
  - 업로드 경로(`UPLOAD_MODEL` → 레지스트리 → `DynamicTexture`)의 게임 내 동작도 미검증(레지스트리·파서·프로토콜은 JUnit과 standalone E2E로 확인)
  - `box_uv` 보완 계산(`uv` 없는 면)은 Blockbench 박스 전개를 기억에 의존해 구현함. 실제 `box_uv` 파일로 확인 필요
- **Phase 4 게임 안 FBO/PIP 실환경 미검증**: Phase 1.5~3B+ 인게임 렌더링은 사용자 PC에서 검증 완료되었으나, Phase 4 가상 카메라 FBO 렌더·PBO readback·F9 스냅샷·PIP 스트리밍(바닐라 / Sodium / Iris / Fabulous)은 아직 실게임 미검증 상태
- **웹 브라우저 새로고침(F5) 시 모델 미복원**: `client.onOpen` 자동 재업로드는 탭이 열린 상태의 WebSocket 재연결(MC 재시작) 기준이며, 브라우저 새로고침 시 메모리 상태가 초기화되어 모델이 자동 재업로드되지 않음 (`.mcstudio` 파일 저장/불러오기로 우회 가능, 향후 IndexedDB 자동 복원 후보)
- **Phase 2 세부 미확인 항목**
  - `box_uv` 보완 계산(`uv` 없는 면)은 실제 `box_uv` 파일로 추가 확인 필요
  - 웹 뷰어는 Lambert 조명이라 게임 안 명암(라이트맵, 면별 음영)과 다름. 텍스처 알파는 0.5 컷아웃
- **Phase 3(A) 한계**
  - 회전 보간은 오일러 각도 성분별 보간(웹 슬라이더/프로토콜과 같은 표현). 180° 이상 도는 큰 회전은 쿼터니언 slerp와 경로가 다름
  - 기즈모는 `.bbmodel`을 불러왔을 때만 동작(`player` 휴머노이드 모델은 웹 뷰포트에 메쉬가 없어 슬라이더/칩으로만 조작)
  - 실행 취소(Undo/Redo), 다중 키 선택, 타임라인 줌/스크롤은 미구현 (프로젝트 저장/불러오기는 Phase 4 `.mcstudio`로 해결됨)
  - 자동 키가 기본 ON이라 모델 없이 슬라이더만 움직여도 키가 생김(체크 해제로 끌 수 있음)
- **Phase 3(B) 한계**
  - 각도 한계/힌지 제약은 없음(폴 타겟이 굽힘 방향만 정함). 폴 타겟이 루트→타겟 축 위에 놓이면 방향을 알 수 없어 일반 FABRIK로 동작
  - 4본 이상 체인의 폴 반응은 아치 모양으로 수렴하도록 튜닝했을 뿐, 지그재그 해를 금지하지는 않음
  - 폴 위치는 월드 고정이라 모델이 이동/회전하면 사용자가 직접 옮겨야 함(타임라인에 저장되지 않음)
  - 피벗이 겹치는(길이 0) 본은 방향을 정할 수 없어 회전하지 않고 건너뜀
  - 타겟 위치(월드)는 타임라인에 저장되지 않음: 키로 남는 것은 계산된 본 회전뿐
  - 체인은 `.bbmodel` 본 계층 기준. 휴머노이드 프리셋(어깨→팔꿈치→손목 자동 지정)은 없음
- jarJar로 내장한 netty-codec-http/msgpack이 배포 jar(일반 NeoForge 설치본)에서 로드되는지 미확인
- 게임을 재시작하면 레지스트리와 선택 대상이 초기화됨(설계상 의도). 재시작 후 `/mcsb select`가 필요하고, 웹이 다시 연결되면 포즈를 재전송함
- 대체 렌더링에서 망토/엘리트라 레이어는 빠짐. bbmodel 모델은 이름표를 그리지 않음
- 다른 생물에 `player` 모델을 적용하면 휴머노이드(스킨)로 그려짐. 바닐라 모델 그대로 본을 움직이는 기능은 없음(Mixin 필요)

## 3. 바로 진행해야 할 다음 개발 일정 (Next Actions)
1. **F7 팔다리 녹화 게임 안 확인 (최우선)**: PC에서 `git pull`(브랜치 `feature/phase1-bridge-core`, `claude/trusting-mayer-pz86ez`와 같은 커밋으로 fast-forward 푸시함) → `cd mod && ./gradlew runClient`, `cd web && npm run dev`(또는 데스크톱 앱). 모델 모드에서 액터 선택 → F7 → 걷기·뛰기·웅크리기·공격·활 당기기·방패 들기 → F7 종료. 확인할 것: 녹화 중 선택 모델이 안 보임, 종료 후 다시 보임, 재생 시 팔다리가 내 동작과 같음, 설정에서 Fix한 부위는 키가 없음, 10초 녹화가 타임라인에서도 10초. `player` 액터와 휴머노이드 `.bbmodel` 액터 둘 다
2. **실환경 종합 검증 (셰이더 + 테스트 스킨 `.bbmodel` + 인게임 AR 관절 조작 + 영상 익스포트)**: 최신 jar 적용 후 PIP 미러 → F9 두 번 → WORLD 모드 경로 추종, 청크 깜빡임·FPS. Sodium / Iris(셰이더 on·off) / Fabulous 반복. 공유 GL 텍스처 업로드 로그 `Texture uploads run on a shared GL context`와 `mod\tools\check-upload-window.ps1` PASS도 함께
3. 병합으로 빠진 이전 웹 수정(2절) 중 새 UI에 여전히 필요한 것 다시 적용
4. **Tauri 데스크톱 실환경 확인**: `npm --prefix desktop run dev`로 데스크톱 창·PIP 오버레이·글로벌 단축키·파일 감시·모드 `.jar` 도우미 동작
5. `./gradlew build` jar를 일반 NeoForge 1.21.1 클라이언트에 넣어 jarJar·Mixin 로드 확인 → `claude/trusting-mayer-pz86ez` → `feature/phase1-bridge-core` → `main` PR
6. 후보: F7 카운트다운 시작을 웹에 알려 그때부터 모델 숨김, 본 이름 매핑(`.bbmodel` 비휴머노이드), Phase 3 (C) F8 모션 녹화, 다중 키 선택, IK 각도 제약/휴머노이드 프리셋

## 4. 절대 잊지 말아야 할 아키텍처 규칙 & 제약 조건
- 모든 세션 종료 전 반드시 `PROJECT_STATUS.md`를 최신화하고 Git Push를 수행할 것
- 기존에 정의된 프로젝트 디렉토리 구조와 네이밍 컨벤션을 철저히 유지할 것
- 기능 추가 시 충돌 여부를 먼저 확인할 것
- Java(`/mod`)에는 무거운 수학(IK, 베지어 보간)·UI 구현 금지. Netty WS 서버, PoseStack 렌더링, 오프스크린 FBO 캡처만 담당 (상세: `CLAUDE.md`)
  - 현재 Java의 `PoseState` 보간은 업데이트 사이의 선형 blend(최대 50ms)뿐이며, 키프레임/베지어 보간은 웹에서 해야 함
- 고빈도 포즈 동기화는 JSON 금지, MessagePack 바이너리 사용 / Phase 1-2 커스텀 모델은 `.bbmodel`만 지원 (`player` 스킨 모델은 사용자 요청으로 추가)
- **싱글플레이(클라이언트) 전용.** 서버↔클라이언트 포즈 패킷, 서버 틱 로직, NBT 포즈 저장을 추가하지 말 것. 포즈의 원본은 `ClientPoseRegistry`(UUID 키)와 웹 타임라인
- 공통(both-side) 코드는 엔티티 타입 등록만. 나머지 게임 코드는 `Dist.CLIENT` 전용 클래스에 둘 것
- `net`/`protocol`/`pose`/`state` 패키지, `ClientPoseRegistry`, `ClientModelRegistry`, `client/bbmodel`의 `BbModel`/`BbModelParser`/`BbMesh`/`BbPose`/`StagedUploads`/`RowBands`는 MC에 의존하지 않게 유지 (JUnit과 standalone 브릿지에서 사용). GL/`DynamicTexture`/`PoseStack`은 `BbModelLibrary`와 `BbModelRenderer`에만(예외: `GlTextureWorker`는 LWJGL GL/GLFW만 쓰고 MC 클래스·`GlStateManager`는 쓰지 않음 — 공유 컨텍스트 스레드에서 `GlStateManager` 캐시를 건드리면 안 됨)
- Netty 스레드는 레지스트리(동시성 맵, 불변 `PoseState`)에만 쓰고 MC 객체는 건드리지 말 것
- 추가 Netty 모듈은 MC 번들 버전(4.1.97.Final)과 맞추고 jarJar는 `strictly` + `prefer`로 고정
- `.bbmodel` 좌표·행렬·UV 규칙은 `docs/bbmodel.md`가 정본. Java와 TS 구현은 항상 같이 바꾸고 `docs/fixtures/arm_rig.bbmodel` 골든 테스트로 일치를 확인할 것
- 패킷 필드는 뒤에 추가하는 것만 하위 호환. 의미/순서를 바꾸면 `Protocol.VERSION`을 올리고 `docs/protocol.md`와 Java/TS 골든 벡터를 함께 갱신
- WebSocket 서버는 127.0.0.1에만 bind
