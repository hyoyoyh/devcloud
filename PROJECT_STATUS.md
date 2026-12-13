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

- **Phase 4: 가상 카메라 FBO 스트리밍 + F9 구도 스냅샷 + `.mcstudio` 프로젝트** (같은 브랜치, **프로토콜 v4**)
  - 설계 문서 `docs/phase4-camera.md`를 먼저 작성(Hook 위치, 바꾸는 상태와 복구, 스레드 분리, 셰이더 호환 폴백)
  - 프로토콜 v4: C2S `CAMERA_STREAM`(0x15), `SET_VIRTUAL_CAMERA`(0x16, 좌표 f64), S2C `VIDEO_FRAME`(0x92, JPEG), `CAMERA_SNAPSHOT`(0x93), STATUS 끝에 `anchor`(선택 엔티티 위치·bodyYaw). Java/TS 골든 벡터 공유, `docs/protocol.md` 갱신
  - 모드 캡처(`client/camera`): **WORLD** = `RenderFrameEvent.Pre`에서 가상 카메라로 `renderLevel` 재호출 → 640×360 `TextureTarget`. Mixin 3개: `Minecraft.mainRenderTarget` 교체(@Mutable Accessor), `Camera.setup` TAIL에서 포즈 덮어쓰기(+detached), `LevelRenderer.setupRender`는 캡처 중 오클루전 그래프를 건드리지 않고 프러스텀만 적용 + 외곽선 끔(둘 다 `require=0`). 창 크기·hitResult·투영/모델뷰·카메라·손/외곽선 복구, 메인 패스는 `prevCamRotX=NaN`으로 가시 섹션 재계산. **MIRROR** = `AFTER_LEVEL`에서 메인 화면 16:9 crop `glBlitFramebuffer`. Iris 셰이더(리플렉션)/Fabulous/렌더 예외 시 자동 미러(mode 2/3/4), Sodium·Embeddium이면 setupRender 개입 안 함
  - 스레드: 렌더 스레드는 PBO 2개 링 + `glFenceSync` 폴링(타임아웃 0)만, 인코더 스레드 `mcsb-cam-encoder`(ImageIO JPEG 75%, latest-wins, 직접 버퍼 3개 고정), Netty는 구독 채널에만 전송·워터마크(256K/1M) 초과 시 건너뜀. `StreamPacer` 24fps. 구독자 0이면 3초 뒤 FBO/PBO 해제
  - F9 키 매핑(`CameraSnapshotKey`, 변경 가능): 메인 카메라 위치·yaw·pitch·roll + 직전 메인 패스 FOV를 `CAMERA_SNAPSHOT`으로 브로드캐스트, 액션바 피드백
  - 웹: `timeline/camera.ts`(키 편집, Catmull-Rom→3차 베지어 경로(끝은 직선 연장), 키 타이밍 곡선, yaw 짧은 쪽 보간, 월드→액터 기준 좌표 변환), 타임라인 🎥 카메라 행(선택/드래그/삭제/선형·베지어), 카메라 패널(가상 카메라 사용·부드러운 경로), F9 수신 시 플레이헤드에 키, 재생/스크러빙 중 60Hz `SET_VIRTUAL_CAMERA`. 뷰포트에 경로·키 마커·프러스텀 카메라. 우상단 PIP(createImageBitmap, latest-wins, fps/KiB·모드 표시, 닫으면 구독 해제)
  - `.mcstudio` = ZIP(`project.json` + `models/<id>.bbmodel` 원본). 의존성 없는 ZIP 구현(CRC32, deflate-raw, 선언 크기 초과 압축 해제 중단), 전 필드 검증과 구체적 오류. 헤더에 이름/저장/불러오기, 뷰포트에 드롭해도 열림. 불러오면 모델 재업로드·리셋·포즈 재전송
  - standalone 브릿지: 같은 인코더/스트리머로 합성 프레임 24fps(배경색 = 카메라 yaw), stdin `snap [x y z yaw pitch roll fov]`으로 F9 흉내
  - 검증: mod 테스트 59개(+15: 골든/왕복/검증, JPEG 행 뒤집기·색, latest-wins·버퍼 고정, 페이서, 구독 필터·anchor), web 테스트 69개(+21: 카메라 샘플링/경로/좌표, ZIP/프로젝트), `tsc`/`vite build`/`gradlew build` 통과, Mixin 대상 멤버를 MC 1.21.1 jar와 javap로 대조. Playwright E2E 23항목: PIP 24fps·미러 모드, F9 → 프레임 0/60 키, 가상 카메라 ON → WORLD 모드·yaw에 따라 프레임 색 변화, 프레임 30에서 yaw 135° 보간, 오버레이 위치, 베지어 타이밍, 저장 → 새로고침 → 불러오기(키·타이밍·모델·카메라 상태 복원)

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

