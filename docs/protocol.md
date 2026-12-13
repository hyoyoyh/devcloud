# MC-Studio Bridge 프로토콜 v4

웹 대시보드(`/web`)와 모드(`/mod`, **싱글플레이 클라이언트 전용**) 사이의 바이너리 프로토콜 정본입니다.
코드 상수는 `mod/.../protocol/Protocol.java`와 `web/src/protocol/packets.ts`에 있습니다.

## 아키텍처 (클라이언트 단독)

```
Web ──WS 60Hz──▶ Netty (물리 클라이언트 JVM에만 존재, daemon 스레드)
                   │  ClientPoseSink: Target → UUID (ClientTargets)
                   ▼
         ClientPoseRegistry  Map<UUID, PoseState>   ← 포즈의 원본 (웹 타임라인 + 클라이언트 메모리)
                   │  렌더 스레드: 매 프레임 System.nanoTime() 기준 보간 (게임 틱과 무관)
                   ▼
  RenderPlayerEvent.Pre (플레이어, 로컬 플레이어 포함) ┐
  RenderLivingEvent.Pre (그 밖의 생물)                ├─▶ StudioHumanoidRenderer ─┬─ player / player:<이름> → PlayerModel + 본 포즈
  StudioActorEntity 전용 렌더러                       ┘                          └─ bbmodel:<id> → BbModelRenderer
```

- 서버↔클라이언트 패킷, 서버 틱 동기화, 월드 NBT 저장은 **없습니다**. 데디케이티드 서버는 지원하지 않습니다.
- 레지스트리 키는 **엔티티 UUID**입니다.
  - 청크가 다시 로드되거나 차원을 이동하거나 월드에 다시 들어가도, 같은 UUID의 엔티티는 첫 프레임부터 같은 포즈로 그려집니다.
  - 게임을 재시작하면 메모리가 비워집니다. 웹이 다시 연결되면 현재 포즈를 재전송합니다.
- `StudioActorEntity` 자체(위치 등)는 내장 서버가 월드에 저장합니다. 포즈는 저장하지 않습니다.
- **보간:** 업데이트가 올 때마다 "지금 화면에 보이는 값 → 새 값"을 직전 업데이트 간격(최대 50ms)에 걸쳐 섞습니다.
  - 60Hz 입력도 144fps 화면에서 계단 없이 보이고, 추가 지연은 최대 한 간격(약 16ms)입니다.
  - 50ms보다 긴 공백 뒤의 업데이트는 섞지 않고 즉시 반영합니다.

## 전송 계층

- WebSocket, `ws://127.0.0.1:25580/`. 경로는 `/`로 시작하면 아무 경로나 허용합니다.
- 서버는 **127.0.0.1에만 바인딩**합니다.
- 브라우저 `Origin` 헤더가 있으면 `localhost` / `127.0.0.1` / `[::1]` / `null` / `file://`만 허용하고, 나머지는 403으로 거부합니다.
- **Binary 프레임 1개 = 패킷 1개.** Text 프레임은 `ERROR(4)`로 응답합니다. `TCP_NODELAY`를 켭니다.
- S2C `VIDEO_FRAME`(JPEG, 보통 20~60 KiB)은 `CAMERA_STREAM`으로 구독한 연결에만 갑니다. 연결의 송신 버퍼가 1 MiB를 넘으면 그 연결은 프레임을 건너뜁니다(latest-wins).
- 프레임 크기: **`UPLOAD_MODEL`만 최대 16 MiB**, 그 밖의 패킷은 64 KiB입니다. 64 KiB를 넘는 다른 패킷은 `ERROR(2)`로 거부합니다. 핸드셰이크(HTTP)도 64 KiB입니다.

## 공통 규칙

