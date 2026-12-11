# 프로젝트 개발 상태 명세서
*최종 업데이트: 2026-12-12*

## 1. 현재까지 완료된 구현 내역
- 프로젝트 초기 설정 및 깃허브 저장소 연동 완료
- DevCloud 개발 환경 구성 완료
- 자동 컨텍스트 동기화 워크플로우(CLAUDE.md) 정의 완료
- Claude Code 훅 자동화 구성 완료 (세션 시작 시 `git pull` + 상태 로드, 세션 종료 시 자동 commit & push)
- **Phase 1: 브릿지 통신 코어 MVP** (브랜치 `feature/phase1-bridge-core`)
  - 모노레포 구성: `/mod` (NeoForge 21.1.268, MC 1.21.1, Java 21, ModDevGradle 2.0.150, Gradle 9.2.1), `/web` (React 19 + TS + Vite)
  - `/mod`: Netty WebSocket 서버(127.0.0.1:25580)를 daemon 스레드에서 비동기 bind하고, 메인 스레드는 막지 않음. JVM당 1개만 실행
    - `netty-codec-http`는 MC 번들 버전 4.1.97.Final로 고정해 jarJar로 내장 (`prefer`로 고정하지 않으면 4.1.142가 들어감)
    - MessagePack(`msgpack-core` 0.9.12) 코덱, Origin 검사, 프로토콜 버전 검사, ERROR 코드
    - 클라이언트: `RenderFrameEvent.Pre`에서 매 프레임 적용 (갑옷 거치대 X/Y/Z 머리 포즈, 플레이어 pitch/yaw)
    - 데디케이티드 서버: `ServerTickEvent` 20Hz 폴백 (`mcsb` 이름의 갑옷 거치대)
    - 명령어 `/mcsb spawn`(테스트용 갑옷 거치대 생성), `/mcsb status`
    - `./gradlew runStandaloneBridge`: MC 없이 브릿지만 실행 (웹 개발용)
  - `/web`: 연결 상태 배지(자동 재연결, 지수 백오프), RTT, X/Y/Z 슬라이더, 대상 선택, 자동 사인파 테스트, 동기화 지표(송신/수신/적용 Hz, seq 차이)
  - 프로토콜 스펙 `docs/protocol.md` (Java/TS가 같은 골든 벡터로 테스트)
  - 검증 완료: mod 테스트 13개, web 테스트 5개 통과. standalone 브릿지와 헤드리스 Chromium E2E에서 송신/수신/적용 모두 60Hz, RTT 약 1.2ms, seq 차이 0, 자동 재연결 정상

## 2. 아직 해결되지 않은 이슈 및 버그
- **실제 게임 안에서는 아직 검증하지 않음**: `runClient`/`runServer`는 이 DevCloud 환경에서 실행하지 않음 (GUI 없음, 서버는 EULA 동의 필요). 사용자 PC에서 확인해야 함
- jarJar로 내장한 netty-codec-http/msgpack이 **배포 jar**(일반 NeoForge 설치본)에서 JPMS 레이어 문제 없이 로드되는지 미확인 (개발 실행은 `additionalRuntimeClasspath`를 사용)
- Phase 1의 클라이언트 적용은 시각 전용: 서버 엔티티 값은 바뀌지 않으므로 청크를 다시 로드하면 포즈가 초기화됨
- 데디케이티드 서버 경로는 20Hz 한계 (설계상 의도), 플레이어 대상은 미지원
- `/mcsb` 명령어는 권한 레벨 2 필요 (싱글플레이에서는 치트 허용 필요)

## 3. 바로 진행해야 할 다음 개발 일정 (Next Actions)
1. 사용자 PC에서 `cd mod && ./gradlew runClient`, `cd web && npm run dev` 실행 → `/mcsb spawn` → 사인파 테스트로 게임 적용 60Hz와 움직임이 부드러운지 눈으로 검증
2. `./gradlew build`로 만든 `mod/build/libs/mcstudio_bridge-0.1.0.jar`를 일반 NeoForge 1.21.1 클라이언트의 mods 폴더에 넣고 정상 로드 확인 (jarJar 검증)
3. 검증이 끝나면 `feature/phase1-bridge-core` → `main` PR 및 머지
4. Phase 2 설계: 서버 권위 적용(포즈 영속화/멀티플레이 공유), 엔티티 선택 UI, 키프레임 녹화/재생

## 4. 절대 잊지 말아야 할 아키텍처 규칙 & 제약 조건
- 모든 세션 종료 전 반드시 `PROJECT_STATUS.md`를 최신화하고 Git Push를 수행할 것
- 기존에 정의된 프로젝트 디렉토리 구조와 네이밍 컨벤션을 철저히 유지할 것
- 기능 추가 시 충돌 여부를 먼저 확인할 것
- **Netty 스레드에서 게임 객체를 직접 건드리지 말 것.** `BridgeState`(최신 값만 유지)를 거쳐 게임 스레드에서 적용
- **추가 Netty 모듈은 반드시 MC 번들 버전(현재 4.1.97.Final)과 맞추고**, jarJar는 `strictly` + `prefer`로 고정
- 패킷 필드는 뒤에 추가하는 것만 하위 호환. 삭제하거나 순서를 바꾸면 `Protocol.VERSION`을 올리고 `docs/protocol.md`와 Java/TS 양쪽 골든 벡터를 갱신
- WebSocket 서버는 127.0.0.1에만 bind (외부 노출 금지)