## 2. 아직 해결되지 않은 이슈 및 버그
- **2026-12-13 리뷰 요청 범위 중 저장소에 없는 기능**: `/desktop`(Tauri/Rust, 런처·모드/쉐이더/리소스팩 관리, Always on Top, 우클릭 메뉴), `.bobj` 모델, F7 리플레이 녹화/카운트다운, `C2S_SPAWN_ACTOR`(우클릭 레이캐스트 소환), `S2C_CAMERA_RELEASED`, 프로토콜 v5, Inspector/MultiActorSyncLoop(멀티 액터), Undo/Redo, 자동저장. 원격 저장소에는 `main`과 `feature/phase1-bridge-core`(Phase 4, v4)만 있음. 다른 PC에 푸시되지 않은 작업이 있다면 푸시 후 다시 리뷰 필요. `cargo test`는 Rust 크레이트가 없어 실행 불가
- **F7 리플레이 녹화 버그 (사용자 보고, 2026-12-13, 코드가 PC에만 있어 미수정)**: 녹화 시 선택한 모델이 플레이어의 위치만 따라오고 팔다리는 가만히 있음. 기대 동작: 녹화 중에는 선택한 모델을 숨기고, 그 모델이 플레이어의 모든 키프레임(위치, 몸통/머리 각도, 팔다리 각도)을 가져가야 함. Fix로 지정한 부위만 팔다리 각도를 녹화하지 않음. 사용자가 PC 코드를 푸시하면 수정 예정
- 리뷰에서 찾았지만 고치지 않은 항목(P2)
  - `ClientModelRegistry`는 서로 다른 id 32개를 올리면 게임 재시작 전까지 새 업로드를 거부(축출 없음, 의도된 메모리 상한). 웹에는 거부 메시지가 표시됨
  - 대상(SELECTED/PLAYER)을 바꿔도 불러온 bbmodel이 새 대상에 자동 적용되지 않음("선택한 대상에 적용" 버튼 필요)
  - 본 이름 `__proto__`/`constructor`가 `BONE_NAME` 정규식을 통과함. 웹의 `PoseMap`(일반 객체)에서 오동작 가능(실제 모델에서는 드묾)
- **게임 안 렌더링은 미검증**: 이 DevCloud 환경에는 GUI가 없어 `runClient`를 실행할 수 없음. 아래 항목은 컴파일만 확인한 상태
  - `RenderPlayerEvent`/`RenderLivingEvent` 취소 후 재렌더링, 스킨/슬림 모델 전환, 레이어(갑옷/아이템) 추종
  - **bbmodel 렌더링의 면 UV 방향(특히 down/up 면)과 회전 부호**는 Blockbench 규칙을 추정해 구현했으므로 실제 모델로 확인 필요. 웹 뷰어와 모드가 같은 표를 쓰므로, **실제 Blockbench와 웹 뷰어를 비교해 어긋나면 `BbMesh.java`와 `mesh.ts`를 함께 고칠 것**
  - 업로드 경로(`UPLOAD_MODEL` → 레지스트리 → `DynamicTexture`)의 게임 내 동작도 미검증(레지스트리·파서·프로토콜은 JUnit과 standalone E2E로 확인)
  - `box_uv` 보완 계산(`uv` 없는 면)은 Blockbench 박스 전개를 기억에 의존해 구현함. 실제 `box_uv` 파일로 확인 필요
  - 웹 뷰어는 Lambert 조명이라 게임 안 명암(라이트맵, 면별 음영)과 다름. 텍스처 알파는 0.5 컷아웃
