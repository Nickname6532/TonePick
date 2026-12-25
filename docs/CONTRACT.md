# TonePick 아키텍처 및 인터페이스 계약서 (CONTRACT.md)

> 본 문서는 총괄 프로젝트 디렉터(Engineering Manager)가 확정한 절대 기준 계약서입니다.
> 모든 구현 봇(센쿠·로이드·마린)과 QA 봇(쿠리수)은 본 문서의 스키마·엔드포인트·소유권·원칙을 준수해야 하며, 계약 변경이 필요할 경우 임의로 수정하지 말고 총괄 디렉터에게 먼저 승인을 요청합니다.

---

## 1. 프로젝트 목표 및 완료 기준 (DoD)

### 목표
1. **전 제조사 기타 모델·가격·리뷰/평가 체계 확장 (방식 A — 단계적 전수 확장)**
   - 등록된 131개 제조사 전체를 대상으로 모델 커버리지를 대폭 확대하고, 기존 중복 43건 및 부품/액세서리 노이즈를 제거한다.
   - 공식 출처·공개 접근 가능한 카탈로그/리테일/리뷰 소스 기반으로 원 통화 가격(`priceKrw` / `priceUsd` / `priceForeign`)과 구조화된 리뷰·평점(`reviewSummary`, `reviews`)을 수집·정규화한다.
   - 봇 차단(403/Cloudflare)·CAPTCHA는 절대 우회하지 않으며, 출처 URL과 검증 상태(`verified` / `partial` / `unverified`)를 정직하게 기록한다.
2. **Google 공식 디자인 시스템 기반 프론트엔드 고도화**
   - 프로젝트 루트 `DESIGN.md`를 확정하고, `gemini-frontend-design` / `design-md-system` (Atmospheric Glass 영감) / `modern-web-guidance` / `google-responsive-visual-identity` 기준을 반영한다.
   - 제조사별 카탈로그 커버리지, 가격, 평점/리뷰 요약 및 출처 표시 UI를 고도화한다.
   - `a11y-debugging` 기준(명도 대비 WCAG AA, 48×48 클릭·터치 영역, 키보드 포커스 가시성)과 반응형(`375px` / `768px` / `1440px`) 및 다국어(`ko`/`en`/`ja`/`zh`) 무결성을 통과한다.
3. **Cloudflare Pages / 무료 도메인 테스트 배포 대비 (2주 후 배포 준비)**
   - 정적 HTML/CSS/Vanilla JS 무빌드 구조를 유지하면서, 백엔드 없이 Cloudflare Pages 단독 배포 시에도 탐색/비교/중고시세/상세·리뷰 화면이 완벽히 동작하는 정적 스냅샷 내보내기(`scripts/export_static_bundle.js` → `frontend/data/`)와 `TPApi` 자동 폴백을 제공한다.
   - 기존 Java 백엔드(`./scripts/run.sh`) 모드는 100% 그대로 동작한다.

### 완료 기준 (Definition of Done)
- [ ] `node scripts/audit_catalog.js --no-network` 실행 시 `error: 0` 및 기존 브랜드+모델 중복(`warn` 중 중복 항목) `0`건, 부품 노이즈 제거 완료
- [ ] 131개 전체 제조사 기준 모델·가격·리뷰 커버리지 대폭 상승 및 수집·검증 리포트 산출
- [ ] Java 백엔드 컴파일(`javac`) 및 `./scripts/run.sh` 정상 기동, 모든 `/api/*` 엔드포인트 정상 응답
- [ ] `node scripts/export_static_bundle.js`로 `frontend/data/` 정적 번들 생성 및 백엔드 없는 정적 HTTP 서버(`python3 -m http.server`)에서도 모든 조회 뷰 정상 동작
- [ ] 루트 `DESIGN.md` 확정 및 `frontend/css/style.css` `:root` 토큰 1:1 동기화
- [ ] 독립 QA 봇(쿠리수)의 코드 리뷰 + Orca 브라우저 E2E(데스크톱 `1440×900`, 태블릿 `768×1024`, 모바일 `375×812`, `ko`/`en`) + `a11y-debugging` 감사 통과