- 페이로드는 **MessagePack 배열** `[type, ...fields]`입니다.
- **디코더는 관대하게 동작합니다.** 숫자 필드는 MessagePack 정수/실수 포맷을 모두 받고, 배열 끝에 붙은 추가 필드는 무시합니다(뒤에 추가하는 것은 하위 호환).
- 필드를 삭제하거나 순서·의미를 바꾸면 `Protocol.VERSION`을 올려야 합니다.
  - v3 → v4에서 올린 이유: 웹이 카메라 스트림(`CAMERA_STREAM`/`SET_VIRTUAL_CAMERA`)과 F9 스냅샷을 쓰므로, 구형 모드와는 연결 시 버전 불일치로 알려 주기 위해서입니다. 기존 패킷의 바이트는 STATUS 끝에 `anchor`가 붙은 것 말고는 같습니다.
  - v2 → v3에서 올린 이유: 웹이 `UPLOAD_MODEL`을 필수로 쓰므로, 구형 모드가 조용히 `UNKNOWN_PACKET`을 내는 대신 연결 시 버전 불일치로 알려 주기 위해서입니다. 기존 패킷의 바이트는 바뀌지 않았습니다.
  - v1 → v2에서 올린 이유: target `0`의 의미가 "갑옷 거치대"에서 "선택된 엔티티"로 바뀌었습니다.

### Target

| 값 | 의미 |
|---|---|
| `0` SELECTED | `/mcsb select`로 고른 생물, 또는 `/mcsb actor spawn`으로 마지막에 만든 액터 |
| `1` PLAYER | 로컬 플레이어 (`Minecraft.getUser().getProfileId()`). 3인칭(F5)에서 보입니다 |

### 본 트랜스폼

`[name:str, rx, ry, rz, px, py, pz, sx, sy, sz]` (이름 + float32 9개)

- **회전:** 도(degree). 모델 고유 공간에서 Z→Y→X 순서(바닐라 ModelPart, Blockbench와 같음)로 적용하며, 레스트 포즈에 더해집니다.
- **위치:** 모델 픽셀(1/16블록), **Y가 위**입니다.
- **스케일:** 배율이며 1이 원래 크기입니다.
- **본 이름:** `[A-Za-z0-9_.-]{1,64}`
  - 휴머노이드: `head, body, right_arm, left_arm, right_leg, left_leg`. 포즈를 준 본만 덮어쓰고 나머지는 바닐라 애니메이션(걷기 등)을 유지합니다.
  - bbmodel: 그룹(본) 이름과 같습니다.

### 모델 ID

| ID | 렌더링 |
|---|---|
| `player` | 플레이어는 자기 스킨, 그 밖의 엔티티는 UUID 기본 스킨(Steve/Alex 등) |
| `player:<이름>` | 해당 마인크래프트 계정의 스킨. 비동기로 받으며 받기 전에는 기본 스킨 |
| `bbmodel:<id>` | id는 `[A-Za-z0-9_-]{1,64}`. **`UPLOAD_MODEL`로 올린 모델이 우선**이고, 없으면 `<게임 폴더>/mcstudio/models/<id>.bbmodel`입니다. 파일은 2초마다 다시 확인하므로 Blockbench에서 저장하면 반영됩니다. 업로드한 모델은 메모리에만 있어 게임을 재시작하면 사라지며, 웹이 다시 연결될 때 재전송합니다 |

좌표계, 본 행렬, UV 규칙은 [`bbmodel.md`](bbmodel.md)를 보세요.

## C2S (Web → Mod)

