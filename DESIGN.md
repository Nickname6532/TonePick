---
version: alpha
name: TonePick Studio Glass
description: Atmospheric Glass inspired design system for TonePick electric guitar specification, blueprint comparison, and review archive.
colors:
  primary: "#3F6B2B"
  on-primary: "#FFFFFF"
  primary-hover: "#345A23"
  primary-container: "#EAF1DC"
  on-primary-container: "#2F4F1C"
  secondary: "#6B6330"
  on-secondary: "#FFFFFF"
  secondary-container: "#F1EEDA"
  on-secondary-container: "#4A4520"
  tertiary: "#DC2626"
  on-tertiary: "#FFFFFF"
  tertiary-container: "#FEF2F2"
  on-tertiary-container: "#B91C1C"
  success: "#047857"
  on-success: "#FFFFFF"
  success-container: "#E6F7EF"
  on-success-container: "#046C4E"
  warning: "#B45309"
  on-warning: "#FFFFFF"
  warning-container: "#FEF3C7"
  on-warning-container: "#92400E"
  error: "#DC2626"
  on-error: "#FFFFFF"
  error-container: "#FEF2F2"
  on-error-container: "#B91C1C"
  background: "#F5F5EC"
  on-background: "#1C2417"
  surface: "#FFFFFF"
  surface-glass: "rgba(255, 255, 255, 0.84)"
  surface-glass-strong: "rgba(255, 255, 255, 0.94)"
  surface-container-low: "#FAFAF4"
  surface-container: "#F0EFE4"
  surface-container-high: "#E4E2D2"
  on-surface: "#1C2417"
  on-surface-variant: "#3A4332"
  on-surface-muted: "#566050"
  outline: "#CFCDB9"
  outline-variant: "#E4E2D2"
  glass-border: "rgba(255, 255, 255, 0.72)"
  blueprint-canvas: "#0B1326"
  blueprint-grid: "rgba(148, 163, 184, 0.14)"
  blueprint-a: "#3B82F6"
  blueprint-b: "#F43F5E"
  on-blueprint: "#DAE2FD"
guitar-type:
  electric:
    accent: "#2A2F3C"
    accent-soft: "#E8EAF0"
    accent-ink: "#1B1F2A"
    accent-glow: "#D69A1E"
    surface: "#F1F2F6"
  acoustic:
    accent: "#8A5428"
    accent-soft: "#F6ECDD"
    accent-ink: "#5A3412"
    accent-glow: "#C98F54"
    surface: "#FBF5EA"
typography:
  display-hero:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 28px
    fontWeight: 800
    lineHeight: 1.25
    letterSpacing: -0.03em
  headline-md:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 20px
    fontWeight: 800
    lineHeight: 1.32
    letterSpacing: -0.02em
  body-md:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 15px
    fontWeight: 500
    lineHeight: 1.55
    letterSpacing: -0.01em
  body-sm:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 13.5px
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: 0em
  label-md:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 13px
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: -0.005em
rounded:
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  2xl: 24px
  full: 9999px
spacing:
  unit: 8px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  container-max: 1240px
  tap-target-min: 48px
motion:
  state-change:
    duration: 160ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.3, 0, 1, 1)"
  view-transition:
    duration: 200ms
    delay: 0ms
    timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)"
components:
  header-glass:
    backgroundColor: "rgba(255, 255, 255, 0.80)"
    textColor: "{colors.on-surface}"
    height: 68px
    padding: 12px
  card-glass:
    backgroundColor: "{colors.surface-glass}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.xl}"
    padding: 20px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 48px
    padding: 16px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-soft:
    backgroundColor: "{colors.primary-container}"
    textColor: "{colors.on-primary-container}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 48px
    padding: 16px
  input-control:
    backgroundColor: "{colors.surface-container-low}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
    height: 48px
    padding: 12px
  blueprint-stage:
    backgroundColor: "{colors.blueprint-canvas}"
    textColor: "{colors.on-blueprint}"
    rounded: "{rounded.xl}"
    padding: 16px
---

# Design System: TonePick Studio Glass

## Overview

TonePick is a precision electric guitar specification catalog, real-ratio blueprint overlay workbench, and structured review archive. Its visual language fuses **Atmospheric Glass** depth with Google's **AI-Era Visual Identity ("Energy & Clarity")**: a crisp, architectural daylight studio canvas illuminated by restrained ambient refraction, paired with frosted crystalline card surfaces and a dark deep-navy blueprint stage for exact physical comparisons.

