---
name: google-responsive-visual-identity
description: >-
  Google AI 시대 시각 정체성(design.google/library/google-ai-era-visual-identity)과
  Google web.dev Learn Responsive Design(web.dev/learn/design) 원칙을 결합한
  시각 정체성·반응형 레이아웃 가이드 스킬. 레이아웃 개편, 반응형 깨짐 점검, AI 요약/추천 UI 시각 표현 시 사용한다.
---

# Google AI 시대 시각 정체성 & 반응형 레이아웃 스킬

공식 출처:
- Google Design: `https://design.google/library/google-ai-era-visual-identity`
- Google web.dev: `https://web.dev/learn/design`

## 1. AI 시대 시각 정체성 원칙 (Visual Identity)
- **Energy & Clarity**: AI 추천/리뷰 요약/필터 상태처럼 동적으로 계산·집계되는 영역은 과장된 장식 대신 절제된 반투명 레이어, 미세한 시그니처 그라디언트, 명확한 상태 신호로 표현한다.
- **시그니처 컬러 일관성**: 한 화면에 과도한 원색을 섞지 않고 주 브랜드 색(Single Dominant Hue)과 중립 서피스(Neutral Surface)를 중심으로 스캔 속도와 인지도(Scannability)를 높인다.
- **정보 위계 우선**: 시각적 효과는 항상 데이터 가독성(모델명, 원 통화 가격, 평점/리뷰 요약, 검증 상태 배지)을 보조해야 하며 가리지 않아야 한다.

## 2. 반응형 레이아웃 원칙 (Learn Responsive Design)
- **유동적 마크로/미크로 레이아웃**: CSS Grid (`repeat(auto-fill, minmax(min(100%, ...), 1fr))`)와 Flexbox를 조합해 `375px`(모바일), `768px`(태블릿), `1440px`(데스크톱) 전 구간에서 가로 스크롤(`scrollWidth > innerWidth`)이 발생하지 않게 한다.
- **Fluid Media & Typography**: `max-inline-size: 100%`, `aspect-ratio`, `clamp()` 기반 유동 타이포그래피, `min-width: 0` 및 `overflow-wrap: anywhere`로 긴 브랜드/모델명과 다국어(`ko`/`en`/`ja`/`zh`) 팽창에도 문단 틀어짐을 방지한다.
- **컨테이너 & 미디어 쿼리**: 뷰포트 크기뿐 아니라 컴포넌트 맥락(`@container`, `prefers-reduced-motion`, `prefers-contrast`, `hover: hover`)을 반영한다.
- **논리 속성 활용**: `inline-size`, `padding-inline`, `margin-block` 등 CSS Logical Properties를 우선 사용해 다국어/확장성을 확보한다.