| ID | 이름 | 구조 | 비고 |
|---|---|---|---|
| `0x01` | HELLO | `[0x01, protoVer:uint, client:str]` | 연결 직후 1회. 버전이 다르면 `ERROR(1)` 후 연결 종료. 버전이 맞으면 모드는 **반영 seq 기준을 초기화**함(새로고침한 웹은 seq를 1부터 다시 시작하므로, 이전 세션의 큰 seq가 남아 있으면 applyHz가 0으로 보임) |
| `0x02` | PING | `[0x02, t:float64]` | 1초 주기 |
| `0x10` | SET_HEAD_ROT | `[0x10, seq:uint32, target, x:f32, y:f32, z:f32]` | v1 호환. `head` 본 회전만 바꿈 |
| `0x11` | SET_BONES | `[0x11, seq:uint32, target, bones:[본 트랜스폼…]]` | 최대 60Hz, 한 패킷에 본 최대 64개. **부분 업데이트**(나열한 본만 교체) |
| `0x12` | SET_MODEL | `[0x12, target, modelId:str]` | 형식이 틀리면 `ERROR(2)` |
| `0x13` | RESET_POSE | `[0x13, target]` | 모든 본 트랜스폼을 지움. 모델은 유지 |
| `0x14` | UPLOAD_MODEL | `[0x14, modelId:str, data:bin]` | `.bbmodel` 파일 원본(UTF-8 JSON, 텍스처 Base64 내장)을 `bbmodel:<modelId>`로 등록. `modelId`는 `[A-Za-z0-9_-]{1,64}`, `data`는 최대 16 MiB. 모드가 자기 파서로 해석해 `ClientModelRegistry`에 넣고 `MODEL_STATUS`로 답함. 같은 id로 다시 올리면 교체(텍스처 재업로드). 최대 32개. 형식 오류는 `ERROR(2)` |
| `0x15` | CAMERA_STREAM | `[0x15, enabled:bool]` | 이 연결이 `VIDEO_FRAME`을 받을지. 연결마다 따로이며, 웹은 재연결할 때 다시 보냄. 구독자가 0이면 모드는 캡처 자원(FBO/PBO)을 3초 뒤 해제 |
| `0x16` | SET_VIRTUAL_CAMERA | `[0x16, active:bool, x:f64, y:f64, z:f64, yaw:f32, pitch:f32, roll:f32, fov:f32]` | 웹 타임라인이 샘플링한 지금 이 순간의 가상 카메라(최대 60Hz, 변할 때만). `active=false`면 `[0x16, false]`만 보내며 스트림은 플레이어 시점 미러. 마지막 대시보드가 끊기면 모드가 자동으로 끔. `fov`가 1~170 밖이거나 좌표가 유한하지 않으면 `ERROR(2)` |

> **`UPDATE_BONE_POSE`** 는 `SET_BONES`(`0x11`)의 다른 이름입니다. 부분 업데이트·60Hz·float32 고정 레이아웃이 이미 이 패킷이므로 별도 패킷을 만들지 않았습니다.
> 웹은 한 번에 64개를 넘는 본을 여러 패킷으로 나눠 보냅니다.
> **`UPDATE_POSE_BATCH`**(Phase 3: 타임라인 재생/스크러빙이 보내는 "보간된 전체 본 트랜스폼 배열")도 새 패킷이 아니라 **`SET_BONES`(`0x11`) 한 개 이상**입니다. 웹은 키프레임이 있는 모든 본을 한 번에 담아 60Hz로 보내고(64개 초과 시 분할), 모드는 기존대로 부분 업데이트로 받아 보간합니다. 키프레임·베지어 보간은 전부 웹에서 계산하며 모드에는 샘플링된 값만 도착합니다. 프로토콜 변경 없음.

**업로드 순서:** `UPLOAD_MODEL` → `SET_MODEL(target, "bbmodel:<id>")`. `MODEL_STATUS`를 기다리지 않고 이어 보내도 됩니다.
- 파싱은 Netty I/O 스레드가 아니라 전용 스레드 `mcsb-model-parser`(1개)에서 합니다(GL 객체 없음). 16 MiB 모델을 파싱하는 동안에도 PING/STATUS/SET_BONES/카메라 패킷은 바로 처리됩니다. 업로드는 도착 순서대로 끝나고, `MODEL_STATUS`도 그 순서로 갑니다.
- 업로드가 대기 중이거나 파싱 중일 때 도착한 `SET_MODEL`은 같은 스레드의 대기열 뒤에 붙어 업로드가 등록된 **다음에** 적용됩니다. 그래서 모델 전환이 아직 없는 모델을 가리키지 않습니다. 대기 중인 업로드가 없으면 `SET_MODEL`은 바로 적용됩니다. `SET_BONES`/`RESET_POSE`는 모델과 무관하므로 기다리지 않습니다.
- 동시에 대기·파싱 중인 업로드는 최대 4개입니다. 넘치면 `MODEL_STATUS(ok=false, "too many model uploads in progress …")`로 거절하며, 다시 보내면 됩니다.
- 모드는 텍스처 PNG를 백그라운드 스레드에서 디코드하고, GPU 텍스처 생성(저장 공간 할당 + 픽셀 복사)은 게임 컨텍스트와 공유하는 숨은 GL 컨텍스트의 전용 스레드 `mcsb-texture-upload`에서 합니다. 렌더 스레드는 프레임 끝에 펜스만 확인하고 등록합니다. 공유 컨텍스트를 만들 수 없으면(또는 `-Dmcsb.sharedGlUpload=false`) 렌더 스레드가 프레임당 약 2 ms 안에서 행 단위 띠(최대 256K 픽셀)로 나눠 올립니다. 텍스처가 모두 올라가면 새 버전으로 한 번에 바뀌고, 그동안은 이전 버전이 그대로 보입니다. 첫 버전이 준비되는 동안 그 엔티티는 그려지지 않습니다(휴머노이드로 깜빡이지 않음).

