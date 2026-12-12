# Phase 4 설계: 가상 카메라 FBO 스트리밍 · F9 구도 스냅샷 · `.mcstudio` 프로젝트

이 문서는 **코드보다 먼저** 정한 설계입니다. 핵심은 "마인크래프트 렌더 파이프라인 안 어디에서, 어떤 상태를 바꿨다가
어떻게 되돌리는가"와 "어느 스레드가 무엇을 하는가"입니다. 프로토콜 바이트는 [`protocol.md`](protocol.md)(v4)가 정본입니다.

## 1. 원칙

- Java는 **오프스크린 FBO 렌더/캡처와 전송만** 합니다. 카메라 경로(베지어), 키프레임 보간, 구도 편집은 전부 웹에서 하고,
  모드는 웹이 샘플링한 "지금 이 순간의 카메라 포즈" 하나(`SET_VIRTUAL_CAMERA`)만 받습니다. (CLAUDE.md 핵심 규칙)
- 스트리밍은 **구독자가 있을 때만** 돕니다(`CAMERA_STREAM on`). PIP를 닫으면 FBO·PBO가 해제되고 비용이 0입니다.
- 640×360, 24fps, JPEG 75%. 렌더 스레드는 **절대 기다리지 않습니다**(GPU 동기화·인코딩·소켓 쓰기 모두 비동기, 밀리면 버림).
- 셰이더 모드처럼 안전하게 두 번째 월드 렌더를 할 수 없는 환경에서는 **크래시 대신 미러 모드**로 내려갑니다.

## 2. 캡처 Hook 위치 (NeoForge 21.1.268 / MC 1.21.1)

`Minecraft.runTick` 한 프레임의 순서와 Hook 위치입니다.

```
runTick
 ├─ tick() × n                       ← 게임 틱 (사운드 리스너·hitResult 사용)
 ├─ mainRenderTarget.bindWrite(true)
 ├─ RenderFrameEvent.Pre  ◀──────── ① WORLD 캡처: 가상 카메라로 월드를 우리 FBO에 렌더 + PBO 읽기 시작
 ├─ GameRenderer.render
 │   └─ renderLevel (메인 카메라)
 │       ├─ LevelRenderer.renderLevel   (Iris/Sodium이 여기를 감쌈)
 │       └─ RenderLevelStageEvent.AFTER_LEVEL ◀── ② MIRROR 캡처: 메인 화면(월드만, GUI 전)을 FBO로 축소 복사
 │   └─ GUI
 ├─ RenderFrameEvent.Post ◀──────── ③ PBO 폴링: GPU가 끝낸 프레임만 map → 버퍼 복사 → 인코더 스레드로
 └─ blitToScreen / swap
```

### ① 왜 `RenderFrameEvent.Pre`인가 (WORLD 모드)

| 후보 | 문제 |
|---|---|
| `RenderLevelStageEvent`(월드 렌더 도중) | `LevelRenderer`가 렌더 중인 상태(청크 목록, 프러스텀, 버퍼 소스)에서 재진입 → 상태 오염·크래시 |
| `RenderFrameEvent.Post`(프레임 끝) | 동작은 하지만, 우리가 바꾼 카메라·`hitResult`·프러스텀이 **다음 틱까지 남아** 사운드 리스너/상호작용 대상이 흔들림 |
| **`RenderFrameEvent.Pre`** | 메인 렌더 **직전**이라 우리가 건드린 상태를 메인 패스가 곧바로 전부 다시 계산함. 메인 타깃은 곧 `clear`되므로 다른 모드가 실수로 메인 타깃에 그린 것도 화면에 남지 않음 |

Pre에서 월드를 한 번 더 그리는 절차(`VirtualCameraCapture.renderWorld`)와 **반드시 복구하는 상태**:

