# `.bbmodel` 좌표 변환 규칙

Java(`mod/.../client/bbmodel/`)와 TypeScript(`web/src/bbmodel/`) 구현이 지켜야 하는 규칙입니다.
두 구현은 `docs/fixtures/arm_rig.bbmodel`과 같은 기준 숫자로 검증합니다
(`BbModelGoldenTest.java`, `bbmodel.test.ts`). 기준 숫자는 `Rz·Ry·Rx` 행렬로 독립 계산했습니다.
규칙을 바꾸면 양쪽 코드, 이 문서, 골든 값을 함께 바꾸세요.

## 축과 단위

- 단위는 픽셀(1/16 블록), Y-up, **오른손계**입니다. +X는 동, +Z는 남이고 모델 정면은 north(−Z)입니다.
- Blockbench, 마인크래프트 모델 공간, Three.js가 모두 오른손계 Y-up이라 **축 교환이나 부호 반전이 없습니다.**
  Three.js 씬 단위는 블록이므로 루트에 `scale = 1/16`만 적용합니다.
- 모드는 엔티티 앞이 모델 north가 되도록 `Y회전(180° − bodyYaw)`를 적용한 뒤 `1/16`을 곱합니다.
- `model_format = java_block`은 0..16 범위로 작성되므로 `translate(−8, 0, −8)`(픽셀)을 적용합니다. 웹도 같습니다.

## 행렬 (`o` = pivot/origin, `p` = 포즈 위치)

| 대상 | 행렬 |
|---|---|
| 본(그룹) | `T(o + p) · R(rest) · R(pose) · S · T(−o)` |
| 큐브 | `T(o) · R(rot) · T(−o)` |
| 회전 `R(x,y,z)` | `Rz · Ry · Rx`, 각도는 도 (Java `rotateZYX`, Three `Euler 'ZYX'`) |

- 포즈 회전은 레스트 회전 **안쪽**에 곱합니다 (`q = q_rest · q_pose`). 스케일은 pivot 기준입니다.
- `origin`은 부모와 무관한 절대 좌표입니다. Java는 `T(o)…T(−o)`로 같은 좌표계를 유지하고,
  Three.js는 본을 `position = o − o_parent`로 중첩해 같은 월드 행렬을 만듭니다.
- 같은 이름의 본은 모두 같은 포즈를 따릅니다. 이름 없는 최상위 그룹은 변환이 없고, 포즈를 줄 수 없습니다.
- 포즈할 수 있는 이름은 `[A-Za-z0-9_.-]{1,64}`입니다. 다른 이름의 본은 웹 Outliner에서 비활성입니다.

## 큐브와 UV

- 정점 범위는 `[min(from, to) − inflate, max(from, to) + inflate]`입니다.
- 면 순서는 `north, east, south, west, up, down`입니다. `texture`가 null이거나 없는 텍스처를 가리키는 면은 그리지 않습니다.
- 면의 꼭짓점 순서는 바깥에서 본 **좌상 → 우상 → 우하 → 좌하**입니다 (표는 `BbMesh.java`와 `mesh.ts`가 같습니다).
- UV는 텍스처 좌상단이 원점인 픽셀 좌표입니다. `u / uv_width`, `v / uv_height`로 정규화합니다.
  Three.js 텍스처는 `flipY = false`로 두어 v를 뒤집지 않습니다.
- `rotation`은 90° 단위이고 UV를 시계방향으로 돌립니다. 꼭짓점 `i`는 UV 모서리 `(i − rotation/90) mod 4`를 씁니다.
- 면에 `uv`가 없고 `box_uv`가 켜져 있으면 `uv_offset (u, v)`와 크기 `(w, h, d)`로 계산합니다.
  east `[u, v+d, u+d, v+d+h]`, north `[u+d, v+d, u+d+w, v+d+h]`, west `[u+d+w, v+d, u+2d+w, v+d+h]`,
  south `[u+2d+w, v+d, u+2d+2w, v+d+h]`, up `[u+d, v, u+d+w, v+d]`, down `[u+d+w, v, u+d+2w, v+d]`.

## 지원 범위

큐브, outliner 그룹 트리(Blockbench 4의 인라인 그룹과 5의 최상위 `groups`), 내장 Base64 PNG 텍스처만 읽습니다.

모드 쪽 로딩(`BbModelLibrary`): 파일 읽기·파싱·메쉬 굽기·PNG 디코드(`DecodedImage`, stb_image)는 백그라운드 스레드에서 합니다. GPU 업로드는 `GlTextureWorker`가 게임 창과 객체를 공유하는 숨은 창(GL 컨텍스트)을 타이틀 화면에서 미리 만들어(타이틀 화면을 건너뛰면 첫 모델 로드 때) 전용 스레드에서 `glTexImage2D`(할당+복사) 후 펜스를 걸고, 렌더 스레드는 `glClientWaitSync(timeout 0)`로 완료만 확인해 `TextureManager`에 등록합니다. 공유 컨텍스트를 못 만들면 렌더 스레드에서 프레임당 약 2 ms 예산으로 저장 공간을 잡고 행 단위 띠(최대 256K 픽셀)로 `glTexSubImage2D` 합니다. 어느 경로든 다 올라간 뒤에 등록하고 CPU 쪽 픽셀은 해제합니다. 버전마다 텍스처 위치가 달라(`mcstudio_bridge:bbmodel/<id>/<세대>/<번호>`) 새 버전이 다 올라갈 때까지 이전 버전이 온전히 보입니다. 64 KiB보다 큰 PNG도 읽습니다.
메쉬, 로케이터, 애니메이션, `visibility: false` 항목은 무시합니다.