골든 벡터: `UPLOAD_MODEL`(id `x`, 데이터 `{}`) = `93 14 A1 78 C4 02 7B 7D`.

`seq`는 1부터 시작해 SET_BONES/SET_HEAD_ROT를 보낼 때마다 1씩 증가하고, 2³²−1 다음에는 1로 돌아갑니다.

### SET_BONES 레이아웃 (웹 인코더)

웹은 이 패킷을 손으로 인코딩합니다. 숫자는 모두 float32이고 레이아웃이 고정됩니다.

```
94                     fixarray(4)
11                     type
CE xx xx xx xx         seq (uint32 BE)
0t                     target
9n | DC nn nn          본 개수 (fixarray | array16)
  9A                   fixarray(10)
  Ax… | D9 ll …        이름 (fixstr | str8)
  CA xx xx xx xx × 9   rx ry rz px py pz sx sy sz (float32 BE)
```

**골든 벡터** (Java `PacketCodecTest`와 TS `packets.test.ts`가 같은 바이트를 검사합니다).
seq=1, target=PLAYER, `head` = 회전(10, −20, 0), 위치(0, 1.5, 0), 스케일(1, 1, 1)일 때:

```
94 11 CE 00 00 00 01 01 91
9A A4 68 65 61 64
CA 41 20 00 00  CA C1 A0 00 00  CA 00 00 00 00
CA 00 00 00 00  CA 3F C0 00 00  CA 00 00 00 00
CA 3F 80 00 00  CA 3F 80 00 00  CA 3F 80 00 00
```

SET_HEAD_ROT (seq=8000, target=0, 45/−90/0):
`96 10 CE 00 00 1F 40 00 CA 42 34 00 00 CA C2 B4 00 00 CA 00 00 00 00`

## S2C (Mod → Web)

| ID | 이름 | 구조 | 비고 |
|---|---|---|---|
| `0x81` | WELCOME | `[0x81, protoVer:uint, modVer:str, side:str]` | side: `client` / `standalone` |
| `0x82` | PONG | `[0x82, t:float64]` | PING의 `t`를 그대로 돌려줌 |
| `0x90` | STATUS | `[0x90, lastSeq:uint32, rxHz:uint16, applyHz:uint16, targetFound:bool, targetDesc:str, anchor]` | 10Hz로 브로드캐스트. `targetDesc`는 v2, `anchor`는 v4에서 뒤에 추가. `anchor`는 `nil` 또는 `[x:f64, y:f64, z:f64, bodyYaw:f32]`(선택된 엔티티의 월드 위치와 몸 방향) |
| `0x91` | MODEL_STATUS | `[0x91, modelId:str, ok:bool, message:str]` | `UPLOAD_MODEL`의 결과. `ok=false`면 `message`가 파싱 오류(또는 "too many uploaded models", "too many model uploads in progress") |
| `0x92` | VIDEO_FRAME | `[0x92, frameId:uint32, width:uint16, height:uint16, mode:uint8, jpeg:bin]` | 640×360, 24fps, JPEG 품질 75%. 구독한 연결에만. `mode`는 아래 표 |
| `0x93` | CAMERA_SNAPSHOT | `[0x93, x:f64, y:f64, z:f64, yaw:f32, pitch:f32, roll:f32, fov:f32]` | 게임에서 F9를 누른 순간의 메인 카메라(3인칭이면 3인칭 카메라). 모든 연결에 브로드캐스트. 웹은 플레이헤드 프레임에 카메라 키로 넣음 |
| `0xFF` | ERROR | `[0xFF, code:uint16, msg:str]` | |

