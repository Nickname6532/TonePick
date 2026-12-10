# TonePick

일렉기타 스펙 비교 · 도면 오버레이 · 맞춤 추천 사이트. 백엔드(Java)와 프론트엔드(정적 HTML/JS)가 분리되어 있다.

```
guitar_site/
  backend/                 Java 백엔드 (JDK 17+, 외부 의존성 없음)
    src/tonepick/          Main(HTTP 서버/라우팅), Store(파일 저장소), Json(JSON 처리)
    data/
      manufacturers.json   나무위키 '기타/제조사' 기준 전체 제조사 98곳 (scripts/fetch_manufacturers.py 로 생성)
      guitars.json         공식 출처로 검증된 기타 33종 (가격/치수/리뷰 포함)
      guitars.catalog.json 모델명 색인 (검증 전: 가격/치수/이미지/리뷰 없음, 공식 라인업이 있는 브랜드는 대체됨)
      guitars.official.gibson.json   gibson.com 공식 상점의 Gibson/Epiphone/Kramer 현행 라인업 + 공식 인증 빈티지(중고) (scripts/import_gibson.js)
      guitars.official.lineup.json   그 외 브랜드의 현재 판매 라인업 (조사 결과를 scripts/merge_lineup.js 로 검수 병합)
      manufacturers.extra.json       나무위키 목록에 없던 제조사 (근거 URL·신뢰도 포함, scripts/apply_research.js)
      manufacturers.overrides.json   기존 제조사 정정 (모회사 표기 오류 등)
      used_market.json               중고 시세 참고(집계만, 표본 5건 이상)
      audit_report.json              scripts/audit_catalog.js 검수 보고서
      requests.jsonl       사용자 기타 추가 요청 (한 줄 = 한 건)
      guitars.user.jsonl   어드민이 승인/일괄 등록한 기타 (실행 중 생성)
  frontend/                정적 사이트 (빌드 불필요)
    index.html, css/style.css
    js/config.js           API 주소 설정
    js/api.js              백엔드 REST 클라이언트
    js/app.js              화면/상태 로직
    js/tp-svelte.js        퀴즈·로그인·가입 화면 (Svelte 5 빌드 결과, 소스는 svelte/)
    js/i18n.js, i18n-dict.js  다국어(ko/en/ja/zh) + 한영 자판 변환 검색
  scripts/                 run.sh, fetch_manufacturers.py, build_catalog.js
  legacy/                  분리 전 단일 파일 원본 (tonepick.original.html)
```

## 실행

```bash
./scripts/run.sh          # http://localhost:8080  (백엔드 + 프론트엔드 함께 서빙)
```

프론트엔드를 따로 띄우려면 (CORS 는 기본 허용):

```bash
./scripts/run.sh                                   # 터미널 1: API 8080
cd frontend && python3 -m http.server 5173         # 터미널 2: 정적 사이트
# frontend/js/config.js 의 apiBase 를 'http://localhost:8080' 으로 지정
```

환경 변수: `PORT`, `TONEPICK_DATA_DIR`, `TONEPICK_FRONTEND_DIR`, `TONEPICK_CORS_ORIGIN`, `TONEPICK_ADMIN_TOKEN`
(`TONEPICK_ADMIN_TOKEN` 을 지정하면 기타 등록/요청 상태 변경에 `X-Admin-Token` 헤더가 필요하다.)

## API

| Method | Path | 설명 |
|---|---|---|
| GET | `/api/health` | 상태 확인 |
| GET | `/api/manufacturers` | 제조사 목록 (나무위키 원본 + 정정 + 시장 조사 추가분) |
| GET | `/api/guitars[?brand=Fender]` | 기타 목록 (검증 + 공식 라인업 + 카탈로그 + 사용자 등록, 같은 브랜드+모델은 품질 높은 1건만) |
| GET | `/api/used-market` | 중고 시세 참고 집계 |
| POST | `/api/guitars` | 기타 등록 (`id`, `brand`, `model` 필수) |
| GET | `/api/requests` | 추가 요청 목록 |
| POST | `/api/requests` | 추가 요청 제출 (상태는 항상 `pending`) |
| PATCH | `/api/requests/{id}` | 요청 상태 변경 `{"status":"approved|rejected|pending"}` |

## 한영 변환 / 다국어

- 헤더의 `EN/한` 버튼과 언어 선택기로 한국어 · English · 日本語 · 中文 전환 (선택은 localStorage 에 저장).
- 검색창은 한영 자판 오입력을 자동 변환한다. `vpsej` -> 펜더, `기타` -> `rlxk`.
- 번역 문구는 `frontend/js/i18n-dict.js` 에 한 줄씩 추가한다. 커뮤니티 리뷰 같은 원문 콘텐츠는 번역하지 않는다.

## 화면 구성