| 바꾸는 것 | 방법 | 복구 |
|---|---|---|
| 메인 렌더 타깃 | Mixin `@Mutable @Accessor`로 `Minecraft.mainRenderTarget`을 우리 `TextureTarget`으로 교체. 월드 렌더 중 누가 `getMainRenderTarget().bindWrite()`를 불러도 우리 FBO에 그려짐 | 원래 타깃으로 되돌리고 `bindWrite(true)` |
| 투영 비율 | `GameRenderer.getProjectionMatrix`가 창 크기를 읽으므로 `Window.setWidth/Height(640, 360)` (바닐라 파노라마 캡처와 같은 방법) | 원래 크기 |
| 카메라 위치/회전/roll | Mixin `Camera.setup` TAIL에서 가상 포즈로 덮어씀 + `detached = true`(플레이어 본인도 보이게) | 끝난 뒤 `camera.setup(...)`을 원래 엔티티로 다시 호출 |
| FOV | `ViewportEvent.ComputeFov`(LOWEST)에서 캡처 중일 때만 덮어씀 | 플래그 해제 |
| 손/블록 외곽선 | `setRenderHand(false)`, `setRenderBlockOutline(false)` | `true` |
| `mc.hitResult`, `crosshairPickEntity` | `renderLevel`의 `pick()`이 덮어쓰므로 저장 | 저장값 복원 |
| 투영/모델뷰 행렬 | `RenderSystem.backupProjectionMatrix()`, modelView `pushMatrix` | `restore`, `popMatrix` |
| 청크 가시성 | 아래 "청크 오클루전" 참고 | `prevCamRotX = NaN` → 메인 패스가 자기 프러스텀으로 다시 계산 |
| 엔티티 외곽선(발광) | Mixin `shouldShowEntityOutlines()` → 캡처 중 `false`. 외곽선 PostChain은 원래 메인 타깃에 합성되기 때문 | 플래그 해제 |

**청크 오클루전 문제:** 바닐라 `SectionOcclusionGraph`는 카메라가 8블록 셀을 넘으면 전체 그래프를 **비동기로** 다시 만들고,
그 작업이 `mainCamera` 객체를 백그라운드 스레드에서 읽습니다. 프레임마다 두 카메라를 번갈아 쓰면 그래프가 계속 무효화되고
메인 화면이 가상 카메라 기준 그래프를 쓰게 되어 청크가 깜빡입니다. 그래서 캡처 중에는 Mixin으로 `LevelRenderer.setupRender`를
대신해 **그래프를 무효화·갱신하지 않고**, 메인 카메라가 만든 현재 그래프에 가상 카메라 프러스텀만 적용(`applyFrustum`)합니다.
대가: 플레이어 위치에서 오클루전으로 가려진 구역(예: 플레이어는 지상, 카메라는 동굴 안)은 가상 카메라에서도 비어 보일 수 있습니다.
(Sodium/Embeddium은 `setupRender`를 자체 구현으로 바꾸고 카메라가 바뀌면 동기적으로 다시 계산하므로 이 Mixin은 그대로 통과시킵니다.)

### ② MIRROR 모드 (`RenderLevelStageEvent.AFTER_LEVEL`)

다음 경우에는 두 번째 월드 렌더를 하지 않고 **메인 화면을 16:9로 잘라 640×360으로 축소 복사**(`glBlitFramebuffer`, LINEAR)합니다.

| 상황 | 이유 | mode 값 |
|---|---|---|
| 웹이 가상 카메라를 켜지 않음 | 플레이어 시점 미리보기 | `1` MIRROR |
| Iris 셰이더팩 사용 중 (`IrisApi.isShaderPackInUse()`, 리플렉션) | Iris는 G-buffer·그림자 패스·프레임 카운터를 메인 타깃/창 크기에 묶어 두므로 재진입 렌더가 안전하지 않음 | `2` MIRROR_SHADER |
| 그래픽 "Fabulous" (`Minecraft.useShaderTransparency()`) | 반투명 PostChain이 원래 메인 타깃에 합성되어 가상 화면에서 물·유리·구름이 빠짐 | `3` MIRROR_FABULOUS |
| WORLD 렌더 중 예외 발생 | 호환되지 않는 모드가 있다는 뜻. 로그 1회 남기고 이번 세션은 미러로 고정 | `4` MIRROR_FALLBACK |

AFTER_LEVEL은 Iris의 최종 합성 이후, 손·GUI 이전이므로 셰이더가 적용된 월드만 복사됩니다.
우리 WORLD 패스 안에서도 AFTER_LEVEL이 발생하므로 캡처 중에는 무시합니다.

## 3. 스레드 분리