- `rxHz`: 직전 1초 동안 받은 SET_BONES/SET_HEAD_ROT 개수
- `applyHz`: 직전 1초 동안 **더 새로운 seq가 화면에 그려진** 횟수(대시보드 대상 엔티티 기준). 대상이 화면에 없으면 0이고, 렌더 FPS를 넘을 수 없습니다.
- `targetFound` / `targetDesc`: 선택된 엔티티가 현재 클라이언트 월드에 로드되어 있는지, 그리고 그 이름

예시 `STATUS(42, 60, 59, true, "", nil)`: `97 CC 90 2A 3C 3B C3 A0 C0` (v3 모드의 6개짜리 STATUS도 웹이 그대로 읽음)

## 카메라 (v4)

설계와 렌더 파이프라인 Hook 위치는 [`phase4-camera.md`](phase4-camera.md)에 있습니다.

**카메라 포즈:** 마인크래프트 월드 좌표(블록, float64), 각도는 도이며 바닐라 `Camera`와 같은 정의입니다.
`yaw` 0 = 남쪽(+Z), 90 = 서쪽(−X), `pitch` + = 아래, `roll`은 시선 축 회전, `fov`는 수직 화각(1~170).
키프레임·베지어 경로·보간은 모두 웹에서 계산하고, 모드는 `SET_VIRTUAL_CAMERA`로 받은 값 하나로만 그립니다.

**VIDEO_FRAME `mode`**

| 값 | 의미 |
|---|---|
| `0` WORLD | 가상 카메라 시점으로 월드를 오프스크린 FBO에 따로 렌더 |
| `1` MIRROR | 가상 카메라 꺼짐: 플레이어 화면(월드만, 손·GUI 제외)을 16:9로 잘라 축소 |
| `2` MIRROR_SHADER | Iris 셰이더팩 사용 중이라 두 번째 월드 렌더 대신 미러 |
| `3` MIRROR_FABULOUS | 그래픽 "Fabulous"라 미러 (반투명 합성이 원래 메인 타깃에 됨) |
| `4` MIRROR_FALLBACK | 이번 세션에 가상 렌더가 예외로 실패해서 미러 (게임 로그 확인) |

**골든 벡터** (`PacketCodecTest`와 `packets.test.ts`가 같은 바이트를 검사). 포즈 (1.5, 64, −2.25, yaw 90, pitch −15, roll 0, fov 70)를 `P`라 하면

```
P = CB 3F F8 00 00 00 00 00 00   CB 40 50 00 00 00 00 00 00   CB C0 02 00 00 00 00 00 00
    CA 42 B4 00 00   CA C1 70 00 00   CA 00 00 00 00   CA 42 8C 00 00
```

| 패킷 | 바이트 |
|---|---|
| CAMERA_STREAM(true) / (false) | `92 15 C3` / `92 15 C2` |
| SET_VIRTUAL_CAMERA 끔 | `92 16 C2` |
| SET_VIRTUAL_CAMERA `P` | `99 16 C3` + `P` (50바이트) |
| CAMERA_SNAPSHOT `P` | `98 CC 93` + `P` |
| VIDEO_FRAME(7, 640, 360, WORLD, `FF D8 FF D9`) | `96 CC 92 07 CD 02 80 CD 01 68 00 C4 04 FF D8 FF D9` |
| STATUS(42, 60, 59, true, "", anchor(10.5, 64, −3, 90)) | `97 CC 90 2A 3C 3B C3 A0 94 CB 40 25 00… CB 40 50 00… CB C0 08 00… CA 42 B4 00 00` |

### ERROR 코드

| code | 의미 |
|---|---|
| 1 | PROTOCOL_MISMATCH (서버가 연결을 끊음) |
| 2 | MALFORMED: MessagePack 오류, 필드 부족, 알 수 없는 target, NaN/Infinity, 잘못된 본 이름/모델 ID, 본 64개 초과 |
| 3 | UNKNOWN_PACKET |
| 4 | UNSUPPORTED_FRAME (Text 프레임) |

패킷 처리 중 모드 쪽에서 예기치 않은 예외가 나도 연결을 끊지 않고 `ERROR(2)`로 답합니다(끊으면 웹이 재연결하면서 같은 패킷, 예를 들어 모델 업로드를 무한히 다시 보냄). 잘못된 `.bbmodel`은 모양과 상관없이(짧은 배열, `null` 원소 등) `MODEL_STATUS(ok=false)`로 보고됩니다.
