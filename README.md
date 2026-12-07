<div align="center">

<img src="docs/screens/iboshow-wordmark.png" alt="이보쇼" width="250">
<br>
<img src="docs/screens/goraeit.png" alt="돋보기를 든 이보쇼 캐릭터 고래잇" width="135">

**손에 든 상품을 비추고, 내 장보기에 맞는 선택을 묻는 AI 쇼핑 도우미**

신세계 Future & Dream Academy 2기 · 부산대 6조 HYPE4 · **리테일 산업 프로젝트 팀 우수상**

[시연 영상](#시연-영상) · [주요 기능](#주요-기능) · [기술 구성](#기술-구성) · [실행 방법](#실행-방법)

</div>

---

## 서비스 소개

“이 링귀니에는 어떤 소스가 어울릴까?” 매장에서 상품명을 알아도 오늘 만들 요리에 맞는지 판단하려면 포장과 후기, 다른 상품을 오가게 됩니다. **이보쇼**는 이마트 앱 안에서 이런 질문을 해결하자는 팀 제안입니다. Android와 웹 시제품에서 상품을 찾고, 고른 상품에 대해 묻고, 마음에 드는 추천을 쇼핑메모에 담는 흐름을 구현했습니다.

설문 응답 150건 중 최근 3개월 내 대형마트를 방문한 사람은 137명이었습니다. 그중 **110명(80.3%)**이 장보기에 어려움을 겪었고, 어려움을 겪은 사람 중 **57명(51.8%)**은 정보를 찾아본 뒤에도 구매를 결정하기 어려웠다고 답했습니다. 팀은 고객이 이미 고른 상품과 조건을 다음 질문까지 이어 가는 데 집중했습니다.

## 시연 영상

| [이보쇼 시연영상 1](https://www.youtube.com/watch?v=qRuGZV1UTI0) | [이보쇼 시연영상 2](https://youtu.be/fvl-7S2ntVY) |
| :---: | :---: |
| [![YouTube에서 이보쇼 시연영상 1 재생](https://i.ytimg.com/vi/qRuGZV1UTI0/hqdefault.jpg)](https://www.youtube.com/watch?v=qRuGZV1UTI0) | [![YouTube에서 이보쇼 시연영상 2 재생](https://i.ytimg.com/vi/fvl-7S2ntVY/hqdefault.jpg)](https://youtu.be/fvl-7S2ntVY) |

## 주요 기능

2026년 11월 25일 용인 최종 발표본에 사용한 앱 화면입니다. 이미지를 누르면 크게 볼 수 있습니다.

| 홈에서 질문 시작 | 매장에서 바코드로 상품 찾기 |
| :---: | :---: |
| <a href="docs/screens/app-home.png"><img src="docs/screens/app-home.png" width="240" alt="이보쇼 홈의 질문 입력창, 음성·카메라 버튼과 추천 질문 카드"></a> | <a href="docs/screens/barcode-camera.jpg"><img src="docs/screens/barcode-camera.jpg" width="240" alt="매장에서 링귀니 포장의 바코드를 비추는 이보쇼 카메라 화면"></a> |
| 전단 할인상품이나 레시피 카드를 고르거나, 궁금한 내용을 직접 입력해 대화를 시작합니다. | 포장에 인쇄된 바코드를 비춰 상품을 찾습니다. 그 상품에 대해 바로 물어볼 수 있습니다. |

| 조건을 바꿔 이어 묻기 | 추천 질문으로 비교 이어가기 |
| :---: | :---: |
| <a href="docs/screens/pasta-recommendation.png"><img src="docs/screens/pasta-recommendation.png" width="240" alt="링귀니에 어울릴 소스로 나폴리탄을 추천받고 아라비아따도 골라 달라고 요청한 대화"></a> | <a href="docs/screens/follow-up-question.png"><img src="docs/screens/follow-up-question.png" width="240" alt="아라비아따 추천 카드 아래에서 ‘다른 선택지도 비교해 줘’를 골라 입력창에 띄운 화면"></a> |
| 링귀니에 곁들일 소스를 물으면 상품 카드와 추천 이유가 함께 나옵니다. 같은 대화에서 아라비아따를 요청하면 새 조건에 맞는 카드를 보여 줍니다. | 답변 아래에서 추천 이유를 묻거나 다른 선택지를 비교하는 질문을 고를 수 있습니다. 선택한 문장은 입력창에서 확인하고 보냅니다. |

추천 카드에서 상품 상세를 열었다 돌아오면 대화와 추천 목록이 이어집니다. 살 상품은 쇼핑메모에 담아 수량을 조정할 수 있습니다.

## 팀 소개

**HYPE4** · 신세계 FNDA 2기 부산대 6조 · 2026.10.21–11.13 프로젝트 진행, 11.25 용인 최종 발표본 공유

| 팀원 | 역할 |
| --- | --- |
| 이재호 | 팀장 · 발표 · 프로토타입 구현 |
| 이다은 | 브랜딩 |
| 이재연 | UX/UI 기획 · 디자인 |
| 이예진 | 문서 · 시장조사 · AI 영상 제작 |
| 하태민 | 고객 조사 · 인사이트 도출 · 기획 |

이재호는 고객 설문 분석에 참여했고, 추천 카드에서 상품 상세를 확인한 뒤 돌아와도 추천 목록이 남도록 구현하고 실제 휴대폰에서 점검했습니다.

## 기술 구성

| 구성 | 기술과 역할 |
| --- | --- |
| Android 앱 | Kotlin · Android WebView. 단말에서 공통 검색 엔진을 실행하고 상품 선택과 쇼핑메모 상태를 관리합니다. |
| 상품 검색 | JavaScript. 상품명·별칭·규격을 해석하는 검색 규칙을 서버와 앱에서 공유합니다. |
| 대화 서버 | Node.js · WebSocket. 선택 상품과 대화 맥락을 받아 상품 조회, 연관 추천, 메모 동작을 연결합니다. |
| 웹 시제품 | HTML · CSS · JavaScript. 상품 상세와 대화를 오가고, 담은 상품을 브라우저에 보관합니다. |

## 저장소 안내

| 위치 | 살펴볼 내용 |
| --- | --- |
| [Android 앱](emart-android/README.md) | 오프라인 앱 빌드, 점포별 상품 검색과 메모, 원 시제품의 카메라·음성 상태 처리 코드 |
| [상품 검색 엔진](emart-backend/src/search-engine.mjs) · [검색 의도 해석](emart-backend/src/search-intent.mjs) | 검색어에서 상품 종류와 수량·규격 조건을 찾아 결과를 정렬하는 과정 |
| [대화 세션](emart-backend/src/assistant.mjs) · [쇼핑메모](emart-backend/src/memo-actions.mjs) | 선택한 상품을 유지하며 추천하고, 사용자가 확인한 상품을 메모에 담는 과정 |
| [공개 시연 서버](emart-backend/src/portfolio.mjs) · [웹 화면](emart-backend/src/web-demo/app.js) | API 키 없이 실행하는 웹 시연과 브라우저 화면 |
| [발표본 앱 화면](docs/screens/) | 최종 발표에 사용한 홈·바코드·추천 대화·후속 질문 캡처와 브랜드 이미지 |

## 실행 방법

이 저장소에서는 예제 상품 8종과 미리 작성한 추천 조합으로 검색부터 메모까지 체험할 수 있습니다.

**웹 시연** · Node.js 22.9 이상에서 실행합니다.

```sh
cd emart-backend
npm ci
npm start
```

브라우저에서 `http://127.0.0.1:8080/demo/`를 열고 **우유 검색 → 이 상품 질문하기 → “같이 먹을 상품을 추천해줘” → 시리얼 상세 → 쇼핑메모에 담기** 순서로 이용해 보세요. 같은 폴더에서 `npm test`로 검색·추천·메모 테스트를 실행할 수 있습니다.

**Android 시연** · Android Studio에서 `emart-android`를 엽니다. SDK 설정과 빌드 명령은 [Android 실행 안내](emart-android/README.md)에 있습니다.