Because TonePick is a data-dense discovery workspace rather than a marketing brochure, the interface opens directly into live search, manufacturer coverage, filtering, and catalog cards. Visual craft serves scanning speed and trust: verified specifications, original-currency pricing, star ratings, and AI review summaries stand out with unmistakable hierarchy while honest empty states clearly distinguish verified data from unavailable assets.

## Colors

The color system consolidates TonePick's legacy light gray/blue palette into a WCAG AA-compliant **Cool Studio Alabaster + Studio Cobalt** palette. Every text-on-surface pairing meets or exceeds **4.5:1** contrast (3:1 for large text and UI boundaries).

### Primary Foundation
- **Cool Studio Alabaster (`#F4F6FA`)**: Root page canvas, gently layered with a top-edge radial atmospheric aura (`rgba(37, 99, 235, 0.08)` and `rgba(14, 165, 233, 0.06)`) that gives frosted surfaces subtle luminous depth without washing out text.
- **Pure Studio White (`#FFFFFF`) & Frosted Glass (`rgba(255, 255, 255, 0.84)`)**: Primary card and panel surfaces, bounded by crisp hairline edges (`#E2E8F0`) and inner top-edge light refraction (`rgba(255, 255, 255, 0.72)`).
- **Architectural Mist (`#F8FAFC` / `#F1F5F9`)**: Secondary recessed wells for form inputs, spec tiles, verification blocks, and table headers.
- **Midnight Blueprint Navy (`#0B1326`)**: Dedicated high-contrast dark stage inspired by the Atmospheric Glass reference for real-ratio blueprint overlay comparison (`#DAE2FD` primary ink, `#3B82F6` Guitar A tint, `#F43F5E` Guitar B tint).

### Accent & Interactive
- **Studio Cobalt (`#2563EB`)**: Single dominant brand hue for primary actions, active tabs, selected filters, prices, and focus indicators (contrast `5.17:1` against white).
- **Deep Cobalt (`#1D4ED8`)**: Hover/pressed state for primary buttons and high-contrast ink inside soft cobalt containers (`#EBF2FF`, contrast `5.9:1`).

### Typography & Text Hierarchy
- **Deep Studio Ink (`#0F172A`)**: Primary headings, model names, and critical spec values (`17.8:1` on white).
- **Slate Charcoal (`#334155`)**: Body copy, review excerpts, and secondary labels (`10.7:1` on white).
- **Muted Technical Slate (`#526071`)**: Metadata captions, spec keys, and timestamps (upgraded from legacy `#8B95A1` to achieve `6.2:1` on white, passing WCAG AA across all surfaces).

### Functional States
- **Verified Emerald (`#046C4E` on `#E6F7EF`)**: On-sale status, pros lists, and integrity check pass states (`6.1:1`).
- **Studio Crimson (`#B91C1C` on `#FEF2F2`)**: Coral Blueprint B accent, cons lists, danger actions, and killswitch/replaced-parts callouts (`6.0:1`).
- **Warm Amber (`#92400E` on `#FEF3C7`)**: Average rating stars, used-listing badges, and pending admin review indicators (`6.8:1`).

### CSS Custom Property 1:1 Synchronization
`frontend/css/style.css` maps every `DESIGN.md` token directly onto `:root` semantic variables (`--color-primary`, `--color-surface-glass`, `--color-on-surface`, etc.) and preserves legacy aliases (`--toss-blue`, `--bg-page`, `--text-muted`, etc.) so inline styles and offline fallbacks stay synchronized.

## Typography

TonePick uses a single versatile sans-serif family across weights—**Pretendard Variable** (loaded via `jsdelivr` CDN with `preconnect`) backed by native OS CJK/Latin stacks (`-apple-system`, `BlinkMacSystemFont`, `Apple SD Gothic Neo`, `Inter`, `Segoe UI`, `Hiragino Sans`, `PingFang SC`)—ensuring clean rendering even offline or in restricted networks.

### Discipline & Scale
- **3-Size Body Discipline**: Beyond the display heading (`clamp(22px, 3vw, 28px)`) and navbar brand wordmark (`17px`), all body prose, cards, tables, and controls stay within three disciplined tiers:
  - **Heading / Card Title (`16px–20px`, 800 weight, `-0.02em` tracking)**
  - **Body / Control (`14px–15px`, 500–600 weight, `1.5` line-height)**
  - **Compact Spec / Label (`13px`, 600–700 weight, `1.35` line-height)**
