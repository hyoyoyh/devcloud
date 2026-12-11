# MC-Studio Bridge

마인크래프트 머시니마 스튜디오. 웹 대시보드에서 게임 속 엔티티를 실시간으로 조종합니다.

| 디렉토리 | 내용 |
|---|---|
| `mod/` | NeoForge 1.21.1 모드 (Java 21). Netty WebSocket 서버(`127.0.0.1:25580`) 내장 |
| `web/` | React + TypeScript + Vite 대시보드 |
| `docs/protocol.md` | C2S/S2C 바이너리 패킷 스펙 (MessagePack) |

## 빠른 시작 (Phase 1: 머리 회전 60fps 동기화)

```bash
# 1) 모드 실행 (최초 실행 시 MC 다운로드/디컴파일로 몇 분 걸림)
cd mod && ./gradlew runClient

# 2) 대시보드 실행
cd web && npm install && npm run dev     # http://localhost:5173
```

3. 싱글플레이 월드에 들어간 뒤(치트 허용) `/mcsb spawn`을 실행하면 눈앞에 `mcsb`라는 이름의 갑옷 거치대가 생깁니다.
4. 대시보드 배지가 **연결됨**으로 바뀌면 X/Y/Z 슬라이더를 움직이거나 **자동 사인파 테스트**를 켭니다.
5. 검증 기준: 웹 송신, 모드 수신, 게임 적용이 모두 60Hz 근처이고 seq 차이가 0~2이면 정상입니다.
   게임 안에서는 `/mcsb status`로도 확인할 수 있습니다.

대상은 이름이 `mcsb`인 갑옷 거치대를 우선하고, 없으면 64블록 안에서 가장 가까운 갑옷 거치대를 씁니다.
"플레이어"를 대상으로 고르면 X는 pitch, Y는 yaw로 적용되고 Z는 무시됩니다.

## Minecraft 없이 개발하기

```bash
cd mod && ./gradlew runStandaloneBridge   # 가짜 60fps 게임 루프가 붙은 브릿지 서버
cd web && npm run dev
```

## 테스트

```bash
cd mod && ./gradlew test     # 코덱 골든 벡터, WebSocket 통합 테스트 (handshake/ping/origin/버전 불일치)
cd web && npm test           # 같은 골든 벡터로 TS 인코더/디코더 검사
cd web && npm run typecheck
```
