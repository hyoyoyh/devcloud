# MC-Studio Bridge 프로토콜 v1

웹 대시보드(`/web`)와 모드(`/mod`) 사이의 바이너리 프로토콜 정본입니다.
코드 상수: `mod/.../protocol/Protocol.java`, `web/src/protocol/packets.ts`.

## 전송 계층

- WebSocket, `ws://127.0.0.1:25580/` (경로는 `/`로 시작하면 아무 경로나 허용)
- 서버는 **127.0.0.1에만 바인딩**하므로 외부 호스트에서는 접속할 수 없습니다.
- 브라우저 `Origin` 헤더가 있으면 `localhost` / `127.0.0.1` / `[::1]` / `null` / `file://`만 허용하고, 나머지는 HTTP 403으로 거부합니다.
  Origin이 없는 비브라우저 클라이언트는 허용합니다.
- **Binary 프레임 1개 = 패킷 1개.** Text 프레임은 `ERROR(4)`로 응답합니다. 최대 프레임 크기는 64 KiB입니다.
- 서버 소켓에 `TCP_NODELAY`를 켭니다.

## 공통 규칙

- 페이로드는 **MessagePack 배열** `[type, ...fields]`입니다. 필드는 키 없이 순서로 구분합니다.
- 각도 단위는 **도(degree)**입니다.
- **디코더는 관대하게 동작합니다.** 숫자 필드는 MessagePack 정수/실수 포맷을 모두 받습니다.
  배열 끝에 붙은 추가 필드는 무시하므로, 필드를 뒤에 추가하는 것은 하위 호환됩니다.
- 필드를 삭제하거나 순서를 바꾸면 `Protocol.VERSION`을 올려야 합니다.

## C2S (Web → Mod)

| ID | 이름 | 구조 | 비고 |
|---|---|---|---|
| `0x01` | HELLO | `[0x01, protoVer:uint, client:str]` | 연결 직후 1회. 버전이 다르면 `ERROR(1)` 후 연결 종료 |
| `0x02` | PING | `[0x02, t:float64]` | 1초 주기, `performance.now()` |
| `0x10` | SET_HEAD_ROT | `[0x10, seq:uint32, target:uint8, x:f32, y:f32, z:f32]` | 최대 60Hz, 값이 바뀔 때만 전송 |

`target`: `0` = 갑옷 거치대(X/Y/Z 머리 포즈), `1` = 로컬 플레이어(X = pitch, -90~90으로 clamp / Y = yaw / Z 무시)

`seq`는 1부터 시작해 전송할 때마다 1씩 증가하고, 2³²−1 다음에는 1로 돌아갑니다.

### SET_HEAD_ROT 고정 레이아웃 (웹 인코더, 23바이트)

웹은 이 패킷을 손으로 인코딩합니다. 범용 인코더를 쓰면 `45.0`이 정수로, 다른 값은 float64로 바뀌기 때문입니다.

```
offset  bytes            의미
0       96               fixarray(6)
1       10               type 0x10
2       CE xx xx xx xx   seq (uint32, big-endian)
7       0t               target (positive fixint)
8       CA xx xx xx xx   x (float32)
13      CA xx xx xx xx   y (float32)
18      CA xx xx xx xx   z (float32)
```

**골든 벡터** (Java `PacketCodecTest`와 TS `packets.test.ts`가 같은 바이트를 검사합니다).
seq=8000, target=0, x=45, y=-90, z=0일 때:

```
96 10 CE 00 00 1F 40 00 CA 42 34 00 00 CA C2 B4 00 00 CA 00 00 00 00
```

## S2C (Mod → Web)

| ID | 이름 | 구조 | 비고 |
|---|---|---|---|
| `0x81` | WELCOME | `[0x81, protoVer:uint, modVer:str, side:str]` | HELLO 응답. side: `client` / `dedicated` / `standalone` |
| `0x82` | PONG | `[0x82, t:float64]` | PING의 `t`를 그대로 돌려줌 → 웹에서 RTT 계산 |
| `0x90` | STATUS | `[0x90, lastSeq:uint32, rxHz:uint16, applyHz:uint16, targetFound:bool]` | 10Hz로 모든 클라이언트에 브로드캐스트 |
| `0xFF` | ERROR | `[0xFF, code:uint16, msg:str]` | 아래 코드 표 참고 |

- `rxHz`: 직전 1초 동안 Netty가 받은 SET_HEAD_ROT 개수
- `applyHz`: 직전 1초 동안 게임 스레드에 **새 seq가 반영된** 횟수. 클라이언트에서는 렌더 FPS를 넘을 수 없습니다.
- `lastSeq`: 마지막으로 반영된 seq. 아직 없으면 0입니다.

예시 `STATUS(lastSeq=42, rx=60, apply=59, found=true)`: `95 CC 90 2A 3C 3B C3`

### ERROR 코드

| code | 의미 |
|---|---|
| 1 | PROTOCOL_MISMATCH: HELLO의 버전이 다름 (서버가 연결을 끊음) |
| 2 | MALFORMED: MessagePack 오류, 필드 부족, 알 수 없는 target, NaN/Infinity 각도 |
| 3 | UNKNOWN_PACKET: 알 수 없는 type |
| 4 | UNSUPPORTED_FRAME: Text 프레임 |

## 스레드 모델 (모드)

```
Netty worker 스레드 ──SET_HEAD_ROT──▶ BridgeState.latestRotation (AtomicReference, 최신 값만 유지)
                                                   │
             ┌─────────────────────────────────────┴───────────────────────────────┐
  물리 클라이언트: RenderFrameEvent.Pre (매 프레임)        데디케이티드 서버: ServerTickEvent.Post (20Hz)
  → 클라이언트 측 엔티티에 직접 적용 (시각 전용)            → 서버 엔티티에 적용, 바닐라 동기화
```

큐를 쓰지 않으므로 게임이 패킷보다 느리게 돌아도 지연이 쌓이지 않습니다. 오래된 값은 덮어써집니다.
