# 프로젝트 개발 상태 명세서
*최종 업데이트: 2026-12-12*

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

## 2. 아직 해결되지 않은 이슈 및 버그
- **게임 안 렌더링은 미검증**: 이 DevCloud 환경에는 GUI가 없어 `runClient`를 실행할 수 없음. 아래 항목은 컴파일만 확인한 상태
  - `RenderPlayerEvent`/`RenderLivingEvent` 취소 후 재렌더링, 스킨/슬림 모델 전환, 레이어(갑옷/아이템) 추종
  - **bbmodel 렌더링의 면 UV 방향(특히 down/up 면)과 회전 부호**는 Blockbench 규칙을 추정해 구현했으므로 실제 모델로 확인 필요. 웹 뷰어와 모드가 같은 표를 쓰므로, **실제 Blockbench와 웹 뷰어를 비교해 어긋나면 `BbMesh.java`와 `mesh.ts`를 함께 고칠 것**
  - 업로드 경로(`UPLOAD_MODEL` → 레지스트리 → `DynamicTexture`)의 게임 내 동작도 미검증(레지스트리·파서·프로토콜은 JUnit과 standalone E2E로 확인)
  - `box_uv` 보완 계산(`uv` 없는 면)은 Blockbench 박스 전개를 기억에 의존해 구현함. 실제 `box_uv` 파일로 확인 필요
  - 웹 뷰어는 Lambert 조명이라 게임 안 명암(라이트맵, 면별 음영)과 다름. 텍스처 알파는 0.5 컷아웃
- jarJar로 내장한 netty-codec-http/msgpack이 배포 jar(일반 NeoForge 설치본)에서 로드되는지 미확인
- 게임을 재시작하면 레지스트리와 선택 대상이 초기화됨(설계상 의도). 재시작 후 `/mcsb select`가 필요하고, 웹이 다시 연결되면 포즈를 재전송함
- 대체 렌더링에서 망토/엘리트라 레이어는 빠짐. bbmodel 모델은 이름표를 그리지 않음
- 다른 생물에 `player` 모델을 적용하면 휴머노이드(스킨)로 그려짐. 바닐라 모델 그대로 본을 움직이는 기능은 없음(Mixin 필요)

## 3. 바로 진행해야 할 다음 개발 일정 (Next Actions)
1. 사용자 PC에서 `cd mod && ./gradlew runClient`, `cd web && npm run dev` → `/mcsb actor spawn` → 웹에서 `.bbmodel` 드롭 → 인게임 모델 표시, 본 슬라이더로 관절이 3D 뷰포트와 같이 도는지 확인 ("내 플레이어" + F5도 확인)
2. Blockbench에서 만든 실제 모델(텍스처 있음, `box_uv` 모델 포함)로 웹 뷰어와 인게임을 비교: UV 방향(up/down 면), 회전 부호, pivot. 어긋나면 `BbMesh.java`/`mesh.ts`와 `docs/bbmodel.md`, 골든 값을 함께 수정
3. 게임을 재시작한 뒤 웹이 재연결할 때 모델이 자동 재업로드되는지, 같은 id로 다시 드롭하면 텍스처가 교체되는지 확인
4. `./gradlew build` 결과 jar를 일반 NeoForge 1.21.1 클라이언트에 넣어 jarJar 로드 확인
5. 검증이 끝나면 `feature/phase1-bridge-core` → `main` PR
6. 다음 후보: 웹 타임라인/키프레임 편집과 재생(보간은 웹에서), 레지스트리 스냅샷 저장/불러오기, 엔티티 목록 S2C(웹에서 대상 선택), 업로드 모델 삭제 패킷

## 4. 절대 잊지 말아야 할 아키텍처 규칙 & 제약 조건
- 모든 세션 종료 전 반드시 `PROJECT_STATUS.md`를 최신화하고 Git Push를 수행할 것
- 기존에 정의된 프로젝트 디렉토리 구조와 네이밍 컨벤션을 철저히 유지할 것
- 기능 추가 시 충돌 여부를 먼저 확인할 것
- Java(`/mod`)에는 무거운 수학(IK, 베지어 보간)·UI 구현 금지. Netty WS 서버, PoseStack 렌더링, 오프스크린 FBO 캡처만 담당 (상세: `CLAUDE.md`)
  - 현재 Java의 `PoseState` 보간은 업데이트 사이의 선형 blend(최대 50ms)뿐이며, 키프레임/베지어 보간은 웹에서 해야 함
- 고빈도 포즈 동기화는 JSON 금지, MessagePack 바이너리 사용 / Phase 1-2 커스텀 모델은 `.bbmodel`만 지원 (`player` 스킨 모델은 사용자 요청으로 추가)
- **싱글플레이(클라이언트) 전용.** 서버↔클라이언트 포즈 패킷, 서버 틱 로직, NBT 포즈 저장을 추가하지 말 것. 포즈의 원본은 `ClientPoseRegistry`(UUID 키)와 웹 타임라인
- 공통(both-side) 코드는 엔티티 타입 등록만. 나머지 게임 코드는 `Dist.CLIENT` 전용 클래스에 둘 것
- `net`/`protocol`/`pose`/`state` 패키지, `ClientPoseRegistry`, `ClientModelRegistry`, `client/bbmodel`의 `BbModel`/`BbModelParser`/`BbMesh`/`BbPose`는 MC에 의존하지 않게 유지 (JUnit과 standalone 브릿지에서 사용). GL/`DynamicTexture`/`PoseStack`은 `BbModelLibrary`와 `BbModelRenderer`에만
- Netty 스레드는 레지스트리(동시성 맵, 불변 `PoseState`)에만 쓰고 MC 객체는 건드리지 말 것
- 추가 Netty 모듈은 MC 번들 버전(4.1.97.Final)과 맞추고 jarJar는 `strictly` + `prefer`로 고정
- `.bbmodel` 좌표·행렬·UV 규칙은 `docs/bbmodel.md`가 정본. Java와 TS 구현은 항상 같이 바꾸고 `docs/fixtures/arm_rig.bbmodel` 골든 테스트로 일치를 확인할 것
- 패킷 필드는 뒤에 추가하는 것만 하위 호환. 의미/순서를 바꾸면 `Protocol.VERSION`을 올리고 `docs/protocol.md`와 Java/TS 골든 벡터를 함께 갱신
- WebSocket 서버는 127.0.0.1에만 bind