- **Numeric Precision**: Prices, millimeter dimensions (`984×325mm`), star ratings (`4.7 / 5`), and counts use `font-variant-numeric: tabular-nums` instead of introducing a third monospace font. (Monospace is restricted solely to the raw JSON/CSV ingestion `<textarea>`.)
- **Multilingual Wrapping (`ko` / `en` / `ja` / `zh`)**:
  - Korean (`html[lang="ko"]`) uses `word-break: keep-all` to prevent awkward mid-word breaks.
  - English, Japanese, and Chinese switch to `word-break: normal; line-break: auto;` with dedicated CJK font stacks (`Hiragino Sans` / `Yu Gothic` for `ja`, `PingFang SC` / `Microsoft YaHei` for `zh`).
  - All grid/flex items enforce `min-width: 0` and `overflow-wrap: anywhere` to guarantee zero horizontal overflow with long model names or translated strings.

## Layout

TonePick uses a **Fluid Single-Container Architecture** (`max-inline-size: 1240px`) anchored on an **8px spacing rhythm** (with 4px half-steps for micro-alignment) and CSS Logical Properties (`padding-inline`, `margin-block`, `min-block-size`, `min-inline-size`).

### Responsive Breakpoints & Grids
- **Mobile (`375px` / `< 640px`)**: Single-column guitar grid, 2-column filter grid, single-column detail/compare stack, sticky bottom navigation bar (`padding-bottom` accounts for `env(safe-area-inset-bottom)`), compact wrapping header with zero horizontal scroll (`scrollWidth <= innerWidth`).
- **Tablet (`768px` / `640px–1023px`)**: 2-column guitar grid, 3-column filter grid, 2-column detail and compare selectors, desktop navigation bar activates at `768px`.
- **Desktop (`1440px` / `>= 1024px`)**: 3-column guitar grid, 5-column filter grid, spacious single-line header navigation with clear visual separation between brand wordmark, primary view tabs, and utility controls.
- **Container Readiness**: Card grids and summary panels apply `container-type: inline-size` where appropriate so internal stats adapt cleanly regardless of parent column width.

## Elevation & Depth

Depth follows a restrained **3-Tier Atmospheric Glass Stack** calibrated for daylight readability:

1. **Level 0 — Studio Canvas (`#F4F6FA`)**: Cool alabaster base with a subtle top-horizon radial cobalt/cyan refraction gradient.
2. **Level 1 — Frosted Surface Cards & Sticky Header**: `background: rgba(255, 255, 255, 0.84)`, `backdrop-filter: blur(16px) saturate(140%)`, `1px solid rgba(203, 213, 225, 0.65)`, top inner specular highlight `inset 0 1px 0 rgba(255, 255, 255, 0.85)`, and soft ambient shadow `0 4px 20px rgba(15, 23, 42, 0.05)`.
3. **Level 2 — Elevated Modals & AI/Review Focus Cards**: Stronger opacity (`rgba(255, 255, 255, 0.95)`), deeper blur (`backdrop-filter: blur(28px)`), subtle Studio Cobalt edge accent (`rgba(37, 99, 235, 0.28)`), and lifted shadow (`0 24px 64px rgba(15, 23, 42, 0.18)`).

When `backdrop-filter` is unsupported or `prefers-reduced-transparency: reduce` is enabled, surfaces gracefully fall back to opaque `#FFFFFF` with crisp `#CBD5E1` borders.

## Shapes

- **Cards & Primary Panels**: `20px` (`--radius-card`)
- **Modals**: `24px` (`--radius-modal`)
- **Buttons, Selects, & Inputs**: `12px–14px` (`--radius-btn` / `--radius-control`)
- **Filter Chips, Manufacturer Pills, & Status Indicators**: `9999px` (`--radius-full`)
- **Media & Spec Wells**: `14px–16px` nested cleanly inside `20px` outer cards for optical concentricity.

## Motion & Micro-interaction

Motion communicates state and spatial continuity without slowing down catalog exploration.