---

## 2. 디렉터리 구조 및 봇 소유권 (Ownership)

```text
TonePick/
├── DESIGN.md                        [소유: 마린] Google DESIGN.md 규격 기반 디자인 명세
├── docs/
│   └── CONTRACT.md                  [소유: 총괄 디렉터] 아키텍처·인터페이스 계약서
├── backend/
│   ├── src/tonepick/                [소유: 로이드]
│   │   ├── Main.java                HTTP 서버, 라우팅, CORS, 보안 헤더
│   │   ├── Store.java               데이터 로드, 중복 제거, 리뷰 병합, 제조사 통계 집계
│   │   └── Json.java                JSON 파서/직렬화
│   └── data/                        [소유: 센쿠]
│       ├── manufacturers.json       나무위키 원본 제조사
│       ├── manufacturers.extra.json 추가 제조사
│       ├── manufacturers.overrides.json 제조사 정정
│       ├── guitars.json             수동 검증 대표 모델
│       ├── guitars.catalog.json     미검증 색인 (공식 데이터 없을 때 폴백)
│       ├── guitars.official.*.json  제조사별 공식/공개 검증 라인업
│       ├── blueprints.official.json 모델 ID별 정밀 도면·3D 스펙 (blueprintSpec, 신규)
│       ├── reviews.official.json    모델 ID별 구조화 리뷰·평가 데이터 (신규)
│       ├── used_market.json         중고 시세 집계
│       ├── requests.jsonl           사용자 추가 요청
│       └── audit_report.json        검수 보고서 (스크립트 생성)
├── scripts/                         [소유: 센쿠]
│   ├── audit_catalog.js             카탈로그·리뷰·중복·노이즈 검수 스크립트
│   ├── clean_catalog.js             중복 및 부품 노이즈 정리 스크립트 (신규)
│   ├── collect_reviews.js           공개 리뷰/평가 수집·정규화 파이프라인 (신규)
│   ├── expand_manufacturers.js      미수집 제조사 라인업·가격 확장 스크립트 (신규)
│   ├── export_static_bundle.js      Cloudflare Pages용 정적 JSON 번들 생성기 (신규)
│   └── run.sh                       로컬 Java + 정적 파일 통합 실행
└── frontend/                        [소유: 마린]
    ├── index.html                   시맨틱 6개 뷰 + 모달 + 접근성 속성
    ├── css/style.css                DESIGN.md 토큰 + Atmospheric Glass + 오프라인 .tp-* 폴백 + 최신 CSS
    ├── js/config.js                 apiBase / staticFallback 설정
    ├── js/api.js                    REST + 정적 번들 폴백 클라이언트
    ├── js/app.js                    상태, 제조사 커버리지, 평점/리뷰 UI, 도면 비교
    ├── js/i18n.js, i18n-dict.js     4개 언어(ko/en/ja/zh) 번역 및 한영 자판 변환
    ├── vendor/three/                버전 고정 Three.js ESM 로컬 번들 (3D 뷰어 전용, 오너 승인)
    └── data/                        (export_static_bundle.js 생성물, .gitignore 대상 또는 배포용)
```

> **엄격 규칙**: 어떤 봇도 자신의 소유권 밖 파일을 수정하지 않습니다.

---

## 3. 데이터 모델 계약 (JSON 스키마)

### 3.1 기타 레코드 (`GuitarRecord` — 기존 필드 100% 유지 + 확장)
기존 `guitars.json`, `guitars.official.*.json`, `guitars.catalog.json`의 모든 필드를 유지하며 아래 필드를 표준화합니다.

