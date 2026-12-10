# TonePick — 에이전트 공통 작업 규칙 및 핸드오프 가이드 (`AGENTS.md`)

> 이 문서는 **DeepSeek Harness (`dsh`)**, **Antigravity**, **Claude**, **Gemini** 등 TonePick 저장소에서 동작하는 모든 에이전트가 공통으로 준수하는 기준서입니다.
> 항상 **한국어**로 답변·보고·질문합니다.

---

## 1. 핵심 기준 문서 및 설치된 공식 스킬
작업 착수 전 반드시 아래 문서를 먼저 확인하세요.

- **아키텍처 및 인터페이스 계약 (절대 기준)**: `docs/CONTRACT.md`
- **디자인 시스템 명세**: `DESIGN.md` (`TonePick Studio Glass` — Google `DESIGN.md` 규격 + Atmospheric Glass)
- **프로젝트 설명서**: `README.md`
- **UI/UX·접근성 점검 체크리스트**: `.agents/agents/ui-ux-inspector.md`
- **설치된 Google 공식 검증 스킬 (`.agents/skills/`)**:
  - 프론트엔드·디자인: `gemini-frontend-design`, `design-md-system`, `extract-design-md`, `enhance-prompt`, `modern-web-guidance`, `google-responsive-visual-identity`, `google-media-prompting`
  - 접근성 QA: `a11y-debugging`
- **총괄 디렉터 오케스트레이션 스킬**: 글로벌 `~/.agents/skills/engineering-manager/SKILL.md` (`SOUL.md` 기반)

---

## 2. 절대 준수 원칙
1. **무빌드 / 무의존성 구조 유지**: 프론트엔드는 정적 HTML/CSS/Vanilla JS, 백엔드는 JDK 17+ 표준 라이브러리(`backend/src/tonepick/`)만 사용합니다. 번들러·프레임워크·외부 패키지 무단 도입 금지.
   - **승인된 예외 (Svelte 섬)**: 맞춤 추천 퀴즈·로그인·가입 화면만 Svelte 5로 작성하며 소스는 `svelte/`(저장소 루트, `package.json`·Vite)에 둡니다. 빌드 결과 `frontend/js/tp-svelte.js`를 커밋하므로 `frontend/` 배포와 `./scripts/run.sh` 실행에는 빌드가 필요 없습니다. 소스를 고쳤다면 `cd svelte && npm install && npm run build`로 결과물을 다시 만들어 함께 커밋하세요. 그 외 화면은 기존 Vanilla JS를 유지합니다.
2. **오프라인 안전 폴백**: Tailwind CDN 차단 시에도 `frontend/css/style.css`의 `.tp-*` 클래스로 레이아웃이 깨지지 않아야 합니다.
3. **정직한 데이터 원칙**:
   - Cloudflare/403/CAPTCHA 봇 차단 우회 절대 금지.
   - 출처 없는 가짜 가격·가짜 평점·가짜 리뷰·임의 도면 생성 금지.
   - 가격은 원 통화 그대로 보존(`priceKrw`/`priceUsd`/`priceForeign`), 임의 환율 환산 금지.
4. **Cloudflare Pages 배포 호환**: 2주 후 Cloudflare Pages / 무료 도메인 테스트 배포 예정. `scripts/export_static_bundle.js` → `frontend/data/*.json` 정적 폴백과 `./scripts/run.sh` 백엔드 모드 둘 다 100% 동작해야 합니다.
5. **다국어 & 보안**: UI 문구 추가·수정 시 `frontend/js/i18n-dict.js` 4개 언어(`ko`/`en`/`ja`/`zh`) 동기화 필수. 외부 텍스트 DOM 삽입 시 반드시 `escapeHtml` 적용.

---

## 3. 현재 체크포인트 (DeepSeek Harness `dsh` 핸드오프 기준)

### 완료 (`main` 반영됨)
- [x] 외장 하드 `guitar_site` 정제 임포트 및 로컬 커밋 (`4717700`)
- [x] Google 공식 디자인·접근성 스킬 8종 설치 및 `docs/CONTRACT.md` 확정 (`2dfed04`)
- [x] **백엔드 (`backend/src/tonepick/`) 완료** (`aa8efbb`): `Store.java` 리뷰(`reviews.*.json`) 병합 + 제조사 `stats` 집계, `Main.java` `/api/health` 확장·MIME·보안 헤더, `Json.java` 안정화
- [x] **데이터 1차 정제** (`e72e4d4`): `scripts/clean_catalog.js` 중복·부품 노이즈 제거(`audit_report.json` `error: 0`, `1,532`종), `scripts/expand_manufacturers.js` 작성
- [x] **디자인 명세 & 정적 폴백 클라이언트** (`217511b`): `DESIGN.md` 확정, `frontend/js/config.js` · `frontend/js/api.js` Cloudflare 정적 폴백 완료

### 남은 작업 (재개 순서 — 방식 A: 단계적 전수 확장)
1. **데이터 파이프라인 완료 (`scripts/`, `backend/data/`)**
   - `scripts/expand_manufacturers.js` 실행 및 검수로 131개 제조사 커버리지 확장(`guitars.official.expanded.json` / `guitars.catalog.json`)
   - `scripts/collect_reviews.js` 구현 및 공개 접근 가능한 리뷰/평점 수집(`backend/data/reviews.official.json`, `docs/CONTRACT.md` 3.2 배열 스키마 준수)
   - `scripts/export_static_bundle.js` 구현(`Store.java`와 동일한 중복 제거·리뷰 병합·제조사 `stats`로 `frontend/data/{guitars,manufacturers,used-market}.json` 생성)
   - `scripts/audit_catalog.js`에 리뷰 스키마·제조사 커버리지 검사 추가 및 `node scripts/audit_catalog.js --no-network` `error: 0` 통과
2. **프론트엔드 UI/UX 리뉴얼 (`frontend/`)**
   - `DESIGN.md`와 `frontend/css/style.css` `:root` 토큰 1:1 동기화 (Atmospheric Glass, `Pretendard` 웹폰트 로딩, 최신 CSS View Transitions / Scroll-driven Animations + `prefers-reduced-motion`, 오프라인 `.tp-*` 유지)
   - 접근성(`a11y-debugging`): 모든 주요 인터랙티브 요소 48×48px 히트 영역, WCAG AA 대비, `:focus-visible`, ARIA 보강
   - 제조사 커버리지(`manufacturers[].stats`) 탐색 UI + 카드/상세 평점·`reviewSummary`·`reviews.global` 탭 구현 + `i18n-dict.js` 4개 언어 동기화
3. **독립 QA 및 최종 감사**
   - Java 백엔드 모드(`./scripts/run.sh`) + 백엔드 없는 정적 모드(`python3 -m http.server` + `frontend/data/`) 모두 E2E 검증
   - `1440×900`, `768×1024`, `375×812` 뷰포트 + `ko`/`en` 다국어 + `a11y-debugging` 검사 통과

---

## 4. 로컬 실행 및 검증 명령
```bash
# 로컬 통합 서버 (Java 백엔드 + 정적 프론트엔드, http://localhost:8080)
./scripts/run.sh

# 카탈로그 무결성 검수
node scripts/audit_catalog.js --no-network

# JS 구문 검증
node --check frontend/js/*.js

# 정적 배포 번들 생성 (구현 완료 후)
node scripts/export_static_bundle.js
```
