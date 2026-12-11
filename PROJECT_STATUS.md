# 프로젝트 개발 상태 명세서
*최종 업데이트: 2026-12-12*

## 1. 현재까지 완료된 구현 내역
- 프로젝트 초기 설정 및 깃허브 저장소 연동 완료
- DevCloud 개발 환경 구성 완료
- 자동 컨텍스트 동기화 워크플로우(CLAUDE.md) 정의 완료
- Claude Code 훅 자동화 구성 완료 (세션 시작 시 `git pull` + 상태 로드, 세션 종료 시 자동 commit & push)
- 프로젝트 정의(MC-Studio Bridge) 및 핵심 아키텍처 규칙을 `CLAUDE.md`에 명시

## 2. 아직 해결되지 않은 이슈 및 버그
- 초기 설정 단계이므로 현재 등록된 버그나 에러 없음

## 3. 바로 진행해야 할 다음 개발 일정 (Next Actions)
1. 모노레포 스캐폴딩: `/mod` (NeoForge 1.21+, Java 21) 및 `/web` (React + TypeScript + Vite + Three.js) 초기 프로젝트 생성
2. `/mod`에 Netty WebSocket 서버(`localhost:25580`) 구현 및 `/web`과 MessagePack 바이너리 프로토콜 스펙 정의
3. `/web`에 Blockbench `.bbmodel` 로더 + Three.js 뷰어 구현
4. 초기 테스트 코드 작성 및 검증 환경 구축

## 4. 절대 잊지 말아야 할 아키텍처 규칙 & 제약 조건
- 모든 세션 종료 전 반드시 `PROJECT_STATUS.md`를 최신화하고 Git Push를 수행할 것
- 기존에 정의된 프로젝트 디렉토리 구조와 네이밍 컨벤션을 철저히 유지할 것
- 기능 추가 시 충돌 여부를 먼저 확인할 것
- Java(`/mod`)에는 무거운 수학(IK, 베지어 보간)·UI 구현 금지 — Netty WS 서버, PoseStack 렌더링, 오프스크린 FBO 캡처만 담당 (상세: `CLAUDE.md`)
- 고빈도 포즈 동기화는 JSON 금지, MessagePack 바이너리 사용 / Phase 1-2는 `.bbmodel`만 지원