```json
{
  "id": "string (필수, 고유 slug)",
  "brand": "string (필수, 제조사 정규명)",
  "model": "string (필수, 모델명)",
  "guitarType": "electric | acoustic (원칙적으로 필수, 공식 정보로 확정 불가한 항목은 생략 가능)",
  "acousticSubtype": "steel | classical | electro (선택, guitarType이 'acoustic'인 항목에만 기재)",
  "brandTier": "해외 대기업 | 해외 하이엔드 | 해외 중견/부티크 | 국내 브랜드 | 기타",
  "dataStatus": "'' (검증등록) | 'official' | 'catalog'",
  "saleStatus": "판매중 | 품절 | 단종 | 중고존재 | 확인전",
  "verification": "verified | partial | unverified",
  "verifiedAt": "YYYY-MM-DD",
  "priceKrw": 2450000,
  "priceMinKrw": 2350000,
  "priceMaxKrw": 2590000,
  "priceUsd": 1699,
  "priceForeign": { "currency": "EUR|JPY|GBP", "amount": 1599 },
  "priceSourceUrl": "https://...",
  "imageUrl": "https://...",
  "officialUrl": "https://...",
  "blueprintUrl": "https://... (공식 도면만, 없으면 빈 문자열/생략)",
  "bodyShape": "string",
  "bodyWood": "string",
  "neckWood": "string",
  "scaleLength": "string",
  "pickupConfig": "string",
  "bridgeType": "string",
  "reviews": {
    "mule": ["string"],
    "dc": ["string"],
    "global": ["string"]
  },
  "aiSummary": {
    "oneLiner": "string",
    "pros": ["string"],
    "cons": ["string"],
    "bestFor": "string"
  },
  "reviewSummary": {
    "avgRating": 4.7,
    "ratingScale": 5,
    "reviewCount": 42,
    "verdict": "한 줄 종합 평가 요약",
    "pros": ["장점 1", "장점 2"],
    "cons": ["단점 1"],
    "bestFor": "추천 연주자 유형",
    "sources": [
      {
        "name": "Sweetwater | Thomann | Reverb | Official | YouTube",
        "url": "https://...",
        "rating": 4.8,
        "reviewCount": 30,
        "excerpt": "원문/공개 요약 발췌"
      }
    ],
    "verifiedAt": "YYYY-MM-DD"
  }
}
```

- **`guitarType` / `acousticSubtype` 기본 규칙**:
  1. **허용값**: `guitarType`은 `'electric' | 'acoustic'`만 허용하며, `acousticSubtype`은 `'steel' | 'classical' | 'electro'`만 허용한다(새 enum 값 추가 금지).
  2. **필수·생략 규칙**: `guitarType`은 원칙적으로 필수이나, 단일 모델명이 없는 혼합 브랜드 일반 색인 등 공식 정보로 확정 불가한 항목은 임의 추정하지 않고 키를 생략할 수 있다(프론트엔드는 필드가 없을 때 미확인 처리로 일렉/어쿠스틱 양쪽 탭에 안전 노출).
  3. **서브타입 제약**: `acousticSubtype`은 `guitarType === 'acoustic'`인 항목에만 선택적으로 기재하며, `guitarType === 'electric'`이거나 `guitarType`이 생략된 항목에는 기재하지 않는다.
  4. **분류 기준**:
     - 나일론 현 기반 클래식·크로스오버·사일런트 어쿠스틱(Cordoba, Yamaha SLG200N, Lowden Jazz, Godin Multiac/Arena 등) → `guitarType: "acoustic"`, `acousticSubtype: "classical"`
     - 온보드 픽업/프리앰프 내장 일렉트로-어쿠스틱 및 어쿠스틱 바디 하이브리드(Cole Clark True Hybrid, Kiesel Zeus Acoustic, Orangewood Live 등) → `guitarType: "acoustic"`, `acousticSubtype: "electro"`
     - 순수 스틸 현 어쿠스틱 → `guitarType: "acoustic"`, `acousticSubtype: "steel"`
     - 솔리드/세미할로우/풀할로우 일렉트릭 및 일렉 중심 하이브리드(Taylor T5z, Godin Radium-X, Ovation Viper IV, Lowden GL 시리즈, Sigma HBA/ATA/SATA-E 등) → `guitarType: "electric"`
  5. **프론트엔드 우선순위**: 프론트엔드(`frontend/js/guitar-type.js`)는 데이터의 `guitarType`/`acousticSubtype` 필드를 최우선으로 사용하고, 필드가 없는 항목에만 폴백 추정/미확인 처리를 적용한다.

