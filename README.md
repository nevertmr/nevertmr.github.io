# nevertmr.github.io

공유 링크를 열면 게이트웨이가 리버스 프록시와 원본 사이트를 확인한 뒤 목적지로 이동한다. 메인은 지구본과 위성 궤도를 보여주며 공개 서비스 목록은 제공하지 않는다.

## 연결 방식

GitHub Pages의 공통 `404.html`이 `/<name>` 또는 `/<name>/`를 처리한다. 감시기는 해당 이름을 단일 DNS 레이블로 검증한 뒤 `https://<name>.nevertmr.synology.me/`에 접속한다. 게이트웨이에 각 서비스를 미리 등록할 필요는 없다. 프록시가 응답하고 원본 페이지 확인에 성공하면 연결 화면에서 체크 표시 후 이동한다. 기본 DSM 페이지가 돌아오거나 프록시 또는 원본 사이트에 연결할 수 없으면 해당 단계와 재시도 버튼을 표시한다. 결과는 외부에서 관측한 접속 상태를 나타낸다.

## 로컬 미리보기

Node.js 22 이상에서 `npm run preview`를 실행하고 [게이트웨이](http://127.0.0.1:4187/)를 연다. 로컬 서버가 직접 검사하며 메일을 발송하지 않는다. 공유 링크에 `?demo=up`, `?demo=unrouted`, `?demo=edge-down`, `?demo=down`을 붙이면 상태별 디자인을 확인할 수 있다. `npm test`는 검사와 알림 로직을 검증한다.

## 운영 배포

1. `node scripts/build.mjs --monitor-only`로 만든 `generated/Code.gs`와 매니페스트를 Google Apps Script 프로젝트에 넣고, 소유자로 실행되며 비로그인 방문자도 호출할 수 있는 웹 앱으로 배포한다.
2. GitHub Actions 변수 `MONITOR_URL`에 배포된 웹 앱의 HTTPS `/exec` 주소를 설정한다. Pages 설정에서 GitHub Actions를 선택하고 `Publish gateway to Pages`를 실행한다. 공개 산출물은 `dist/`에 생성된다.
3. 지정한 사이트를 매일 점검하고 장애 메일을 받으려면 Apps Script 속성에 `ROUTES_JSON`(이름별 HTTPS 주소 `url`과 정상 페이지 문자열 `marker`), `ALERT_TO`, `MONITOR_SECRET`을 설정한다. 감시기의 `authorizeMonitor`를 실행해 권한을 승인하고 Actions Secrets에도 같은 `ROUTES_JSON`과 `MONITOR_SECRET`을 등록한다. 예약 점검은 09:17 KST에 실행된다.

지구본은 three.js 예제의 [주간 지구 표면](https://raw.githubusercontent.com/mrdoob/three.js/r160/examples/textures/planets/earth_atmos_2048.jpg)과 [야간 조명](https://threejs.org/examples/textures/planets/earth_lights_2048.png)을 사용한다.