- 기타 카드를 누르면 모달이 아니라 **상세 페이지**(`#/guitar/<id>`)로 이동한다. 뒤로가기·새로고침·링크 공유가 동작하고, 목록으로 돌아가면 스크롤 위치가 복원된다.
- **중고매물** 탭은 판매 상태가 `중고존재` 로 확인된 기타만 보여준다. 신품(`판매중`/`품절`)과 검증 전 목록은 이 화면에 나오지 않는다.
- 상세 페이지의 **도면** 영역은 공식 사이트가 제공한 도면 이미지(`blueprintUrl`)만 보여주고, 없으면 `도면 없음` 으로 표시한다. 임의로 그린 도면은 쓰지 않는다.
- 모달 스크롤 잠금은 열려 있는 모달에서 매번 다시 계산한다(Esc 로도 닫힘).

## 데이터 갱신

```bash
python3 scripts/fetch_manufacturers.py   # 나무위키에서 제조사 목록 재수집
node scripts/build_catalog.js            # guitars.catalog.json 재생성 (공식 정보 병합 결과는 초기화됨)
node scripts/merge_enrichment.js <조사결과 폴더>   # 공식 사이트 조사 결과(group*.json)를 검증 후 병합 (기존 모델 보강)
node scripts/import_gibson.js            # gibson.com 공식 상점에서 Gibson/Epiphone/Kramer 라인업 수집 (요청 제한 시 대기·재시도)
node scripts/merge_lineup.js <결과 폴더> [--append]   # 브랜드별 현재 판매 라인업을 공식 페이지와 대조(가격·사양) 후 병합
node scripts/apply_research.js <연구 폴더> <출력 폴더> # 시장 조사 결과를 제조사/중고 시세/라인업 입력으로 변환
node scripts/fill_gaps.js <결과 폴더>                  # 재조사 결과로 기존 레코드의 빈 값만 채움(공식 페이지 본문 재대조, 기존 값은 덮어쓰지 않음)
node scripts/audit_catalog.js [--no-network]            # 필수 값·범위·중복·URL 응답 검수 -> backend/data/audit_report.json
```

## 검수 방식

- 공식 라인업 병합 시 이미지/공식 페이지/도면 URL 은 실제로 호출해 확인하고, 가격은 가격 출처 페이지 본문에 그 금액이 있는지,
  문자열 사양은 공식 페이지 본문에 있는지 대조한다. 대조에 실패한 값은 버리고 레코드에 `verification`
  (`verified` 대조 완료 / `partial` 일부 제외 / `unverified` 페이지 접근 불가)을 남긴다.
- 가격은 원 통화 그대로 보존한다(`priceKrw` / `priceUsd` / `priceForeign`). 환율 환산 표시는 하지 않는다.
- 중고 시세는 공개 검색 결과의 호가를 집계한 참고값이며 개별 매물·판매자 정보는 수집하지 않는다.

## 알려진 한계

- 로그인/어드민은 여전히 데모용 클라이언트 측 처리다. 실제 서비스에는 서버 인증이 필요하다.
- 현재 1,534종(판매 1,332 / 중고 30) 중 판매 모델은 이미지 97%, 공식 가격 75%(원화 57종, 나머지는 해외 통화), 공식 사양(스케일+바디 목재) 48%,
  공식 페이지 대조 완료 61% 수준이다. 공식 한국 가격은 대부분 공개되지 않아 원화 가격이 적다.
- 값은 공식 페이지에 적힌 것만 쓴다. 조사 결과는 병합 때 페이지 본문과 다시 대조하며, 대조에 실패한 값(가격·사양)은 버린다. 임의 보정/추정값은 없다.
  공식 확인 전 모델명 색인 89종은 사양·가격·이미지 없이 이름만 있고 "공식 확인 전"으로 표시된다.
- Fender/Squier/Charvel/PRS/Gretsch/Music Man/Schecter 등은 공식 사이트가 봇 차단(403/Cloudflare)이나 JS 렌더링이라 라인업을 가져오지 못했다.
  차단을 우회해 수집하지 않으며, 해당 브랜드는 대표 모델 색인("검증 전")만 있다. 공식 자료 링크/CSV 를 주면 `검증 데이터` 등록으로 채울 수 있다.
- 브랜드별 상한(60개) 등으로 일부 라인업(Ibanez, Cort, ESP/LTD, Martin, Taylor, Suhr 등)은 일부만 수집되었다.
- 한국 커뮤니티(뮬/DC/네이버/클리앙)는 도구로 접근할 수 없어 시장 조사는 유튜브 검색 결과 제목, 공개 중고 검색(번개장터/중고나라), 브랜드 공식 사이트에 근거한다.
- 중고 시세는 12개 모델뿐이며 참고용 추정치다. 중고 매물은 Gibson 공식 인증 빈티지 29종과 검증 데이터 2종만 개별 항목으로 있다.
- 공식 이미지는 내려받지 않고 공식 주소를 그대로 연결한다. 사이트 정책 변경으로 주소가 깨질 수 있다.