### 3.2 분리된 리뷰 파일 계약 (`backend/data/reviews.official.json` 및 `reviews.*.json`)
`Store.java`와 `scripts/export_static_bundle.js`가 공통으로 읽는 모델별 리뷰 매핑 파일입니다.
- 루트 형식: **JSON 객체** (`{ "<guitarId>": { "reviews": {...}, "reviewSummary": {...}, "aiSummary": {...} } }`) 또는 **배열** (`[{ "guitarId": "...", "brand": "...", "model": "...", "reviews": {...}, "reviewSummary": {...}, "aiSummary": {...} }]`) 중 **`Store.java`가 배열 형식을 표준으로 파싱**하도록 고정합니다.
- **확정 형식 (배열)**:
```json
[
  {
    "guitarId": "fender-ampro2-strat",
    "brand": "Fender",
    "model": "American Professional II Stratocaster",
    "reviews": {
      "mule": [],
      "dc": [],
      "global": ["..."]
    },
    "reviewSummary": {
      "avgRating": 4.8,
      "ratingScale": 5,
      "reviewCount": 124,
      "verdict": "...",
      "pros": ["..."],
      "cons": ["..."],
      "bestFor": "...",
      "sources": [
        {
          "name": "Sweetwater",
          "url": "https://...",
          "rating": 4.8,
          "reviewCount": 124,
          "excerpt": "..."
        }
      ],
      "verifiedAt": "2026-12-07"
    }
  }
]
```
- **병합 우선순위 (`Store.java` 및 `export_static_bundle.js` 동일 규칙)**:
  1. `guitarId`가 일치하면 병합, 없으면 `norm(brand) + "|" + norm(model)` 일치 시 병합.
  2. 기존 기타 레코드에 `reviews.mule`/`reviews.dc`가 있으면 보존하고 `reviews.global`을 합친다.
  3. `reviewSummary`가 있으면 레코드에 부착하고, 기존 `aiSummary.oneLiner`가 비어 있는 경우 `reviewSummary.verdict`/`pros`/`cons`/`bestFor`로 `aiSummary`를 자동 채운다(기존 프론트엔드 코드와 100% 하위 호환).

### 3.3 제조사 응답 계약 (`GET /api/manufacturers`)
기존 필드(`id`, `nameEn`, `nameKo`, `origin`, `parent`, `namuUrl` 등)를 100% 유지하면서, `Store.java`가 현재 카탈로그 기준 커버리지 통계를 계산해 아래 필드를 추가합니다.

```json
{
  "id": "Fender",
  "nameEn": "Fender",
  "nameKo": "펜더",
  "origin": "overseas",
  "parent": null,
  "namuUrl": "https://...",
  "stats": {
    "modelCount": 42,
    "officialCount": 38,
    "pricedCount": 35,
    "reviewedCount": 18
  }
}
```

### 3.4 PostgreSQL 사용자 계정·세션 스키마 (`backend/sql/schema.sql`)
사용자 계정은 단방향 비밀번호 해시(Argon2id PHC)와 AEAD 개인정보 암호화(AES-256-GCM + AAD) + 검색용 Blind Index(HMAC-SHA256)를 분리해 PostgreSQL에 저장하며, 평문 이메일·표시 이름·비밀번호·세션 토큰은 DB에 저장하지 않습니다.

- `users`:
  - `id UUID PRIMARY KEY`
  - `email_blind_index BYTEA UNIQUE NOT NULL CHECK (octet_length(email_blind_index) = 32)` (정규화 이메일 HMAC-SHA256)
  - `email_encrypted TEXT NOT NULL` (`v<keyVersion>:<b64nonce>:<b64ciphertext+tag>`, AES-256-GCM + `user_id`/`email` AAD)
  - `display_name_encrypted TEXT NOT NULL` (`v<keyVersion>:<b64nonce>:<b64ciphertext+tag>`, AES-256-GCM + `user_id`/`display_name` AAD)
  - `password_hash TEXT NOT NULL` (`$argon2id$v=19$m=65536,t=3,p=1$<b64salt>$<b64hash>`)
  - `key_version SMALLINT NOT NULL DEFAULT 1`
  - `failed_login_attempts INT NOT NULL DEFAULT 0`
  - `locked_until TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `user_sessions`:
  - `token_hash BYTEA PRIMARY KEY CHECK (octet_length(token_hash) = 32)` (세션 토큰 SHA-256 해시)
  - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
  - `expires_at TIMESTAMPTZ NOT NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - 인덱스: `idx_user_sessions_user_id(user_id)`, `idx_user_sessions_expires_at(expires_at)`

