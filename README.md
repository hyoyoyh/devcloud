# MC-Studio Bridge

**싱글플레이 전용** 마인크래프트 머시니마 스튜디오. 웹 대시보드에서 액터와 플레이어의 모델과 본 포즈를 실시간(60fps 이상)으로 조종합니다.

| 디렉토리 | 내용 |
|---|---|
| `mod/` | NeoForge 1.21.1 모드 (Java 21). 클라이언트에만 Netty WebSocket 서버(`127.0.0.1:25580`) 내장 |
| `web/` | React + TypeScript + Vite 대시보드 |
| `docs/protocol.md` | 아키텍처와 C2S/S2C 바이너리 패킷 스펙 (MessagePack, v2) |

## 빠른 시작

```bash
# 1) 모드 실행 (최초 실행 시 MC 다운로드/디컴파일로 몇 분 걸림)
cd mod && ./gradlew runClient

# 2) 대시보드 실행
cd web && npm install && npm run dev     # http://localhost:5173
```

3. 싱글플레이 월드에서 `/mcsb actor spawn`을 실행합니다. 눈앞에 스튜디오 액터가 생기고 자동으로 선택됩니다.
4. 대시보드 배지가 **연결됨**이 되면 본을 고르고 회전/위치/스케일 슬라이더를 움직이거나 **자동 사인파 테스트**를 켭니다.
5. 대상을 **내 플레이어**로 바꾸고 F5(3인칭)를 누르면 자기 캐릭터에도 같은 포즈가 적용됩니다.
6. 검증 기준: 웹 송신, 모드 수신, 렌더 반영이 모두 60Hz 근처이고 seq 차이가 0~2이면 정상입니다.

### 게임 내 명령어 (클라이언트 명령어, OP 권한 불필요)

| 명령어 | 설명 |
|---|---|
| `/mcsb actor spawn [모델ID]` | 액터 생성 후 선택 (예: `/mcsb actor spawn player:Notch`) |
| `/mcsb select` | 조준한 생물을 선택. 조준한 것이 없으면 32블록 안에서 가장 가까운 액터 |
| `/mcsb model <모델ID>` | 선택된 엔티티의 모델 변경 |
| `/mcsb clear [player]` | 선택된 엔티티(또는 내 플레이어)의 포즈를 지우고 바닐라 렌더링으로 복귀 |
| `/mcsb status` | 브릿지 상태와 Hz 확인 |

### 모델

- `player`: 기본 스킨 (플레이어는 자기 스킨)
- `player:<이름>`: 해당 계정 스킨
- `bbmodel:<id>`: `.minecraft/mcstudio/models/<id>.bbmodel` (Blockbench 파일을 그대로 넣으면 됨. 그룹 이름이 본 이름)

## Minecraft 없이 개발하기

```bash
cd mod && ./gradlew runStandaloneBridge   # 실제 ClientPoseRegistry + 가짜 60fps 렌더 루프
cd web && npm run dev
```

## 테스트

```bash
cd mod && ./gradlew test     # 코덱 골든 벡터, 포즈 보간, UUID 레지스트리, bbmodel 파서, WebSocket 통합 테스트
cd web && npm test           # 같은 골든 벡터로 TS 인코더/디코더 검사
cd web && npm run typecheck
```
