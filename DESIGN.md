---
version: "2.0"
name: TonePick Studio Workbench
description: Solid-surface and hairline design system for TonePick guitar specification, blueprint comparison, and review archive. Polished with unslop (Damir Sokolovsky, @heydamir, CC BY 4.0).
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
  surface-container-low: "#FAFAF4"
  surface-container: "#F0EFE4"
  surface-container-high: "#E4E2D2"
  on-surface: "#1C2417"
  on-surface-variant: "#3A4332"
  on-surface-muted: "#566050"
  outline: "#CFCDB9"
  outline-variant: "#E4E2D2"
  hairline: "rgba(28, 36, 23, 0.08)"
  hairline-strong: "rgba(28, 36, 23, 0.14)"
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
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: -0.02em
  headline-md:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1.32
    letterSpacing: -0.015em
  body-md:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: 0em
  body-sm:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0em
  label-md:
    fontFamily: "Pretendard Variable, Pretendard, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Inter, Segoe UI, sans-serif"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: 0em
rounded:
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  2xl: 24px
  full: 9999px
spacing:
  unit: 4px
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
  header-surface:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    borderColor: "{colors.hairline}"
    height: 68px
    padding: 8px
  card-surface:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    borderColor: "{colors.hairline}"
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

# Design System: TonePick Studio Workbench