```
[렌더 스레드]                       [GPU]                 [mcsb-cam-encoder]         [Netty worker]
 Pre/AFTER_LEVEL: FBO 렌더/복사
 glReadPixels → PBO[i] (비동기) ──▶ DMA 복사
 glFenceSync
 ...다음 프레임들...
 Post: glClientWaitSync(fence, 0)    (타임아웃 0 = 폴링, 대기 없음)
   신호됨 → map → 풀 버퍼로 memcpy(921,600B)
   → FrameStreamer.offer() ──────────────────────────▶ 행 뒤집기 + RGBA→BGR
                                                        JPEG q=0.75 (ImageIO)
                                                        ──▶ VIDEO_FRAME 패킷 ─▶ 구독 채널마다 isWritable()이면 write
```

- **렌더 스레드:** GL 호출만. PBO 2개 링 + 펜스 폴링이라 `glReadPixels`가 GPU 파이프라인을 멈추지 않습니다.
  펜스가 아직이면 이번 프레임은 그냥 넘어가고 다음 프레임에 다시 봅니다. 두 PBO가 모두 사용 중이면 그 캡처는 건너뜁니다.
- **인코더 스레드:** 데몬 스레드 1개(`mcsb-cam-encoder`, 낮은 우선순위). `ImageWriter`/`BufferedImage`를 재사용합니다.
  **latest-wins**: 대기 슬롯은 1칸이라 인코딩이 밀리면 이전 대기 프레임을 버리고 최신 프레임만 인코딩합니다.
  복사용 직접 버퍼는 3개 풀(채우는 중 / 대기 / 인코딩 중)이라 메모리가 늘지 않습니다. 풀이 비면 렌더 스레드는 그 프레임을 버립니다.
- **Netty:** 한 번 인코딩한 패킷을 구독 채널에 공유합니다. 채널 쓰기 버퍼 워터마크(256 KiB/1 MiB)를 넘은 느린 클라이언트에는 그 프레임을 보내지 않습니다.
- **페이싱:** `StreamPacer`(24fps 고정 간격, 밀리면 따라잡지 않고 현재부터 다시 시작). 게임 FPS가 24보다 낮으면 게임 FPS를 따릅니다.
- **상태 공유:** 가상 카메라 포즈는 Netty 스레드가 `BridgeState`에 불변 레코드로 `volatile` 교체, 렌더 스레드가 읽기만 합니다.

## 4. 프로토콜 v4 요약

| 방향 | ID | 이름 | 내용 |
|---|---|---|---|
| C2S | `0x15` | CAMERA_STREAM | `[0x15, enabled]` 이 연결이 영상을 받을지 |
| C2S | `0x16` | SET_VIRTUAL_CAMERA | `[0x16, active, x, y, z, yaw, pitch, roll, fov]` 웹이 샘플링한 현재 카메라 (최대 60Hz) |
| S2C | `0x92` | VIDEO_FRAME | `[0x92, frameId, width, height, mode, jpeg:bin]` |
| S2C | `0x93` | CAMERA_SNAPSHOT | `[0x93, x, y, z, yaw, pitch, roll, fov]` F9를 누른 순간의 메인 카메라 |
| S2C | `0x90` | STATUS (+필드) | 끝에 `anchor: nil \| [x, y, z, bodyYaw]` 추가(선택된 엔티티 위치) |

좌표는 마인크래프트 월드 좌표(블록, float64), 각도는 도, `yaw`/`pitch`는 바닐라 `Camera`와 같은 정의(yaw 0 = 남쪽(+Z), pitch + = 아래), FOV는 수직 화각(도)입니다.

## 5. F9 구도 스냅샷

- `RegisterKeyMappingsEvent`로 `F9` 키 매핑(컨트롤 설정에서 변경 가능). `ClientTickEvent.Post`에서 `consumeClick()`.
- 값: `gameRenderer.getMainCamera()`의 위치·yaw·pitch·roll(3인칭이면 3인칭 카메라 위치), FOV는 직전 메인 패스의
  `ComputeFov` 결과(속도/물속 FOV 효과 포함). 액션바에 "카메라 키 전송"을 띄움. 대시보드가 없으면 "대시보드 미연결".
- 웹은 받는 즉시 **현재 플레이헤드 프레임**에 카메라 키를 넣습니다(같은 프레임이면 교체).

## 6. 웹: 카메라 트랙과 베지어 경로

