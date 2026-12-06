---
name: design-md-system
description: >-
  Google Labs DESIGN.md 규격(spec.md)과 Atmospheric Glass 레퍼런스(DESIGN.md)를 기반으로
  프로젝트의 색상, 타이포그래피, 간격, 컴포넌트, 모션, 반응형 명세를 고정하는 디자인 시스템 스킬.
  프로젝트의 DESIGN.md 작성, 디자인 토큰 정비, UI 일관성 검증 시 사용한다.
---

# DESIGN.md 디자인 시스템 스킬

출처 (Google Labs 공식):
- `https://github.com/google-labs-code/design.md/blob/main/docs/spec.md` → [references/spec.md](./references/spec.md)
- `https://github.com/google-labs-code/design.md/blob/main/examples/atmospheric-glass/DESIGN.md` → [references/atmospheric-glass-DESIGN.md](./references/atmospheric-glass-DESIGN.md)

## 작업 절차
1. [references/spec.md](./references/spec.md)의 표준 섹션 구조와 토큰 명명 규칙을 먼저 확인한다.
2. [references/atmospheric-glass-DESIGN.md](./references/atmospheric-glass-DESIGN.md)의 반투명 레이어(Atmospheric Glass), 깊이감, 대비, 타이포그래피 위계 예시를 참고해 프로젝트 브랜드 성격에 맞게 재해석한다.
3. 프로젝트 루트 `DESIGN.md`에 다음 항목을 빠짐없이 고정한다:
   - Visual Theme & Atmosphere
   - Color Palette & Semantic Roles (라이트/다크 또는 주요 서피스/텍스트/보더/강조색 + WCAG AA 이상 대비 확인)
   - Typography Rules (다국어 ko/en/ja/zh 폰트 스택, 크기/행간/자간 위계)
   - Spacing, Radius, Elevation & Glass/Surface Rules
   - Component Stylings (카드, 필터 바, 테이블, 배지, 모달, 도면 스테이지, 빈 상태)
   - Layout, Responsive Breakpoints & Motion (`prefers-reduced-motion` 준수)
   - Do's & Don'ts (오프라인 `.tp-*` 폴백 유지, 정직한 빈 상태 유지 등 프로젝트 절대 원칙 포함)
4. `frontend/css/style.css`의 `:root` CSS Custom Properties가 `DESIGN.md`와 1:1로 일치하도록 유지한다.