- **Interactive Transitions**: Explicit property transitions only (`background-color`, `border-color`, `color`, `transform`, `box-shadow`, `opacity`) at `140ms–240ms` using `cubic-bezier(0.22, 1, 0.36, 1)` (ease-out). Only `transform` / `opacity` are animated for movement; colors may cross-fade. Never use `transition: all` and never use infinite animations (no looping skeleton shimmer).
- **View Transitions (Progressive Enhancement)**: SPA view switches (`explore`, `detail`, `compare`, `used`, `mypage`, `admin`) wrap DOM updates in `document.startViewTransition` when supported and `prefers-reduced-motion: no-preference` is active, routing keyboard focus to the destination heading on completion. The header keeps a fixed `view-transition-name` (`tp-header`, no animation) and only `#mainContent` (`tp-main`) fades out in `140ms` and in with an `8px` upward slide over `220ms`. Without the API, `app.js` plays the same fade + 8px slide (`.tp-view-enter`, `200ms`) on the newly shown view.
- **Scroll-Driven Animations (Progressive Enhancement)**:
  - A hairline top scroll progress indicator uses `@supports (animation-timeline: scroll())` under `@media (prefers-reduced-motion: no-preference)`.
  - Catalog cards entering the viewport apply a subtle compositor-only reveal (`opacity`, `transform`) under `@supports ((animation-timeline: view()) and (animation-range: entry))` and `@media (prefers-reduced-motion: no-preference)`, while defaulting to `opacity: 1` at rest.
- **Reduced Motion**: Under `@media (prefers-reduced-motion: reduce)`, all view-transition animations, scroll-driven effects, and spatial translations are suppressed while preserving immediate state color feedback.

## Guitar Type Accent (Electric / Acoustic)

The user picks a guitar type first (quiz step 1 or the type switch on Explore / Used views). The choice is stored in `localStorage` (`tonepick.guitarType.v1`) and mirrored on `<html data-guitar-type="electric|acoustic">`, which swaps only the **accent** tokens below. The green/khaki Toss-style foundation (`primary`, `secondary`, surfaces, neutrals) is unchanged.

| Token (`:root`) | Electric (dark stage / metal) | Acoustic (warm wood / nature) |
| --- | --- | --- |
| `--type-*-accent` | `#2A2F3C` charcoal steel (13:1 on white) | `#8A5428` walnut (6.0:1 on white) |
| `--type-*-soft` | `#E8EAF0` | `#F6ECDD` |
| `--type-*-ink` | `#1B1F2A` | `#5A3412` |
| `--type-*-glow` | `#D69A1E` amber stage light | `#C98F54` honey wood |
| `--type-*-surface` | `#F1F2F6` photo placeholder | `#FBF5EA` photo placeholder |

Active aliases `--type-accent`, `--type-accent-soft`, `--type-accent-ink`, `--type-accent-glow`, `--type-accent-surface` follow the current type. Used for: header 3px accent line, hero card gradient end, product photo placeholder, type switch pressed state, quiz type cards. Never used for primary buttons or body text.

Type-specific content (the data has no `guitarType` field yet, so `js/guitar-type.js` infers it and prefers `guitarType` / `acousticSubtype` when present; undeterminable entries stay `unknown` and appear under both types): different quiz question sets, filters (acoustic: strings/pickup, body size; electric: body shape, bridge, frets, knobs, killswitch), and detail spec rows.

## Voice & Content Strategy

- **Tone of Voice**: Technical, honest, and concise. Lead with verifiable specs, real measurements, original currencies, and real community/retail sources. Avoid marketing hype or exaggerated superlatives.
- **Capitalization**: Sentence case across English UI labels, buttons, table headers, and headings.
- **Honest Provenance**:
  - Never invent prices, convert currencies arbitrarily, fabricate guitar photos, or draw placeholder silhouettes.
  - Missing assets display explicit, dignified notices (`공식 이미지 미로드 (임시 그림 미사용)`, `도면 없음`).
  - Static deployment read-only mode displays a clear, non-destructive notice (`정적 테스트 배포 모드에서는 읽기 전용입니다`).
- **4-Language Parity**: Every visible UI label, ARIA label, dynamic count pattern, and toast message is synchronized across `ko`, `en`, `ja`, and `zh` in `frontend/js/i18n-dict.js` and `frontend/js/i18n.js`.

## Components

### Header & Navigation
- Frosted glass sticky header (`min-height: 68px`) with distinct brand wordmark (`TonePick`), single-line desktop nav (`aria-current="page"` on active view), and utility cluster (language toggle/select, verified data, request guitar, auth).
- Mobile bottom navigation (`<= 767px`) with 48px+ tall touch targets and safe-area padding.