### 3.5 정밀 도면·3D 명세 계약 (`blueprintSpec` 및 `backend/data/blueprints.official.json`)
`Store.java`와 `scripts/export_static_bundle.js`가 `reviews.official.json`과 동일한 `guitarId` 기반 우선순위로 읽어 각 `GuitarRecord`에 `blueprintSpec` 필드로 병합하는 파일입니다.

- **루트 형식 (배열)**:
```json
[
  {
    "guitarId": "fender-ampro2-strat",
    "brand": "Fender",
    "model": "American Professional II Stratocaster",
    "blueprintSpec": {
      "accuracySource": "official_exact | image_estimated | template_fallback",
      "confidence": 0.98,
      "coordinateSpace": "mm_top_down_v2",
      "dimensionsMm": {
        "totalLength": 984,
        "bodyLength": 455,
        "bodyWidth": 325,
        "bodyThickness": 44.5,
        "scaleLength": 648,
        "nutXMm": 809,
        "nutWidth": 42.8,
        "neckWidth12f": 52.4,
        "frets": 22,
        "neckJointFret": 17
      },
      "headstockStyle": "6-in-line-stepped | 3+3-angled | 6-in-line-angled",
      "bodyContourSvgPath": "M ... Z (전체 0..totalLength x 0..bodyWidth mm 절대 좌표계, 바디 왼쪽)",
      "headstockContourSvgPath": "M ... Z (전체 0..totalLength x 0..bodyWidth mm 절대 좌표계, 헤드 오른쪽)",
      "pickguardSvgPath": "M ... Z (선택, 전체 0..totalLength x 0..bodyWidth mm 절대 좌표계)",
      "tuners": [
        { "xMm": 860, "yMm": 134, "side": "top | bottom", "diameterMm": 14 }
      ],
      "pickups": [
        {
          "slot": "neck | middle | bridge | soundhole",
          "type": "single | humbucker | p90 | soundhole",
          "xMm": 329,
          "yMm": 162.5,
          "widthMm": 18,
          "heightMm": 84,
          "tiltDeg": 10
        }
      ],
      "controls": [
        { "type": "volume | tone | switch | jack", "xMm": 229, "yMm": 235, "diameterMm": 18 }
      ],
      "bridge": {
        "type": "2-point-tremolo | vintage-tremolo | tune-o-matic | tele-ashtray | jazzmaster-tremolo | acoustic-saddle",
        "xMm": 161,
        "yMm": 162.5,
        "widthMm": 42,
        "heightMm": 74
      },
      "sourceUrls": ["https://..."]
    }
  }
]
```
- **병합 및 폴백 규칙**:
  1. `Store.java`와 `export_static_bundle.js`는 `guitarId` 일치 시 `blueprintSpec`을 병합하고, 없으면 `norm(brand) + "|" + norm(model)` 일치 시 병합한다.
  2. `blueprintSpec`이 없는 모델은 기존 `blueprintUrl` / `imageUrl` 기반 도면 오버레이 폴백을 100% 유지한다.
  3. `accuracySource`는 반드시 `'official_exact' | 'image_estimated' | 'template_fallback'` 중 하나여야 하며, UI에는 출처/정밀도 배지를 정직하게 표기한다.
  4. **정방향 오른손잡이 통일 좌표계 (`mm_top_down_v2`)**: 모든 Path와 좌표(`xMm`, `yMm`) 및 치수(`widthMm` = X축[바디↔헤드 현 방향], `heightMm` = Y축[상↔하 현 수직 폭])는 평균 기타 가로 사진 및 `rotate(90deg)` 세로 사진과 동일한 **정방향 오른손잡이 단일 mm 캔버스(`X: 0[바디 끝] .. totalLength[헤드 끝]`, `Y: 0[위/베이스 6번현·어퍼 혼·6-in-line 튜너] .. bodyWidth[아래/트레블 1번현·컷어웨이·노브]`, 센터라인 `Y = bodyWidth / 2`)** 를 사용한다. 프렛은 `nutXMm - fretDistanceMm(scaleLength, n)` 로 전개되며, 브릿지 새들 기준선은 `nutXMm - scaleLength` 와 정합되어야 한다. `pickups`와 `bridge` 모두 `widthMm`=X축 길이, `heightMm`=Y축 폭으로 표기하며, 2D SVG 렌더러와 Three.js 3D 뷰어가 동일 좌표를 사용한다.

