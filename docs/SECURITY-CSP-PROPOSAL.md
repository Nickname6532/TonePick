# CSP 도입 제안 (Report-Only 초안) — 코드 미적용

> 상태: **제안만 작성, 서버 코드 미적용.** 독립 보안 QA P1(CSP 부재) 대응안이며, 적용은 별도 지시 후 진행한다.

## 1. 현재 응답 헤더 (2026-12-14, 포트 8083 실측)

| 헤더 | 값 |
| :--- | :--- |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Frame-Options` | `DENY` |
| `Content-Security-Policy` | 없음 |

## 2. 프론트엔드 리소스 조사 결과 (`frontend/index.html`, `frontend/js/*`)

| 종류 | 출처 | 근거 |
| :--- | :--- | :--- |
| 스크립트(자체) | `'self'` | `js/*.js` 8개 (`tp-svelte.js` 포함) |
| 스크립트(외부) | `https://cdn.tailwindcss.com` | Tailwind Play CDN `<script src="https://cdn.tailwindcss.com/3.4.17">` |
| 스크립트(인라인) | 1개 | `<head>` 부트 뷰 스크립트 — 해시 `'sha256-Li/uRsM6ZEw0xtbzys/Qi9ZqYeaZ9+z55cySsfNUCi4='` (파일 수정 시 재계산 필요) |
| 스타일(자체) | `'self'` | `css/style.css`, `css/quiz.css` |
| 스타일(외부) | `https://cdn.jsdelivr.net` | Pretendard 웹폰트 CSS |
| 스타일(인라인) | `'unsafe-inline'` 필요 | Tailwind CDN 이 `<style>` 을 주입하고 `app.js` 가 `style="…"` 속성을 대량 생성 |
| 폰트 | `https://cdn.jsdelivr.net` | Pretendard 서브셋 woff2 |
| 이미지 | `'self' data: blob: https:` | 카탈로그 `imageUrl` 이 제조사 호스트 다수(예: `www.fmicassets.com`), 사용자 도면 업로드는 `data:image/` |
| 연결(fetch) | `'self'` | `/api/*`, `data/*.json` 만 호출 (타 출처 fetch 없음) |
| 프레임/오브젝트 | 없음 | 임베드 없음 |

## 3. Report-Only 초안 헤더

```
Content-Security-Policy-Report-Only:
  default-src 'self';
  script-src 'self' https://cdn.tailwindcss.com 'sha256-Li/uRsM6ZEw0xtbzys/Qi9ZqYeaZ9+z55cySsfNUCi4=';
  style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net;
  font-src 'self' https://cdn.jsdelivr.net;
  img-src 'self' data: blob: https:;
  connect-src 'self';
  object-src 'none';
  base-uri 'none';
  form-action 'self';
  frame-ancestors 'none';
  frame-src 'none';
  report-to csp-endpoint
```

```
Reporting-Endpoints: csp-endpoint="/api/csp-report"
```

- `report-to` 수신 엔드포인트(`/api/csp-report`)는 아직 없다. 구현 전에는 `report-to`/`Reporting-Endpoints` 줄을 빼고 브라우저 콘솔 위반 로그로 1차 검증한다.
- `frame-ancestors 'none'` 은 기존 `X-Frame-Options: DENY` 와 동일 의도다(둘 다 유지).

## 4. 단계적 적용 순서 제안

1. **Report-Only 배포** → 콘솔/리포트로 위반 수집 (1주).
2. 위반이 없으면 `Content-Security-Policy` 로 전환. 스크립트 인라인 해시는 `index.html` 변경 시마다 갱신(빌드 단계가 없으므로 `scripts/` 에 해시 계산 스크립트 추가 권장).
3. 강화 과제 (별도 일감):
   - Tailwind Play CDN 제거(`.tp-*` 로컬 CSS 로 대체하거나 빌드된 CSS 커밋) → `script-src` 에서 외부 출처 삭제. 단 "무빌드·무의존성" 원칙과 협의 필요.
   - 인라인 `style` 속성 제거 후 `style-src` 에서 `'unsafe-inline'` 삭제.
   - Pretendard 폰트를 `frontend/` 로 자체 호스팅하면 `cdn.jsdelivr.net` 삭제.
   - `img-src https:` 를 제조사 이미지 프록시/허용 목록으로 축소.
4. 추가 헤더 후보: `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, HTTPS 배포 시 `Strict-Transport-Security`.

## 5. 주의

- Cloudflare Pages 정적 배포는 서버 헤더가 아니라 `frontend/_headers` 파일로 같은 정책을 지정해야 한다(현재 파일 없음).
- Tailwind Play CDN 이 런타임에 추가 출처를 요구하는지는 Report-Only 단계에서 실측으로 확인한다(이 문서의 목록은 소스 정적 조사 기준).
