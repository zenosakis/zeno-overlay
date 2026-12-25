# Zeno Overlay

무선 장치의 남은 배터리와 Home Assistant 상태를 한눈에 보여주는 Windows용 투명 오버레이입니다. 연결된 장치를 자동으로 찾아 추가하고, 필요한 항목만 골라 표시할 수 있습니다.

## 지원 장치

| 장치 | 방식 | 실제 장치 확인 |
| --- | --- | --- |
| Sony INZONE Buds | USB 동글 HID, 좌·우·케이스 | 확인 |
| Logitech 마우스·키보드·헤드셋 등 | LIGHTSPEED/Unifying 수신기의 HID++ | G502 X만 확인 |
| Flydigi Vader 4 Pro 등 | X 모드는 Space Station 4 서비스, D 모드(`04B4:2412`)는 HID, 20% 단위 | Vader 4 Pro 확인 |
| SteelSeries Arctis, HyperX Cloud, Corsair, Logitech G·ASTRO, Audeze, Jabra, Sennheiser/EPOS 등 무선 헤드셋 | [HeadsetControl](https://github.com/Sapd/HeadsetControl) 4.4.0 동봉, [지원 기종](https://github.com/Sapd/HeadsetControl/tree/4.4.0#supported-devices) | 미확인 |
| Razer, SteelSeries, HyperX, ASUS ROG, Pulsar, VXE/ATK, LAMZU, VGN, Glorious, Attack Shark, G-Wolves, MSI, Cooler Master 등 무선 마우스 | 2.4GHz 수신기 HID, [기종 목록](src/main/providers/wireless-models.js) | 미확인 |
| 표준 HID 배터리 항목을 제공하는 마우스·키보드·패드 | HID 배터리 usage | 미확인 |
| DualSense, DualShock 4 | USB HID, 10% 단위. Bluetooth에서는 다른 앱이 전체 보고서를 켠 경우에만 | 미확인 |
| Bluetooth 이어폰·헤드셋·마우스·키보드·패드 | Windows가 보고하는 배터리 | 미확인 |
| Xbox 무선 컨트롤러 | XInput, 4단계 | 미확인 |
| Home Assistant | 선택한 엔티티의 실시간 상태 | 확인 |

2.4GHz 수신기에는 공통 배터리 규격이 없어 위 목록에 있는 기종만 찾을 수 있습니다. 목록에 없는 기종은 전용 공급자를 추가해야 합니다. `미확인`은 공개된 프로토콜 자료로 구현했지만 실제 장치로 시험하지 않았다는 뜻입니다. 모든 공급자는 배터리 조회 명령만 보내며 장치 설정은 바꾸지 않습니다.

### Flydigi 컨트롤러

평소 쓰는 X 모드(XInput)에서 잔량을 보려면 **Flydigi Space Station 4**가 설치되어 있어야 합니다. 이 모드의 컨트롤러는 유선 Xbox 360 패드로 위장해 Windows에 항상 가득 찬 배터리를 보고하므로, 대신 Space Station 4의 백그라운드 서비스에서 장치 목록만 읽습니다. 서비스는 한 번에 한 프로그램만 받아서 Space Station 창이 열려 있는 동안에는 잔량이 표시되지 않을 수 있습니다. 창을 종료해도 서비스는 계속 실행됩니다. Space Station 3에서는 읽을 수 없습니다. Space Station 서비스는 패드가 **연결되는 순간에만** 잔량을 읽으므로, 그 뒤에 바뀐 값은 패드를 껐다 켜야 반영됩니다. Vader 4 Pro(펌웨어 6.9.3.0)는 X 모드에서 충전 중이어도 충전 상태를 알려주지 않아 잔량만 표시됩니다. D 모드에서는 조회할 때마다 새로 읽습니다.

Space Station 4 없이 보려면 패드의 `FN`과 `A` 버튼을 함께 3초쯤 눌러 D 모드로 바꿉니다(`FN+X`는 X 모드). D 모드에서는 XInput만 지원하는 게임이 패드를 인식하지 못할 수 있습니다. 두 방식 모두 20% 단위입니다. 패드가 충전 상태를 알려주면 잔량 대신 충전 중으로 표시하며, D 모드의 충전 표시는 실제 장치로 확인하지 않았습니다.

## 표시 항목 선택

오버레이의 `⋯ → 표시할 항목 선택` 또는 트레이의 `표시 항목`에서 장치, Home Assistant 엔티티, Home Assistant 영역을 각각 켜고 끕니다. 새로 찾은 장치의 자동 표시와 연결이 끊긴 장치 숨기기도 설정할 수 있습니다. 선택은 모든 표시 모드에 적용되며 최소화 모드의 폭은 항목 수에 맞춰집니다.

## 현재 상태

Windows 11에서 투명/항상 위/클릭 통과 오버레이, 트레이 메뉴, HID 직접 배터리 조회, Home Assistant WebSocket 구독을 구현했습니다.

INZONE Buds는 `VID 054C / PID 0EC2`, Logitech은 `VID 046D / PID C547` 수신기를 대상으로 합니다. INZONE Hub와 G HUB가 실행 중이어도 다른 프로그램의 응답을 자기 응답으로 오인하지 않도록 요청 ID와 응답 프레임을 검증합니다.

## 실행

요구 사항: Windows 11, Node.js 24 이상

```powershell
npm install
npm run tools   # 무선 헤드셋용 HeadsetControl 다운로드(체크섬 검증)
npm start
```

앱은 화면 오른쪽 아래에 나타납니다. 상단의 `☰` 버튼으로 `완전 최소화(배터리 한 줄) → 최소 정보(배터리 + Home Assistant) → 전체 정보` 순서로 전환합니다. `⋯` 메뉴와 트레이 메뉴에서도 세 모드를 직접 선택할 수 있습니다. 투명도는 30–100%로 조절할 수 있으며 표시 모드와 투명도는 재실행 후에도 유지됩니다.

상단의 마름모 버튼 또는 트레이 메뉴에서 클릭 통과를 켜면 게임 입력을 방해하지 않습니다. 클릭 통과 상태에서는 `Ctrl+Shift+O`를 누르거나 트레이 메뉴의 `위치 이동 허용`을 선택하면 즉시 잠금을 해제할 수 있습니다.

미니 모드로 앱을 시작하면 클릭이 뒤로 통과합니다. 실행 중에는 ☰ 버튼으로 표시 모드만 바뀌고 잠금은 유지됩니다. 맨 오른쪽 자물쇠 또는 `Ctrl+Shift+O`로 잠금을 전환하세요.

설치본의 트레이 또는 전체 정보의 `⋯`에서 **Windows 로그인 시 자동 실행**을 켜거나 끌 수 있습니다. 현재 Windows 사용자에게만 적용됩니다. 선택은 설정 파일에 저장되며 등록 항목이 사라지면 앱을 다음에 실행할 때 복구합니다. Windows에서 사용 안 함으로 지정한 항목은 다시 켜지 않습니다.

잠그거나 숨기면 오른쪽의 작은 자물쇠만 클릭할 수 있습니다. 자물쇠를 누르면 오버레이가 표시되고 잠금이 풀립니다. 그 외 영역은 뒤쪽 창으로 클릭이 통과합니다.

전체 정보의 `⋯ → 크기`에서 50~200%를 1%씩 조절합니다. 슬라이더를 놓으면 모든 모드에 적용되며, 기본 버튼은 100%로 복원합니다. 잠금 중에도 트레이의 크기 메뉴를 사용할 수 있습니다. 화면보다 커지면 작업 영역에 맞게 축소됩니다.

잠금을 풀고 네 모서리 중 하나를 드래그하면 비율을 유지하며 크기를 조절할 수 있습니다. 마우스를 놓으면 위치와 배율이 함께 저장됩니다.

## 로컬 자동 업데이트

0.1.13을 한 번 설치하면 같은 PC, 같은 Windows 계정에서 더 높은 버전으로 `npm run dist`를 완료할 때 설치본이 자동으로 업데이트됩니다. 실행 시와 1분마다 확인하며, 자동 설치는 설정 창을 닫고 드래그를 끝낸 뒤 진행합니다. 설치 후 앱이 재시작됩니다. 트레이의 자동 업데이트 체크를 해제하거나 수동 확인 메뉴를 사용할 수 있습니다.

인터넷 배포 서버를 사용하지 않습니다. `%LOCALAPPDATA%\Zeno Overlay Updates`에는 최신 설치 파일과 서명 정보, 빌드용 개인키가 있습니다. 개인키를 공유하거나 삭제하지 마세요. 키가 바뀌면 새 설치 파일을 직접 설치해야 합니다. 이 서명은 앱 자체 업데이트 검증용이며 Windows 코드 서명과 별개입니다.

## Home Assistant 설정

오버레이의 `⋯ → Home Assistant 설정` 또는 트레이 메뉴의 `Home Assistant 설정`을 선택합니다. 서버 주소와 장기 액세스 토큰을 입력한 뒤 연결하면 엔티티 목록을 검색하고 체크박스로 표시할 항목을 고를 수 있습니다. 대시보드 경로가 포함된 주소도 서버 주소로 자동 정리됩니다. 설정 파일은 `%APPDATA%\zeno-overlay\config.json`에 저장됩니다.

```json
{
  "overlay": {
    "locked": false,
    "viewMode": "full",
    "opacity": 0.96,
    "position": "bottom-right",
    "refreshSeconds": 30
  },
  "homeAssistant": {
    "url": "http://homeassistant.local:8123",
    "token": "HOME_ASSISTANT_LONG_LIVED_ACCESS_TOKEN",
    "entities": [
      {
        "entityId": "sensor.living_room_temperature",
        "label": "거실 온도",
        "icon": "temperature",
        "unit": "°C"
      },
      {
        "entityId": "sensor.living_room_humidity",
        "label": "거실 습도",
        "icon": "humidity",
        "unit": "%"
      }
    ]
  }
}
```

Home Assistant 프로필의 보안 설정에서 장기 액세스 토큰을 만들 수 있습니다. 저장한 선택은 오버레이에 즉시 반영됩니다. 토큰은 현재 사용자 프로필 아래에 평문으로 저장되므로 설정 파일을 공유하거나 저장소에 커밋하지 마세요.

지원 아이콘 값은 `temperature`, `humidity`, `power`, `home`입니다. 그 외 값은 기본 홈 아이콘으로 표시됩니다.

## 패키징

```powershell
npm run dist
```

생성된 설치 파일은 `dist` 폴더에 놓입니다. 현재 코드 서명은 구성되어 있지 않아 배포 시 Windows SmartScreen 경고가 나타날 수 있습니다.

## 알려진 제한

- Logitech Bolt 수신기와 수신기 없이 유선으로 연결한 장치는 지원하지 않습니다.
- INZONE Buds 조회 실패 시 잔량을 비우고, 한쪽만 연결되면 해당 이어버드의 잔량만 표시합니다. Logitech 장치가 절전으로 응답하지 않으면 마지막 값을 흐리게 표시하고, 그 밖의 장치는 연결이 끊기면 잔량을 비웁니다.
- 오버레이를 끌어 놓으면 위치가 자동 저장됩니다. 화면을 벗어날 경우 현재 작업 영역 안으로 조정됩니다.
- 배터리 프로토콜은 제조사 공개 SDK가 아닌 장치가 실제로 사용하는 HID 프로토콜 기반입니다.

## 구조

```text
src/main/main.js                 Electron 창, 트레이, 폴링 조정
src/main/devices.js              장치 자동 추가와 표시 항목 선택
src/main/providers/index.js      장치 공급자 목록
src/main/providers/inzone.js     INZONE Buds HID 프로토콜
src/main/providers/logitech.js   Logitech 수신기/HID++ 프로토콜
src/main/providers/flydigi.js    Flydigi D 모드 HID 프로토콜
src/main/providers/flydigi-station.js  Flydigi X 모드(Space Station 4 서비스)
src/main/providers/windows.js    Bluetooth 배터리와 XInput
src/main/providers/home-assistant.js
src/renderer/                    오버레이 UI
test/                            프로토콜 파서 회귀 테스트
```

새 장치를 지원하려면 장치 목록을 반환하는 비동기 함수를 `src/main/providers/`에 만들고 `index.js`의 `readers`에 등록하세요. 화면과 설정은 자동으로 반영됩니다.