---

## 4. 백엔드 REST API & 정적 폴백 계약

### REST API (`Main.java`)
| Method | Path | 설명 | 변경 사항 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | 상태 확인 | `{"status":"ok","guitars":N,"manufacturers":M}` 확장 허용 |
| `GET` | `/api/manufacturers` | 제조사 전체 목록 | 각 제조사에 `stats` (`modelCount`, `officialCount`, `pricedCount`, `reviewedCount`) 포함 |
| `GET` | `/api/guitars[?brand=...]` | 기타 전체/브랜드별 목록 | `reviews.*.json` 자동 병합, `dedupe` 결과 반환 |
| `GET` | `/api/used-market` | 중고 시세 집계 | 기존 유지 |
| `POST` | `/api/guitars` | 기타 등록 (어드민) | `X-Admin-Token` 필수 — `TONEPICK_ADMIN_TOKEN` 미설정·기본값 시 fail-closed(403), 상수 시간(`MessageDigest.isEqual`) 비교, 본문 256KB 초과 413 |
| `GET` | `/api/requests` | 요청 목록 (어드민) | `X-Admin-Token` 필수(fail-closed 403) + `Cache-Control: no-store`. 비인증 조회 거부로 이메일 PII 미노출 |
| `POST` | `/api/requests` | 요청 제출 | `status=pending` 강제, IP 슬라이딩 윈도우 속도 제한(기본 분당 5회, 초과 시 `429` + `Retry-After`), 본문 16KB 상한(초과 시 `413`), 화이트리스트 필드 검증 및 줄바꿈·제어문자 정리, 공개 응답(`{"ok":true,"id":...,"status":"pending"}`)에 이메일·연락처 PII 제외. **`Content-Type: application/json` 만 허용(그 외 `415`)**, **요청 `id` 는 서버가 생성**(`req-<UUID32>`)하며 클라이언트가 보낸 `id` 는 무시한다(응답 `id` 사용). 클라이언트 IP 는 소켓 주소가 기본이며 `TONEPICK_TRUSTED_PROXY_HOPS`/`TONEPICK_TRUST_CF_CONNECTING_IP` 설정 시에만 프록시 헤더를 사용(아래 "네트워크 보호 정책") |
| `PATCH` | `/api/requests/{id}` | 요청 상태 변경 (어드민) | `X-Admin-Token` 필수(fail-closed 403, 상수 시간 비교), `Content-Type: application/json` 필수(415), 본문 16KB 초과 413 |
| `POST` | `/api/auth/register` | 회원가입 (`{email, password, displayName}`) | 신규 — 입력 검증 400, 본문 16KB 초과 413, 중복 이메일 409, 성공 201 `{id, email, displayName, createdAt}` (비밀번호 해시·키 미반환) |
| `POST` | `/api/auth/login` | 로그인 (`{email, password}`) | 신규 — 미존재/오류 동일 401(더미 Argon2id 검증), 5회 실패 잠금 429, 본문 16KB 초과 413, 성공 200 + `HttpOnly; SameSite=Lax; Path=/` 쿠키(`TONEPICK_COOKIE_SECURE=true` 또는 `TONEPICK_TRUST_PROXY=true`+HTTPS 시 `Secure`) |
| `GET` | `/api/auth/me` | 현재 세션 사용자 조회 | 신규 — 세션 쿠키 검증 후 복호화된 `{id, email, displayName, createdAt}` 반환, 미인증 401 |
| `POST` | `/api/auth/logout` | 로그아웃 | 신규 — DB 세션 무효화 및 세션 쿠키 만료(`Max-Age=0`), 200 `{"ok":true}` |

