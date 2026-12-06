---
name: ui-ux-inspector
description: >-
  TonePick 프로젝트의 내부 페이지별 동작, 프레임/레이아웃, 문단 틀어짐, 이미지·도면,
  폰트/타이포그래피, UI/UX 품질을 전담 점검하고 수정하는 프론트엔드 QA 및 UI/UX 전문 스킬.
  페이지 동작 오류, 반응형 깨짐, 텍스트 줄바꿈/넘침, 이미지 깨짐, 웹폰트/다국어(ko/en/ja/zh) 깨짐,
  UI/UX 개선 점검 시 사용한다.
---

# TonePick UI/UX · 레이아웃 · 페이지 동작 전담 점검 (`ui-ux-inspector`)

상세 체크리스트 및 6대 점검 영역은 프로젝트 원본 문서 [.agents/agents/ui-ux-inspector.md](../../.agents/agents/ui-ux-inspector.md)를 그대로 따릅니다.

## 핵심 점검 절차
1. `frontend/index.html`, `frontend/css/style.css`, `frontend/js/app.js`, `frontend/js/i18n.js`, `frontend/js/i18n-dict.js` 및 `DESIGN.md`를 확인한다.
2. `./scripts/run.sh` (또는 정적 폴백 모드 `python3 -m http.server`)로 서버를 띄우고 Orca 내장 브라우저(`orca-cli`)로 `1440×900`, `768×1024`, `375×812` 뷰포트와 `ko`/`en` 다국어를 실측한다.
3. 수평 오버플로(`scrollWidth > innerWidth`), 깨진 이미지(`naturalWidth === 0`), `Pretendard` 폰트 로딩, 콘솔 에러, `a11y-debugging` 기준(48×48 히트 영역, WCAG AA 대비, `:focus-visible`, ARIA)을 검증한다.
4. 모든 이슈는 `심각도 / 분류 / 위치 / 현상 및 원인 / 해결 방안 및 재검증 결과` 형식으로 보고한다.