- `web/src/timeline/camera.ts`(순수 로직): 카메라 키 = 프레임 + 포즈 + 보간(`linear`/`bezier` 타이밍 곡선, 본 키와 동일).
- **공간 경로:** 키 위치를 지나는 3차 베지어. 구간 `i`의 제어점은 Catmull-Rom 접선
  `C1 = P_i + (P_{i+1} − P_{i−1})/6`, `C2 = P_{i+1} − (P_{i+2} − P_i)/6`. 양 끝 바깥의 이웃은 직선 연장(`P_{−1} = 2·P_0 − P_1`)으로
  만들어 시작·끝 구간도 일정한 속도가 됩니다(타이밍은 키 보간이 담당). `smooth=false`면 직선.
- **타이밍:** 구간 진행률을 키의 보간(선형 또는 cubic-bezier 이징)으로 바꾼 뒤 그 값으로 경로를 샘플링.
- **회전:** yaw는 이웃 키와의 차이를 ±180°로 펼쳐(unwrap) 짧은 쪽으로, pitch/roll/FOV는 선형(같은 진행률).
- 재생/스크러빙 시 샘플링한 포즈를 `SET_VIRTUAL_CAMERA`로 보냄(변할 때만, 60Hz 상한). "가상 카메라 사용"을 끄면 `active=false` → 미러.
- **3D 표시:** Three.js 뷰포트는 모델(액터) 기준 공간입니다. STATUS의 `anchor`(액터 월드 위치, bodyYaw)로
  `local = Ry(−(180° − bodyYaw)) · (world − anchor)`를 적용해, 모드 렌더러(`Ry(180° − bodyYaw)`)와 같은 방향으로 경로·카메라를 그립니다.
  anchor가 없으면 첫 카메라 키를 원점으로 씁니다. 카메라 회전은 MC `Camera`와 같은 `Euler('YXZ', −pitch, π − yaw, −roll)`.
- **PIP:** 뷰포트 우상단 320×180 캔버스. `createImageBitmap`으로 JPEG를 디코딩하고, 디코딩 중 도착한 프레임은 최신 1개만 유지.

## 7. `.mcstudio` 프로젝트 파일

**ZIP 컨테이너**(웹 표준 `CompressionStream('deflate-raw')`, 미지원 시 STORE). 일반 압축 프로그램으로 열 수 있습니다.

```
project.json              형식/버전, 씬 설정, 타임라인(본 트랙), 카메라 트랙, 수동 포즈
models/<id>.bbmodel       업로드했던 원본 파일 그대로 (Blockbench로 바로 열 수 있음)
```

- 원본 `.bbmodel` 바이트를 그대로 넣으므로 불러온 뒤 모드에 다시 `UPLOAD_MODEL` 할 때 처음과 같은 파일이 갑니다.
- `project.json`의 `format: "mcstudio-project"`, `version: 1`. 불러올 때 모든 필드를 검증하고(숫자 유한성, 본 이름, 프레임 범위),
  더 높은 버전·누락된 모델 파일·손상된 ZIP은 구체적인 오류 메시지로 거부합니다.
- 불러오기 순서: ZIP 해제 → 검증 → `.bbmodel` 파싱 → 상태 교체 → (연결돼 있으면) `UPLOAD_MODEL` → `SET_MODEL` → `RESET_POSE` → 포즈 재전송.

## 8. 검증 계획과 한계

- JUnit: 새 패킷 골든 벡터(Java/TS 동일 바이트), JPEG 인코더(행 뒤집기·색), latest-wins 스트리머, 페이서, 서버 구독 필터.
- standalone 브릿지: 가짜 640×360 프레임을 **같은 인코더/스트리머 경로**로 24fps 송출, stdin `snap`으로 F9 스냅샷 흉내.
- vitest: 카메라 샘플링/경로/yaw unwrap/좌표 변환, ZIP·프로젝트 왕복/오류. Playwright: PIP 수신, 스냅샷 → 키, 저장/불러오기.
- **GUI가 없는 이 환경에서는 실제 게임 안 FBO 렌더를 실행할 수 없습니다.** Mixin 대상·GL 호출은 컴파일과 소스 대조로만 확인했으며,
  사용자 PC에서 바닐라 / Sodium / Iris(셰이더 on·off) / Fabulous 조합을 확인해야 합니다.