### Manufacturer Coverage Strip
- Placed at the top of `#view-explore` below the workspace header, surfacing `manufacturers[].stats` (`modelCount`, `pricedCount`, `reviewedCount`) across all 131+ registered brands.
- Includes origin segmented filter (`전체` / `해외` / `국산`), horizontal quick-pick brand pills for active brands, and an expandable full-directory drawer with instant brand search and coverage metrics. Clicking any brand toggles the brand filter immediately.

### Guitar Card
- Frosted glass container with hover elevation (`translateY(-2px)` under hover-capable pointers).
- Top bar: brand & tier metadata + accessible `48×48px` Like/Save controls (`aria-pressed`).
- Media frame: real official photo (`object-fit: contain`) or honest `buildHonestNoPhotoBox`, with sale status badge and key specs.
- Body: model title, original-currency price (`tabular-nums`), optional honest rating/review badge (`★ 4.7 · 리뷰 42건`, rendered only when `reviewSummary` is present), and compact wood/scale/hardware metadata.
- Footer actions: Detail (`리뷰 AI요약 · 스펙`), Blueprint Compare toggle, and external Official/Used link (`rel="noopener noreferrer"`).

### Detail Page & Review / AI Summary Cards
- Dedicated hash-routed page (`#/guitar/<id>`) with scroll restoration on back navigation.
- **Review Summary Card** (rendered when `reviewSummary` exists): displays average rating (`avgRating / ratingScale`), total `reviewCount`, verified date, one-line `verdict`, structured pros/cons, `bestFor`, and clickable external `sources[]` badges with source rating, count, and excerpt.
- **Community & Global Review Tabs** (`role="tablist"`): switches cleanly between `뮬(Mule)`, `디시 일렉갤`, and `해외·공식(global)` with per-source review counts, coexisting seamlessly with the collapsible **AI Core Summary** panel (`#runAiSummaryBtn`, `aria-expanded`).

### Accessibility & Touch Target Contract
- Every interactive control (buttons, tabs, filter chips, brand strip pills, modal close buttons, like/save buttons, switch, mobile bottom nav items, and form selects/inputs) maintains a minimum **48×48px** clickable/tappable hit area (`min-block-size: 48px; min-inline-size: 48px`).
- All form inputs and `<select>` filters have explicit `<label for="...">` associations.
- All modal dialogs implement `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, Escape dismissal, backdrop click dismissal, focus entry on open, and focus restoration on close.
- Focus rings use `:focus-visible` with `3px solid #2563EB` and `2px` offset (`forced-colors` compatible).

## Do's and Don'ts

- **Do** synchronize every `:root` token in `frontend/css/style.css` 1:1 with the YAML tokens in `DESIGN.md`.
- **Do** maintain complete offline `.tp-*` layout fallbacks in `frontend/css/style.css` so blocking the Tailwind CDN never breaks spacing, flex/grid columns, or responsiveness.
- **Do** escape all external and user-provided strings with `escapeHtml()` and validate URLs with `safeUrl()` before DOM insertion.
- **Do** preserve original currencies (`KRW`, `USD`, `EUR`, `JPY`, `GBP`) without adding arbitrary exchange-rate conversions.
- **Don't** introduce bundlers, build pipelines, or frontend frameworks (React, Vue, Vite, Webpack).
- **Don't** generate fake guitar product images, hand-drawn silhouette fallbacks, or synthetic ratings/reviews when source data is absent.
- **Don't** use `transition: all`, `< 4.5:1` text contrast, orphaned form inputs, or `< 48px` touch targets on primary interactive controls.

---

## Stitch Generation Notes

### Language to Use
- **Atmosphere**: "Daylight Studio Atmospheric Glass", "crisp cool alabaster canvas with soft cobalt refraction", "frosted crystalline cards with 1px specular edges", "deep midnight navy blueprint technical stage".
- **Information Density**: "Precision electric guitar catalog workspace with immediate search, manufacturer coverage pills, scannable spec cards, and tabular numeric pricing and ratings."