- **JSON 요청 Content-Type 강제**: 본문을 받는 모든 JSON 엔드포인트(`POST /api/guitars`, `POST /api/requests`, `PATCH /api/requests/{id}`, `POST /api/auth/register`, `POST /api/auth/login`)는 `Content-Type: application/json`(대소문자 무시, `; charset=utf-8` 허용)만 받으며, 그 외(`text/plain`, `application/x-www-form-urlencoded`, 누락)는 `415 {"error":"content-type must be application/json"}`. 교차 출처 "단순 요청"(text/plain POST) 우회를 차단한다.
- **네트워크 보호 정책 (`Main.java`, 환경변수)**:

  | 환경변수 | 기본값 | 설명 |
  | :--- | :--- | :--- |
  | `TONEPICK_TRUSTED_PROXY_HOPS` | `0` | 앞단 신뢰 프록시 수 N. `0` 이면 `X-Forwarded-For` 를 무시하고 소켓 주소를 사용. `N>0` 이면 `X-Forwarded-For` 의 **오른쪽에서 N번째** 값을 클라이언트 IP 로 사용(왼쪽 값은 클라이언트가 위조 가능하므로 사용하지 않음). 항목이 N 개보다 적거나 IP 형식이 아니면 소켓 주소로 폴백 |
  | `TONEPICK_TRUST_CF_CONNECTING_IP` | `false` | `true` 이면 `CF-Connecting-IP`(Cloudflare)를 최우선 클라이언트 IP 로 사용. **Cloudflare 터널/프록시 뒤에서 원본 서버가 Cloudflare 경유 트래픽만 받을 때만** 켠다 |
  | `TONEPICK_TRUST_PROXY` | `false` | 클라이언트 IP 에는 영향 없음. `X-Forwarded-Proto: https` 신뢰(세션 쿠키 `Secure` 판단)만 제어 |
  | `TONEPICK_READ_TIMEOUT_SECONDS` | `10` | 요청 라인·헤더·본문 수신과 유휴 연결 제한 시간(초). 본문을 보내지 않거나 헤더를 천천히 보내는 연결(slowloris)을 끊는다 |
  | `TONEPICK_MAX_CONNECTION_SECONDS` | `30` | 요청 처리·응답 전송 최대 시간(초) |
  | `TONEPICK_MAX_INFLIGHT` | `48` | 동시 처리 요청 상한(`/api/health` 제외). 초과 시 `503 {"error":"server busy"}` + `Retry-After: 5` |
  | `TONEPICK_MAX_THREADS` | `64` | 연결 처리 스레드 상한(대기열 없음). 상한 초과 연결은 폐기되고 JDK 타임아웃이 정리 |

  - 알려진 한계: JDK 내장 서버는 요청 URI 파싱 단계(`%ZZ`, `|` 등 문법 오류)에서 핸들러 이전에 `400 text/html` 본문(`URISyntaxException thrown`)을 직접 반환하며 앱 코드에서 가로챌 수 없다. 스택트레이스·경로·버전은 노출되지 않으나, 완전한 JSON 통일이 필요하면 엣지(Cloudflare 등)에서 비정상 URI 를 차단하거나 서버 교체가 필요하다.
  - 계약 변경 제안(미구현): 일반 사용자의 "내 요청" 조회는 현재 `GET /api/requests` 가 관리자 전용이라 불가능하다. 세션 기반 `GET /api/requests/mine`(소유자 이메일 해시 매칭)과 관리자 UI 인증 방식은 별도 계약 합의 후 구현한다. 현재 프론트는 403 시 안내만 표시한다(관리자 토큰은 프론트에 입력·저장하지 않음).
