# 이보쇼 Android · 공개 오프라인 시연판

리테일 상품 탐색 시제품의 실제 검색·상태 관리 코드를 공개용으로 분리한 Android 앱입니다. **직접 구성한 가상 상품 8개와 예제 점포 3개**만 사용합니다. 실제 기업의 공식 앱, 제휴 서비스 또는 실제 판매 정보가 아닙니다.

## 실행

필요 환경: JDK 17, Android SDK 35 / Build Tools 35.0.0, Node.js 20 이상, Android 8.0 이상 단말 또는 에뮬레이터. Android Studio에서 이 폴더를 열고 SDK 위치를 설정해도 됩니다. SDK는 `ANDROID_HOME` 또는 개인 `local.properties`의 `sdk.dir`로 지정합니다. `local.properties`는 공개 저장소에서 제외됩니다.

저장소 루트의 `emart-backend`와 이 폴더를 함께 내려받아야 합니다. 앱 빌드가 백엔드의 순수 검색 모듈을 JavaScript 자산으로 묶으며 **백엔드 서버를 실행할 필요는 없습니다**.

```powershell
cd emart-android
.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
.\gradlew.bat :app:installDebug
```

macOS/Linux에서는 `bash gradlew`를 사용합니다. 최초 빌드에는 Gradle·Maven 의존성을 받기 위한 인터넷이 필요합니다. 앱 자체에는 네트워크·카메라·마이크 권한이 없습니다. `app/build/outputs/apk/debug/app-debug.apk`를 단말에 설치할 수 있습니다. 공개 저장소에는 APK나 서명키를 포함하지 않습니다.

Windows/JDK 17에서 한글 체크아웃 경로 때문에 Gradle 테스트 실행기의 `ClassNotFoundException`이 발생하면 영문 경로에 체크아웃해 실행합니다. 컴파일 성공과 테스트 실행 성공은 별도로 확인합니다.

## 2분 시연

1. `우유 1L` 또는 `사과` 검색 → 상품 상세를 엽니다.
2. 점포·재고 있음·행사 예제·가격 정렬 조건을 바꾸고 **검색하기**를 누릅니다. 예제중앙점의 초록 사과는 재고 0개입니다.
3. 상세에서 메모에 담고, 함께 살펴볼 상품을 엽니다. 연관 상품은 직접 정의한 예제 조합입니다.
4. 장보기 메모에서 수량 변경·삭제와 예제 합계를 확인합니다. 앱을 재실행해도 메모는 기기에 보관됩니다. 주문이나 재고 확보로 연결되지 않습니다.

가격·재고·설명·관련 상품 관계는 모두 합성 데이터입니다. 상품사진·리뷰·폰트·공식 앱 화면은 포함하지 않습니다. 화면은 공개판을 위해 새로 만든 기본 Android UI입니다.

## 원 시제품의 실제 구현 읽기

파일 링크는 공개 저장소 내부를 가리킵니다. 아래 파일은 원 시제품의 `emart-android/app/src/main/java/kr/fnda/emartdemo/`에서 선별했습니다. 공개판 namespace는 `dev.portfolio.iboshow`로 바꿨습니다.

| 역할 | 실제 소스 | 공개판에서의 범위 |
| --- | --- | --- |
| 서버와 같은 검색 엔진을 Android에서 오프라인 실행 | [SharedSearchClient.kt](app/src/main/java/dev/portfolio/iboshow/SharedSearchClient.kt), [build-shared-search.mjs](scripts/build-shared-search.mjs) | 실제 검색 화면에서 사용. 오류 문구만 오프라인 환경에 맞게 변경 |
| 메모 식별자·수량 검증과 제한 | [ShoppingMemoContext.kt](app/src/main/java/dev/portfolio/iboshow/ShoppingMemoContext.kt) | 실제 메모 저장에서 사용 |
| 한글·전각·공백을 정규화하는 메모 후보 검색 | [ShoppingMemoSearch.kt](app/src/main/java/dev/portfolio/iboshow/ShoppingMemoSearch.kt) | 원 로직 보존 및 유닛 검증; 메인 검색은 공유 엔진 사용 |
| 최신 입력 턴만 화면 변경을 허용 | [SearchTurnGate.kt](app/src/main/java/dev/portfolio/iboshow/SearchTurnGate.kt) | 원 대화/검색/카메라 경합 정책 보존·유닛 검증 |
| 카메라 동시 프레임·유효 시간·이전 결과 차단 | [CameraFrameGate.kt](app/src/main/java/dev/portfolio/iboshow/CameraFrameGate.kt) | 원 판단 정책 보존·유닛 검증 |
| 장면 변경 안정화 및 미확인 분석 반복 제한 | [CameraSceneGate.kt](app/src/main/java/dev/portfolio/iboshow/CameraSceneGate.kt), [CameraObservationBudget.kt](app/src/main/java/dev/portfolio/iboshow/CameraObservationBudget.kt) | 원 판단 정책 보존·유닛 검증 |
| 일시 실패 재시도 및 결과 상태 표시 정책 | [CameraRecoveryPolicy.kt](app/src/main/java/dev/portfolio/iboshow/CameraRecoveryPolicy.kt), [RecognitionPresentation.kt](app/src/main/java/dev/portfolio/iboshow/RecognitionPresentation.kt) | 원 정책 보존 |
| 서버 응답과 음성 재생 완료를 구분하는 대화 화면 상태 | [LiveUiState.kt](app/src/main/java/dev/portfolio/iboshow/LiveUiState.kt) | 원 상태 기계 보존·유닛 검증 |

카메라·음성·실시간 대화 모듈은 정책 코드를 읽고 검증하는 범위입니다. 이 공개 앱에서 실제 인식이나 음성 응답을 제공하지 않습니다. 모델 호출·운영 서버·실제 토큰·사용자 계정·기존 배포 및 서명 설정은 이식하지 않았습니다. [MainActivity.kt](app/src/main/java/dev/portfolio/iboshow/MainActivity.kt)와 [Catalog.kt](app/src/main/java/dev/portfolio/iboshow/Catalog.kt)는 합성 데이터로 동선을 재현하기 위한 공개판 어댑터입니다.

## 검증

기존 카메라·검색 턴·대화 상태 테스트와 공개판 메모 테스트는 `app/src/test`에 있습니다. 단말용 [OfflineFlowTest.kt](app/src/androidTest/java/dev/portfolio/iboshow/OfflineFlowTest.kt)는 실제 WebView 검색 → 상세 → 연관 상품 → 메모 수량 → 앱 재시작 후 보관 → 삭제를 확인합니다.

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:lintDebug
node scripts/test-shared-search.mjs
# 실행 중인 단말 또는 에뮬레이터가 있을 때
.\gradlew.bat :app:connectedDebugAndroidTest
```

`connectedDebugAndroidTest`는 실제 연결 단말에서만 검증 결과로 간주해야 합니다. 유닛 테스트나 APK 빌드 성공만으로 실제 카메라 인식·실시간 음성·원 시제품 전체 기능이 검증되는 것은 아닙니다.