- **Phase 3(A) 한계**
  - 인게임에서 타임라인 재생/기즈모 조작이 실제로 보이는지는 위와 같이 게임 안 미검증(웹→standalone 브릿지까지만 확인)
  - 회전 보간은 오일러 각도 성분별 보간(웹 슬라이더/프로토콜과 같은 표현). 180° 이상 도는 큰 회전은 쿼터니언 slerp와 경로가 다름
  - 기즈모는 `.bbmodel`을 불러왔을 때만 동작(`player` 휴머노이드 모델은 웹 뷰포트에 메쉬가 없어 슬라이더/칩으로만 조작)
  - 타임라인은 메모리에만 있음(새로고침 시 사라짐). 저장/불러오기, 실행 취소, 다중 키 선택, 줌/스크롤은 미구현
  - 자동 키가 기본 ON이라 모델 없이 슬라이더만 움직여도 키가 생김(체크 해제로 끌 수 있음)
- **Phase 3(B) 한계**
  - 각도 한계/힌지 제약은 없음(폴 타겟이 굽힘 방향만 정함). 폴 타겟이 루트→타겟 축 위에 놓이면 방향을 알 수 없어 일반 FABRIK로 동작
  - 4본 이상 체인의 폴 반응은 아치 모양으로 수렴하도록 튜닝했을 뿐, 지그재그 해를 금지하지는 않음
  - 폴 위치는 월드 고정이라 모델이 이동/회전하면 사용자가 직접 옮겨야 함(타임라인에 저장되지 않음)
  - 피벗이 겹치는(길이 0) 본은 방향을 정할 수 없어 회전하지 않고 건너뜀
  - 타겟 위치(월드)는 타임라인에 저장되지 않음: 키로 남는 것은 계산된 본 회전뿐
  - 체인은 `.bbmodel` 본 계층 기준. 휴머노이드 프리셋(어깨→팔꿈치→손목 자동 지정)은 없음
- **Phase 4 한계 (게임 안 미검증)**
  - WORLD 모드의 실제 렌더 결과, Mixin 적용, PBO 읽기·색 순서, 메인 화면 영향(청크 깜빡임, 사운드, 십자선 대상)은 GUI가 없어 확인 못 함. 바닐라 / Sodium / Iris(셰이더 on·off) / Fabulous 조합 확인 필요
  - 가상 패스는 메인 카메라의 오클루전 그래프를 재사용하므로 플레이어 위치에서 가려진 구역(동굴 등)은 가상 카메라에서도 비어 보일 수 있음. 반투명 정렬도 메인 카메라 기준
  - 가상 카메라가 렌더 거리 밖이면 그 구역 청크가 없음(로드 범위는 플레이어 기준)
  - WORLD 모드는 프레임당 월드를 한 번 더 그리므로 24fps 캡처 프레임에서 FPS가 떨어질 수 있음. PIP를 닫으면 비용 0
  - 캡처 중 다른 모드의 `RenderLevelStageEvent` 핸들러도 가상 화면에 그려짐. `setRenderHand(true)`로 복구하므로 손을 끄는 다른 모드와 충돌 가능
  - 뷰포트 기본 시점은 모델 중심이라 액터에서 먼 카메라 경로는 궤도 조작/줌으로 찾아야 함. 경로 핸들 직접 드래그 편집, 카메라 키 수치 편집은 없음(F9로 다시 찍어 교체)
  - 프로젝트는 모델을 1개만 담음(현재 씬이 모델 1개). 형식은 `models` 배열이라 확장 가능
- **Phase 3 (C) F8 모션 녹화는 아직 코드에 없음**(Phase 4 요청 시 "정상 작동 가정"으로 건너뜀)
- jarJar로 내장한 netty-codec-http/msgpack이 배포 jar(일반 NeoForge 설치본)에서 로드되는지 미확인
- 게임을 재시작하면 레지스트리와 선택 대상이 초기화됨(설계상 의도). 재시작 후 `/mcsb select`가 필요하고, 웹이 다시 연결되면 포즈를 재전송함
- 대체 렌더링에서 망토/엘리트라 레이어는 빠짐. bbmodel 모델은 이름표를 그리지 않음
- 다른 생물에 `player` 모델을 적용하면 휴머노이드(스킨)로 그려짐. 바닐라 모델 그대로 본을 움직이는 기능은 없음(Mixin 필요)