- **CORS 및 기본 보안 헤더 정책 (`Main.java`)**:
  - **CORS**: 기본값은 동일 출처 전용(와일드카드 `*` 금지, `Access-Control-Allow-Origin` 미송출). 필요 시 `TONEPICK_CORS_ORIGIN`에 쉼표로 구분된 명시적 출처 목록(`https://...` / `http://...`)을 지정하면 일치하는 `Origin`에 한해 `Access-Control-Allow-Origin`, `Access-Control-Allow-Credentials: true`, `Vary: Origin`을 반환한다.
  - **보안 응답 헤더**: 모든 API·정적 응답에 `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`를 적용한다.

### 정적 배포 폴백 계약 (Cloudflare Pages 대비)
- `scripts/export_static_bundle.js`는 `Store.java`와 **완전히 동일한 중복 제거·리뷰 병합·제조사 통계 집계 로직**으로 아래 3개 파일을 생성한다:
  - `frontend/data/guitars.json`
  - `frontend/data/manufacturers.json`
  - `frontend/data/used-market.json`
- `frontend/js/config.js` (관리자 토큰은 프론트엔드에 절대 노출하지 않음):
  ```js
  window.TP_CONFIG = {
    apiBase: location.protocol === 'file:' ? 'http://localhost:8080' : '',
    staticDataBase: './data',
    staticFallback: true
  };
  ```
- `frontend/js/api.js`:
  - `GET` 요청(`guitars`, `manufacturers`, `usedMarket`)은 먼저 `apiBase + /api/...` 호출 → 실패(404/네트워크 오류/비-JSON 응답) 시 `staticFallback === true`이면 `./data/*.json`으로 자동 폴백한다.
  - `requests()`는 백엔드에서 `401`/`403` 응답을 받으면 정적 모드로 전환하지 않고 빈 배열 `[]`을 반환한다. 정적 모드에서는 `requests()`는 빈 배열 `[]`을 반환하고, 쓰기 API(`POST`/`PATCH`)는 명확한 안내 메시지(`정적 테스트 배포 모드에서는 읽기 전용입니다`)를 에러로 반환한다.

---

## 5. 절대 준수 원칙 (위반 시 즉시 반려)
1. **번들러/프레임워크 도입 금지**: 정적 HTML/CSS/Vanilla JS + Java 무의존성 백엔드 구조 유지.
   - **승인된 외부 JAR 예외 (1건)**: PostgreSQL 연동 및 Argon2id 보안 해싱에 한해 `backend/lib/postgresql-42.7.15.jar`와 `backend/lib/bcprov-jdk18on-1.87.jar` 2개 JAR만 허용하며, 공식 체크섬 대조 및 `backend/lib/SHA256SUMS` 검증을 유지한다.
   - **승인된 정적 벤더 예외 (1건, 2026-12-25 오너 승인)**: 3D 파라메트릭 뷰어에 한해 버전이 고정된 `Three.js` ESM 모듈을 `frontend/vendor/three/`에 로컬 내장하는 것을 허용한다(외부 동적 CDN 의존·빌드 스텝 도입 금지, 체크섬/버전 기록 유지).
2. **가짜 데이터·임의 추정 금지**: 공식/공개 출처 없는 가짜 가격·리뷰·도면 생성 금지, 임의 환율 환산 금지, 봇 차단/CAPTCHA 우회 금지.
3. **오프라인 안전 CSS 유지**: Tailwind CDN 실패 시에도 `.tp-*` 클래스로 레이아웃이 완전히 유지되어야 함.
4. **다국어 무결성**: UI 문구 추가/변경 시 `frontend/js/i18n-dict.js` 4개 언어(`ko`/`en`/`ja`/`zh`) 동기화 필수.
5. **보안**: 비밀키/토큰 하드코딩 금지, XSS 방지를 위해 사용자 입력·외부 리뷰 문자열 DOM 삽입 시 반드시 이스케이프(`escapeHtml`) 적용.