> **Attribution**: Visual polish principles incorporate **unslop** by Damir Sokolovsky ([@heydamir](https://x.com/heydamir), [heydamir.design/unslop](https://heydamir.design/unslop)), licensed under **CC BY 4.0**.

## Overview & Direction

- **Product**: A precision electric and acoustic guitar catalog, true-scale blueprint overlay workbench, and verified review archive for players comparing specs and dimensions.
- **Character**: Exact, workshop-warm, unhurried.
- **World**: Luthier workbench and technical blueprint paper—quiet warm-tinted neutrals in the chrome, with visual richness concentrated in real official guitar photos and the dark navy blueprint overlay stage.
- **Moments**: Real product photography inside tinted guitar-type frames and the Midnight Blueprint Navy (`#0B1326`) dual overlay comparison stage.
- **Signature**: Solid 2px guitar-type top/header indicator line and solid switcher swatches distinguishing Electric (charcoal steel + stage amber) from Acoustic (walnut + honey wood).

Because TonePick is a data-dense discovery workspace rather than a marketing brochure, surfaces stay opaque and quiet (**Solid Surface + Hairline**) without ambient radial washes, `backdrop-filter` glass blur, multi-hue chrome gradients, or colored drop shadows.

## Rule Hierarchy (Non-Negotiable Precedence)

Where general visual-polish conventions (including `unslop` defaults for Latin web apps) conflict with accessibility or Korean/CJK legibility, the following rules **always take precedence**:

1. **WCAG AA Contrast**: All normal text achieves >= `4.5:1` contrast (large text and UI boundaries >= `3:1`).
2. **48×48px Minimum Touch Targets**: Every primary interactive control (buttons, nav tabs, selects, inputs, switches, pagination buttons, brand pills, favorite/save controls, modal close buttons) maintains `min-block-size: 48px` and `min-inline-size: 48px` (`--tap-target-min: 48px`). Compact 32–36px control rules do not override this.
3. **Korean / CJK Heading Weight (600–700)**: Per `unslop/references/cjk.md`, dense Hangul/Kanji/Hanzi strokes require `600` to `700` heading weight to separate cleanly from `400`–`500` body copy (never `800`–`900`). Latin `400`–`500` heading defaults do not override CJK legibility.
4. **Keyboard Focus & Reduced Motion**: Visible `3px solid` `:focus-visible` outlines (`forced-colors` compatible) and full `@media (prefers-reduced-motion: reduce)` suppression are mandatory.
5. **Functional Blueprint Shadows**: The blueprint overlay stage (`#0B1326`) retains its functional `drop-shadow` outline filters on `.tp-bp-img-a` and `.tp-bp-img-b` so overlapping Guitar A and Guitar B silhouettes remain distinguishable.

## Colors

TonePick uses a single warm-neutral workshop ramp (`#F5F5EC` canvas, `#FFFFFF` solid surfaces, `#1C2417` ink) paired with one restrained forest-green primary accent (`#3F6B2B`) and semantic state tints.

### Primary Foundation (Solid Surface + Hairline)
- **Workshop Canvas (`#F5F5EC`)**: Plain, solid root page background with zero radial color washes or decorative blobs.
- **Solid Surface (`#FFFFFF`)**: Opaque cards, sticky header, modals, and mobile bottom bar—no `backdrop-filter` translucency—bounded by quiet hairline borders (`rgba(28, 36, 23, 0.08)` / `#E4E2D2`).
- **Recessed Surface Wells (`#FAFAF4` / `#F0EFE4` / `#E4E2D2`)**: Secondary solid containers for inputs, filter controls, well callouts, and table headers.
- **Midnight Blueprint Navy (`#0B1326`)**: Dedicated high-contrast dark technical stage for true-scale blueprint comparison (`#DAE2FD` primary ink, `#3B82F6` Guitar A tint, `#F43F5E` Guitar B tint).

### Brand Accent & Semantic States
- **Forest Primary (`#3F6B2B`, hover `#345A23`)**: Single dominant brand accent for primary actions, active selections, focus rings, and prices (`6.0:1+` on white; `#2F4F1C` ink on `#EAF1DC` soft container).
- **Khaki Secondary (`#6B6330`, container `#F1EEDA`, ink `#4A4520`)**: Quiet supporting container for quiz summary chips and save prompts.
- **Verified Emerald (`#046C4E` on `#E6F7EF`)**: On-sale status, pros lists, and match indicators.
- **Studio Crimson (`#B91C1C` on `#FEF2F2`)**: Blueprint B accent, cons lists, danger actions, and replaced-parts/killswitch callouts.
- **Warm Amber (`#92400E` on `#FEF3C7`)**: Average rating indicators, used-listing status, and read-only preview notices.

### Typography & Text Hierarchy (3 Roles)
- **Primary Ink (`#1C2417`)**: Headings, model names, and critical spec values.
- **Secondary Ink (`#3A4332`)**: Body copy, review excerpts, and form labels.
- **Muted Ink (`#566050`)**: Metadata, captions, spec keys, and timestamps (WCAG AA compliant on `#FFFFFF` and `#F5F5EC`).

### CSS Custom Property 1:1 Synchronization
`frontend/css/style.css` maps every `DESIGN.md` token onto `:root` semantic variables (`--color-primary`, `--color-surface`, `--color-hairline`, `--color-on-surface`, etc.) and retains legacy aliases (`--toss-blue`, `--bg-page`, `--text-muted`, etc.) for offline fallbacks.

## Guitar Type Accent (Electric / Acoustic)

The user selects Electric or Acoustic first (quiz step 1 or the type switch on Explore / Used views). The choice is persisted in `localStorage` (`tonepick.guitarType.v1`) and mirrored on `<html data-guitar-type="electric|acoustic">`, swapping only the **guitar-type point tokens** while keeping the warm neutral foundation and green primary accent intact.

| Token (`:root`) | Electric (dark stage / steel) | Acoustic (warm wood / walnut) |
| --- | --- | --- |
| `--type-*-accent` | `#2A2F3C` charcoal steel (`13:1` on white) | `#8A5428` walnut (`6.0:1` on white) |
| `--type-*-soft` | `#E8EAF0` | `#F6ECDD` |
| `--type-*-ink` | `#1B1F2A` | `#5A3412` |
| `--type-*-glow` | `#D69A1E` stage amber (solid accent) | `#C98F54` honey wood (solid accent) |
| `--type-*-surface` | `#F1F2F6` photo frame surface | `#FBF5EA` photo frame surface |

Active aliases `--type-accent`, `--type-accent-soft`, `--type-accent-ink`, `--type-accent-glow`, `--type-accent-surface` are expressed strictly through **solid, non-gradient indicators**:
- Solid `2px` indicator bar on the header bottom edge (`.tp-header::after`) and hero card top edge (`.tp-hero-card::before`), using `--type-accent`.
- Solid circular swatches (`.tp-type-dot`) inside the Electric/Acoustic switcher buttons (no glow rings or radial gradients).
- Solid pressed switcher button fill (`--type-electric` / `--type-acoustic`) with white text.
- Solid tinted product photo placeholder background (`--type-accent-surface`).
- Solid type-colored borders and quiet tonal headers on quiz type selection cards.

## Typography

TonePick uses **Pretendard Variable** (loaded via `jsdelivr` CDN with `preconnect`) backed by native OS CJK/Latin stacks (`-apple-system`, `BlinkMacSystemFont`, `Apple SD Gothic Neo`, `Inter`, `Segoe UI`, `Hiragino Sans`, `PingFang SC`).

### Discipline & Scale
- **Weight Discipline**:
  - Headings, model titles, and key numerals: **`600`–`700`** (no `800` or `900` weights anywhere).
  - Body text and controls: **`400`–`500`**, with `600` for labels and buttons.
- **Letter Spacing Discipline**:
  - All text `<= 18px` uses `letter-spacing: 0` (never negative tracking on body copy, buttons, or card titles).
  - Large display headings (`>= 20px`) may use subtle negative tracking (`-0.015em` to `-0.02em`).
- **Numeric Precision**: Prices, millimeter dimensions (`984×325mm`), ratings (`4.7`), and counts use `font-variant-numeric: tabular-nums`. Monospace is restricted to raw JSON/CSV input `<textarea>`.
- **Multilingual Wrapping (`ko` / `en` / `ja` / `zh`)**:
  - Korean (`html[lang="ko"]`) uses `word-break: keep-all`.
  - Japanese and Chinese use dedicated CJK font stacks and `word-break: normal`.
  - All grid/flex items enforce `min-width: 0` and `overflow-wrap: anywhere` for zero horizontal overflow.

## Layout & Spacing

TonePick uses a **Fluid Single-Container Architecture** (`max-inline-size: 1240px`) anchored on a strict **4px spacing grid** (`4, 8, 12, 16, 20, 24, 32, 40, 48, 64px`; 2px allowed only for micro-nudges inside small controls). Off-grid values (`3, 5, 7, 9, 11px`, etc.) are eliminated in favor of 4px steps, and layout/typography styles live in semantic CSS classes rather than inline `style` attributes.

### Responsive Breakpoints & Grids
- **Mobile (`375px` / `< 640px`)**: Single-column guitar grid, 2-column filter grid, single-column detail/compare stack, solid sticky bottom navigation bar with safe-area padding, zero horizontal overflow (`scrollWidth <= innerWidth`).
- **Tablet (`768px` / `640px–1023px`)**: 2-column guitar grid, 3-column filter grid, 2-column detail/compare selectors, desktop nav activates at `768px`.
- **Desktop (`1440px` / `>= 1024px`)**: 3-column guitar grid, 5-column filter grid, single-line header navigation.

## Elevation & Depth

Depth relies on **Solid Surface Steps + Hairlines** rather than glass blur or colored glows:

1. **Level 0 — Page Canvas (`#F5F5EC`)**: Plain warm-neutral canvas.
2. **Level 1 — Raised Cards & Sticky Header (`#FFFFFF`)**: Solid white surface, `1px solid var(--color-hairline)` (`rgba(28, 36, 23, 0.08)`), minimal neutral shadow (`0 1px 2px rgba(28, 36, 23, 0.04)`). Hover strengthens hairline border (`rgba(28, 36, 23, 0.16)`) and subtle neutral shadow (`0 4px 12px rgba(28, 36, 23, 0.06)`).
3. **Level 2 — Elevated Modals (`#FFFFFF`)**: Opaque white surface over a neutral dim backdrop (`rgba(28, 36, 23, 0.48)`), `1px solid var(--color-outline)`, neutral shadow (`0 20px 48px rgba(28, 36, 23, 0.16)`).

No `backdrop-filter`, no colored box-shadows on buttons/badges/cards, and no 2-hue gradients in chrome.

## Shapes

- **Cards & Primary Panels**: `16px–20px` (`--radius-lg` / `--radius-xl`)
- **Modals**: `24px` (`--radius-2xl`)
- **Buttons, Selects, & Inputs**: `12px` (`--radius-md`)
- **Interactive Filter Chips & Type Switcher**: `9999px` (`--radius-full`)
- **Media & Spec Wells**: `12px–16px` nested cleanly inside outer cards.

## Motion & Micro-interaction

- **Interactive Transitions**: Explicit property transitions only (`background-color`, `border-color`, `color`, `transform`, `box-shadow`, `opacity`) at `140ms–240ms` using `cubic-bezier(0.22, 1, 0.36, 1)`. Never `transition: all` and never looping animations.
- **Card Hover**: Changes border color and subtle neutral shadow only—no `scale(1.03)` zoom on card photos and no large spatial jumps. Active button press uses a crisp `scale(0.98)` press feedback.
- **View Transitions & Scroll Progress**: Preserves `document.startViewTransition` (`140ms` out / `220ms` in with `8px` rise) with `.tp-view-enter` fallback, solid `--color-primary` scroll progress hairline, and image opacity fade-in (`is-loaded`).
- **Reduced Motion**: Under `@media (prefers-reduced-motion: reduce)`, all transitions, view-transitions, and scroll-driven effects are suppressed.

## Voice & Content Strategy

- **Direct & Concrete**: State exact specs and actions ("스펙과 도면을 비교하세요") rather than abstract slogans ("한눈에").
- **Calm Punctuation**: No exclamation marks (`!`) in interface copy or toast messages. Full Korean/Japanese/Chinese sentences keep their ending periods; labels, buttons, and headings omit trailing periods.
- **Concise Placeholders**: Keep search placeholders brief and scannable across all 4 languages (`ko`, `en`, `ja`, `zh`).
- **Honest Provenance**: Never fabricate prices, exchange-rate conversions, guitar photos, or reviews. Missing assets show clear text notices.

## Components

### Header & Navigation
- Solid white sticky header (`min-height: 68px`) with a `2px` solid guitar-type indicator edge, flat primary brand tile (`T`), single-line desktop nav (`aria-current="page"`), and utility actions.
- Mobile bottom navigation (`<= 767px`) with `48px+` touch targets and safe-area padding.

### Guitar Card
- Solid white surface with hairline border; hover shifts border/shadow cleanly without scaling photos.
- **Quiet Metadata Header**: Brand name in semibold primary ink followed by muted dot-separated tier, tone feel, and optional `tabular-nums` match percentage—replacing multi-pill clutter so the `48px` Save button stays aligned cleanly.
- **Media Frame**: Tinted by `--type-accent-surface` with real official photo (`object-fit: contain`) or honest missing-photo notice, plus quiet status label.
- **Body**: Model title (`600`–`700` weight, `0` tracking), original-currency price (`tabular-nums`), quiet `tabular-nums` rating/review metadata (when `reviewSummary` exists), and concise wood/scale/hardware metadata text without excessive pill borders.
- **Footer Actions**: Detail, Blueprint Compare toggle, and external Official/Used link (`48px` touch targets).

### Accessibility & Touch Target Contract
- Every interactive control maintains `>= 48×48px` hit area.
- All form inputs and `<select>` controls have explicit `<label for="...">` associations.
- Modals implement `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, Escape dismissal, backdrop click dismissal, and focus restoration.
- Focus rings use `:focus-visible` with `3px solid var(--color-primary)` and `2px` offset (`forced-colors` compatible).

## Do's and Don'ts

- **Do** synchronize every `:root` token in `frontend/css/style.css` 1:1 with the YAML tokens in `DESIGN.md`.
- **Do** keep offline `.tp-*` layout fallbacks complete so blocking the Tailwind CDN never breaks layout.
- **Do** escape all external strings with `escapeHtml()` and validate URLs with `safeUrl()`.
- **Do** preserve original currencies without arbitrary exchange-rate conversions.
- **Don't** reintroduce `backdrop-filter` blur, body radial washes, 2-hue chrome gradients, colored box-shadows, `font-weight: 800`, or card hover `scale()`.
- **Don't** regress `48×48px` touch targets, WCAG AA contrast, or functional blueprint overlay `drop-shadow` filters.
- **Don't** add new external dependencies or CDNs.