## 3. 바로 진행해야 할 다음 개발 일정 (Next Actions)
1. **F7 리플레이 녹화 수정 (최우선)**: 사용자가 PC(DESKTOP-GV5IK2M)의 F7 녹화 코드를 푸시하면 받아서 팔다리 각도 녹화, 녹화 중 선택 모델 숨김, Fix 부위 제외를 구현(2절 버그 참고)
2. **기능 범위 확인**: 리뷰 요청에 나온 `/desktop`(Tauri), `.bobj`, F7 리플레이, 액터 소환/멀티 액터, 프로토콜 v5가 다른 곳에 있는지 확인. 있으면 이 브랜치 기준으로 푸시해 같은 방식으로 리뷰, 없으면 아래 순서로 구현 계획 수립
3. **사용자 PC에서 Phase 4 게임 안 검증**: `cd mod && ./gradlew runClient`, `cd web && npm run dev` → 월드 입장 → PIP 미러 → F9 두 번 → "가상 카메라 사용" → WORLD 모드 경로 추종, 메인 화면 청크 깜빡임·FPS·사운드 확인. Sodium, Iris(셰이더 on/off), Fabulous 반복. 이번 수정 확인: 웹 새로고침 후 "렌더 반영" Hz가 바로 60 근처로 돌아오는지
4. 이전 미검증 항목: 타임라인 재생·기즈모·IK의 인게임 반영, bbmodel UV/회전 부호, 재연결 재업로드
5. 게임 안에서 큰 모델(수 MiB, 512px 이상 텍스처 여러 장) 업로드·Blockbench 저장 중 FPS·포즈 스트림이 끊기지 않는지, 교체 순간 텍스처가 깜빡이지 않는지, 첫 로드 동안 엔티티가 잠깐 안 보였다가 나타나는지 확인. **공유 GL 컨텍스트 업로드는 실제 드라이버에서 미검증**: Windows NVIDIA/AMD/Intel, macOS(GL 4.1, 메인 스레드 창 생성), Linux Wayland, Sodium/Iris 조합에서 로그 `Texture uploads run on a shared GL context` 확인, 텍스처 누락·깨짐·크래시가 있으면 `-Dmcsb.sharedGlUpload=false`로 폴백 동작 비교. 타이틀 화면에서 로그 `Texture uploads run on a shared GL context`가 찍히는지, Windows에서 타이틀 화면을 띄운 채 `powershell -ExecutionPolicy Bypass -File mod\tools\check-upload-window.ps1` 실행해 PASS 확인, 눈으로도 Alt+Tab·Win+Tab·작업 표시줄 Java 아이콘 미리보기에 창이 하나뿐인지 확인. 전체 화면 전환·포커스 영향 없는지도(macOS 미션 컨트롤도)
6. **(C) 인게임 F8 모션 녹화** → 프로토콜 v5(키 입력·캡처만 모드, 변환은 웹). 자동저장(IndexedDB)과 Undo/Redo는 웹 전용으로 별도 진행
7. `./gradlew build` jar를 일반 NeoForge 1.21.1 클라이언트에 넣어 jarJar·Mixin 로드 확인 → `claude/trusting-mayer-pz86ez`(=`feature/phase1-bridge-core` + 수정) → `main` PR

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
- 가상 카메라 캡처: 렌더 스레드는 GL 명령만(대기·인코딩 금지), 인코딩은 `mcsb-cam-encoder`, 전송은 Netty. 캡처 중 바꾼 공유 상태는 `docs/phase4-camera.md` 2절 표대로 반드시 복구. 셰이더/호환 문제는 크래시 대신 미러 모드로 폴백
- 카메라 경로·키 보간은 웹(`timeline/camera.ts`)에서만. 모드는 `SET_VIRTUAL_CAMERA` 한 개 포즈만 받음
- `.mcstudio` 형식을 바꾸면 `PROJECT_VERSION`을 올리고 `docs/phase4-camera.md` 7절과 `project.test.ts`를 함께 갱신