### Color References
- Cool Studio Alabaster (`#F4F6FA`) for page background
- Frosted Studio Glass (`rgba(255, 255, 255, 0.84)`) for cards and sticky navigation
- Studio Cobalt (`#2563EB`) and Deep Cobalt (`#1D4ED8`) for primary CTAs, active filters, and pricing
- Deep Studio Ink (`#0F172A`), Slate Charcoal (`#334155`), and Muted Technical Slate (`#526071`) for text hierarchy
- Midnight Blueprint Navy (`#0B1326`) with Blueprint Blue (`#3B82F6`) and Coral Red (`#F43F5E`) for dual blueprint comparison

### Component Prompts
1. **Explore Workspace**: "Desktop web catalog workspace on a Cool Studio Alabaster (#F4F6FA) canvas with a subtle top cobalt atmospheric glow. Single-line frosted glass sticky header with bold TonePick wordmark, navigation tabs, and 48px-tall utility controls. Compact manufacturer coverage strip showing brand chips with model counts above a 3-column grid of frosted glass guitar cards displaying official product photos, original-currency prices in tabular numbers, star rating pills, and 48px action buttons."
2. **Detail & Review Summary Panel**: "Electric guitar detail page featuring a frosted glass Review Summary card with a Studio Cobalt (#2563EB) hairline border, bold average star rating, pros/cons two-column tinted wells (emerald #E6F7EF and rose #FEF2F2), clickable retail source badges, and a 3-tab review switcher (Mule, DC, Global) paired with an expandable AI summary."

---

## Media Prompting Appendix (Nano Banana & Veo 3.1)

> **Integrity Rule**: AI-generated visuals are strictly restricted to non-catalog decorative brand assets (e.g., studio hero mood backdrops, empty-state atmospheric graphics, social preview banners). **Never** use AI-generated images to fabricate or replace real electric guitar product photos or official manufacturer blueprints.

### 1. Nano Banana — Brand Studio Backdrop Prompt
- **Formula**: `[Subject] + [Action/Pose] + [Setting/Environment] + [Composition & Camera] + [Lighting & Atmosphere] + [Style/Material] + [Color Palette from DESIGN.md] + [Constraints]`
- **Prompt**:
  > An abstract architectural still life of translucent frosted glass acoustic baffles and brushed anodized aluminum calibration rulers resting smoothly on a matte alabaster studio workbench, captured at a subtle 30-degree isometric angle with a 50mm lens and shallow depth of field. Soft diffused northern daylight creates gentle Studio Cobalt (#2563EB) and cool cyan refractions along polished glass bevels against a Cool Studio Alabaster (#F4F6FA) and Architectural Mist (#F1F5F9) background. Clean industrial editorial photography with fine satin metal and crystalline glass micro-textures, generous negative space across the upper-left two-thirds for high-contrast typography, zero text, zero logos, and no recognizable brand-specific electric guitar silhouette.
- **Recommended Aspect Ratios**: `16:9` (social/OG banner), `21:9` (ambient header background strip).

### 2. Nano Banana — Empty-State & Blueprint Mood Graphic Prompt
- **Prompt**:
  > Minimalist technical studio composition of a luminous Midnight Blueprint Navy (#0B1326) frosted acrylic sheet etched with fine millimeter calibration grid lines and two delicate intersecting cobalt (#3B82F6) and coral (#F43F5E) light refractions, shot top-down with crisp macro focus and soft rim lighting. Ultra-clean geometric glassmorphism aesthetic matching TonePick Studio Glass, no text, no numbers, no fictional guitar body drawings.
- **Recommended Aspect Ratio**: `16:9` or `3:2`.

### 3. Veo 3.1 — Ambient Studio Motion Loop Prompt
- **Formula**: `[Cinematography / Camera Motion] + [Subject] + [Action] + [Context / Setting] + [Style & Lighting] + [Audio / Ambience]`
- **Prompt**:
  > Slow, steady macro dolly-in with a subtle rack focus across layered frosted glass panels and brushed aluminum studio gauges inside a minimalist sunlit luthier sound lab. Soft beams of Studio Cobalt (#2563EB) and clear white daylight drift smoothly across the beveled glass edges, casting calm crystalline caustics onto a Cool Studio Alabaster (#F4F6FA) surface. High-key editorial cinematography with ultra-smooth 24fps motion and consistent frame lighting. Subtle warm studio room ambience accompanied by a single gentle, clean electric guitar harmonic chord fading softly into silence.
- **Web Integration Requirements**: Embed with `muted playsinline loop`, provide a static high-contrast poster image, and freeze/swap to the static poster automatically under `@media (prefers-reduced-motion: reduce)`.
