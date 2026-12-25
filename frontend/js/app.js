(function () {
  'use strict';

  /* =====================================================================
     1. REFERENCES & SECURITY UTILITIES (XSS & URL Sanitization)
     ===================================================================== */
  const API = window.TPApi;
  const I18N = window.TPI18n;
  const BP2D = window.TPBlueprint2D;
  const BP3D = window.TPBlueprint3D;
  const MISSING = '정보 없음';

  function hasBlueprintSpec(g) {
    return Boolean(BP2D && typeof BP2D.hasValidSpec === 'function' && BP2D.hasValidSpec(g));
  }
  let MANUFACTURERS = [];
  const mfrByKey = new Map();

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      const u = new URL(trimmed, location.href);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
    } catch (e) {
      // Invalid URL
    }
    return '';
  }

  function normKey(s) {
    return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function isStaticModeActive() {
    return Boolean(API && typeof API.isStaticMode === 'function' && API.isStaticMode());
  }

  /* =====================================================================
     2. STATE MANAGEMENT (Offline-safe LocalStorage persistence)
     ===================================================================== */
  const STORAGE_KEY = 'tonepick_guitar_studio_v3';

  const GT = window.TPGuitarType;
  const TYPE_KEY = 'tonepick.guitarType.v1';

  const state = {
    guitarType: 'electric', // 'electric' | 'acoustic' — 종류에 따라 필터·추천·스펙 항목이 달라진다
    view: 'explore',
    lastListView: 'explore',
    guitars: [],
    usedMarket: { models: [] },
    filters: {
      search: '',
      brand: 'ALL',
      brandTier: 'ALL',
      saleStatus: 'ALL',
      bodyShape: 'ALL',
      bodyWood: 'ALL',
      neckWood: 'ALL',
      frets: 'ALL',
      sizeCategory: 'ALL',
      headstockDesign: 'ALL',
      headstockMatching: 'ALL',
      pickupConfig: 'ALL',
      pickupSelector: 'ALL',
      toneKnobs: 'ALL',
      volumeKnobs: 'ALL',
      bridgeType: 'ALL',
      scaleLength: 'ALL',
      positionMark: 'ALL',
      pushPull: 'ALL',
      activePassive: 'ALL',
      killswitch: 'ALL',
      pickguardStyle: 'ALL',
      nutType: 'ALL',
      toneFeel: 'ALL',
      bodyClass: 'ALL',
      acousticSubtype: 'ALL'
    },
    mfrOrigin: 'all', // all | overseas | domestic
    mfrDirectoryOpen: false,
    mfrDirSearch: '',
    mfrOnlyWithModels: false,
    sortBy: 'recommend',
    explorePage: 1,
    showAdvancedFilters: false,
    compareIds: ['fender-ampro2-strat', 'gibson-lp-std-60s'],
    compareMode: 'overlay', // overlay | side
    compareAlign: 'bridge', // bridge | nut | center
    compareOpacityB: 0.88,
    tintBlueprint: true,
    customBlueprints: {},
    showCallouts: true,
    onlyDiff: false,
    currentUser: null, // { email, name, role: 'user'|'admin' }
    requestsAccess: 'unknown', // GET /api/requests 접근 결과: ok | forbidden | static | unknown
    userFavorites: {},
    userPrefs: {},
    algoEnabled: false,
    myPageTab: 'favorites',
    requests: [],
    activeDetailId: null,
    detailReviewSource: 'mule',
    detailBlueprintTab: '2d', // 2d | 3d
    compareBlueprintTab: '2d', // 2d | 3d
    aiRevealedIds: {}
  };

  function readStoredType() {
    try {
      const t = localStorage.getItem(TYPE_KEY);
      return t === 'acoustic' || t === 'electric' ? t : null;
    } catch (e) { return null; }
  }

  function loadState() {
    const storedType = readStoredType();
    if (storedType) state.guitarType = storedType;
    document.documentElement.setAttribute('data-guitar-type', state.guitarType);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.currentUser) state.currentUser = saved.currentUser;
      if (saved.userFavorites) state.userFavorites = saved.userFavorites;
      if (saved.userPrefs) state.userPrefs = saved.userPrefs;
      if (typeof saved.algoEnabled === 'boolean') state.algoEnabled = saved.algoEnabled;
      if (Array.isArray(saved.compareIds) && saved.compareIds.length === 2) {
        state.compareIds = saved.compareIds;
      }
    } catch (e) {
      // Ignore storage errors in restricted environments
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        currentUser: state.currentUser,
        userFavorites: state.userFavorites,
        userPrefs: state.userPrefs,
        algoEnabled: state.algoEnabled,
        compareIds: state.compareIds
      }));
    } catch (e) {
      // Ignore storage errors
    }
  }

  /* =====================================================================
     3. ACCESSIBLE MODALS (Scroll Lock, Inert Background, Focus Restore)
     ===================================================================== */
  let lastModalTrigger = null;

  function setBackgroundInert(isInert) {
    ['siteHeader', 'mainContent', 'mobileNav'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if ('inert' in el) {
        el.inert = isInert;
      } else if (isInert) {
        el.setAttribute('aria-hidden', 'true');
      } else {
        el.removeAttribute('aria-hidden');
      }
    });
  }

  function syncModalScrollLock() {
    const anyOpen = !!document.querySelector('.tp-modal-backdrop:not(.tp-hidden)');
    document.documentElement.classList.toggle('tp-scroll-lock', anyOpen);
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
    setBackgroundInert(anyOpen);
  }

  (function watchScrollLock() {
    const obs = new MutationObserver(syncModalScrollLock);
    obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
    window.addEventListener('pageshow', syncModalScrollLock);
    window.addEventListener('hashchange', syncModalScrollLock);
    document.addEventListener('visibilitychange', syncModalScrollLock);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const open = Array.from(document.querySelectorAll('.tp-modal-backdrop:not(.tp-hidden)')).pop();
      if (open) closeModal(open.id);
    });
  })();

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    lastModalTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el.classList.remove('tp-hidden');
    const panel = el.querySelector('.tp-modal-panel');
    if (panel) panel.scrollTop = 0;
    syncModalScrollLock();
    const firstFocusable = el.querySelector('button, [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])');
    if (firstFocusable instanceof HTMLElement) {
      firstFocusable.focus();
    }
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el || el.classList.contains('tp-hidden')) return;
    el.classList.add('tp-hidden');
    syncModalScrollLock();
    if (!document.querySelector('.tp-modal-backdrop:not(.tp-hidden)') && lastModalTrigger && document.contains(lastModalTrigger)) {
      lastModalTrigger.focus();
      lastModalTrigger = null;
    }
  }

  function showToast(msg) {
    const wrap = document.getElementById('toastWrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'tp-toast';
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2400);
  }

  /* =====================================================================
     4. PRICE, RATING, REVIEW & HONEST MEDIA HELPERS
     ===================================================================== */
  function formatPrice(gOrKrw) {
    if (typeof gOrKrw === 'object' && gOrKrw !== null) {
      const g = gOrKrw;
      const krw = g.priceKrw || 0;
      if (krw > 0) {
        const min = g.priceMinKrw || Math.round(krw * 0.94);
        const max = g.priceMaxKrw || Math.round(krw * 1.06);
        return min === max
          ? `${min.toLocaleString('ko-KR')}원`
          : `${min.toLocaleString('ko-KR')}원 ~ ${max.toLocaleString('ko-KR')}원`;
      }
      if (g.priceUsd > 0) {
        return `US$ ${g.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })} (공식 해외가)`;
      }
      if (g.priceForeign && g.priceForeign.amount > 0) {
        let txt = `${g.priceForeign.currency} ${g.priceForeign.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
        try {
          txt = new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: g.priceForeign.currency,
            maximumFractionDigits: 2
          }).format(g.priceForeign.amount);
        } catch (e) {
          // Unknown currency code fallback
        }
        return `${txt} (공식 해외가)`;
      }
      return '가격 문의';
    }
    if (!gOrKrw) return '가격 문의';
    return `${Math.round(gOrKrw * 0.94).toLocaleString('ko-KR')}원 ~ ${Math.round(gOrKrw * 1.06).toLocaleString('ko-KR')}원`;
  }

  function priceSortKey(g) {
    if (g.priceKrw > 0) return g.priceKrw;
    if (g.priceUsd > 0) return g.priceUsd * 1400;
    return null;
  }

  function hasReviewSummary(g) {
    const rs = g && g.reviewSummary;
    if (!rs) return false;
    return (
      (typeof rs.avgRating === 'number' && rs.avgRating > 0) ||
      (typeof rs.reviewCount === 'number' && rs.reviewCount > 0) ||
      Boolean(rs.verdict) ||
      (Array.isArray(rs.sources) && rs.sources.length > 0)
    );
  }

  function totalCommunityReviewCount(g) {
    const r = (g && g.reviews) || {};
    return (r.mule ? r.mule.length : 0) + (r.dc ? r.dc.length : 0) + (r.global ? r.global.length : 0);
  }

  function hasAiSummary(g) {
    const ai = g && g.aiSummary;
    if (!ai) return false;
    return Boolean(ai.oneLiner || (ai.pros && ai.pros.length) || (ai.cons && ai.cons.length) || ai.bestFor);
  }

  function hasAnyReviews(g) {
    return hasReviewSummary(g) || totalCommunityReviewCount(g) > 0 || hasProfile(g);
  }

  function renderCardRatingBadge(g) {
    const rs = g.reviewSummary;
    const avg = rs && typeof rs.avgRating === 'number' && rs.avgRating > 0 ? rs.avgRating : null;
    const cnt = (rs && rs.reviewCount > 0) ? rs.reviewCount : totalCommunityReviewCount(g);
    if (avg !== null) {
      const ratingText = avg.toFixed(1);
      const countPart = cnt > 0 ? `리뷰 ${cnt}건` : '';
      return `<span class="tp-rating-badge tp-tabular"><span class="tp-sr-only">평점 </span><span class="tp-rating-star" aria-hidden="true">★</span><span>${ratingText}</span>${countPart ? `<span class="tp-meta-sep" aria-hidden="true">·</span><span>${escapeHtml(countPart)}</span>` : ''}</span>`;
    }
    if (cnt > 0) {
      return `<span class="tp-rating-badge tp-tabular">리뷰 ${cnt}건</span>`;
    }
    return '';
  }

  function renderSaleStatusBadge(g) {
    if (g.saleStatus === '품절') {
      return '<span class="tp-status-tag tp-badge-status-soldout">품절</span>';
    }
    if (g.saleStatus === '중고존재') {
      return '<span class="tp-status-tag tp-badge-status-used">중고존재</span>';
    }
    if (g.saleStatus === '단종') {
      return '<span class="tp-status-tag tp-badge-status-soldout">단종</span>';
    }
    if (g.dataStatus === 'catalog' || g.saleStatus === MISSING || g.saleStatus === '확인전') {
      return '<span class="tp-status-tag" style="background:var(--color-surface-container);color:var(--color-on-surface-variant);">검증 전</span>';
    }
    return '<span class="tp-status-tag tp-badge-status-new">판매중</span>';
  }

  function buildHonestNoPhotoBox(g) {
    const dimLine = g.lengthMm
      ? `실측 ${g.lengthMm}mm × ${g.widthMm}mm · 스케일 ${escapeHtml(g.scaleLength)}`
      : '실측 정보 없음';
    return `
      <div class="tp-no-photo-placeholder">
        <div style="font-size:11.5px;font-weight:600;color:var(--color-primary);letter-spacing:0.04em;margin-block-end:4px;">${escapeHtml(g.brand)}</div>
        <div style="font-size:13.5px;font-weight:700;color:var(--color-on-surface);margin-block-end:4px;">${escapeHtml(g.model)}</div>
        <div class="tp-tabular" style="font-size:12px;color:var(--color-on-surface-muted);margin-block-end:6px;">${dimLine}</div>
        <span class="tp-pill" style="font-size:11px;">공식 이미지 미로드 (임시 그림 미사용)</span>
      </div>
    `;
  }

  /* Shopify 계열 CDN(cdn.shopify.com, /cdn/shop/)은 같은 이미지를 width 파라미터로 줄여 주는 공식 기능이 있다.
     목록은 카드 폭에 맞는 크기만 받도록 width 를 제한한다(원본이 더 작으면 그대로). 다른 호스트 URL 은 건드리지 않는다. */
  function sizedImageUrl(raw, maxWidth) {
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:') return raw;
      if (u.hostname !== 'cdn.shopify.com' && !u.pathname.includes('/cdn/shop/')) return raw;
      const cur = parseInt(u.searchParams.get('width'), 10);
      if (Number.isFinite(cur) && cur > 0 && cur <= maxWidth) return raw;
      u.searchParams.set('width', String(maxWidth));
      u.searchParams.delete('height');
      return u.toString();
    } catch (e) {
      return raw;
    }
  }

  const CARD_IMG_WIDTH = 720;
  const DETAIL_IMG_WIDTH = 1200;
  /* 데스크톱에서만 첫 줄(첫 화면에 걸치는 카드 3장)을 즉시 받는다. 모바일은 카드가 접힌 영역 아래라 전부 lazy. */
  function eagerCardCount() {
    return window.matchMedia && window.matchMedia('(min-width: 1024px)').matches ? 3 : 0;
  }

  function renderGuitarPhotoBox(g, isDetail, idx) {
    const cls = isDetail ? 'tp-photo-box-detail' : 'tp-photo-box';
    const soldCls = g.saleStatus === '품절' ? 'tp-photo-soldout' : '';
    const partsBadge = g.partsReplaced
      ? `<span class="tp-badge-parts-replaced" title="${escapeHtml(g.partsReplacedNote || '중고 부품 교체 매물')}">부품교체</span>`
      : '';
    const topLeftStatus = `<div class="tp-photo-status-overlay">${renderSaleStatusBadge(g)}${g.killswitch === '있음' ? '<span class="tp-status-tag tp-pill-red">킬스위치</span>' : ''}</div>`;
    const photoSpecs = (GT && GT.typeOf(g) === 'acoustic' ? [g.bodyShape, SUBTYPE_LABELS[GT.subtypeOf(g)], g.scaleLength] : [g.bodyShape, g.pickupConfig, g.frets])
      .filter((v) => v && v !== MISSING);
    const bottomLeftSpecs = (isDetail || !photoSpecs.length) ? '' : `
      <div class="tp-photo-spec-bar tp-tabular">
        ${photoSpecs.map((v) => `<span>${escapeHtml(v)}</span>`).join('<span class="tp-meta-sep" aria-hidden="true">·</span>')}
      </div>`;

    const imgUrl = safeUrl(g.imageUrl);
    if (imgUrl) {
      const shownUrl = sizedImageUrl(imgUrl, isDetail ? DETAIL_IMG_WIDTH : CARD_IMG_WIDTH);
      const origAttr = shownUrl !== imgUrl ? `data-orig="${escapeHtml(imgUrl)}" ` : '';
      const visibleList = state.view === 'explore' || state.view === 'used'; // 숨겨진 화면의 이미지는 즉시 받지 않는다
      const first = visibleList && !isDetail && Number.isInteger(idx) && idx < eagerCardCount();
      const loadAttrs = isDetail || first
        ? `loading="eager" fetchpriority="${isDetail ? 'high' : 'auto'}"`
        : 'loading="lazy"';
      return `
        <div class="${cls}">
          ${topLeftStatus}
          <img src="${escapeHtml(shownUrl)}" ${origAttr}alt="${escapeHtml(g.brand)} ${escapeHtml(g.model)}" width="${isDetail ? 480 : 320}" height="${isDetail ? 248 : 184}" ${loadAttrs} decoding="async" referrerpolicy="no-referrer" class="tp-guitar-photo ${soldCls}" onload="this.classList.add('is-loaded')" onerror="if(this.dataset.orig){this.src=this.dataset.orig;this.removeAttribute('data-orig');return;}this.style.display='none';if(this.nextElementSibling){this.nextElementSibling.style.display='block';}" />
          <div style="display:none;inline-size:100%;block-size:100%;padding:8px;">${buildHonestNoPhotoBox(g)}</div>
          ${bottomLeftSpecs}
          ${partsBadge}
        </div>
      `;
    }
    return `
      <div class="${cls}">
        ${topLeftStatus}
        <div style="inline-size:100%;block-size:100%;padding:8px;">${buildHonestNoPhotoBox(g)}</div>
        ${bottomLeftSpecs}
        ${partsBadge}
      </div>
    `;
  }

  function getCurrentUserKey() {
    return state.currentUser ? state.currentUser.email : 'guest';
  }

  function getUserPref() {
    return state.userPrefs[getCurrentUserKey()] || null;
  }

  function getFavList() {
    return state.userFavorites[getCurrentUserKey()] || [];
  }

  function computeMatchScore(guitar) {
    const pref = getUserPref();
    if (!pref) return null;
    if (pref.quiz && window.TPRec) return window.TPRec.scoreGuitar(guitar, pref.quiz).score;
    let score = 38;
    if (guitar.bodyShape === pref.bodyShape) score += 22;
    if (guitar.toneFeel === pref.tone) score += 18;
    if (guitar.pickupConfig === pref.pickup) score += 12;
    if (guitar.colorFamily === pref.color) score += 6;
    if (pref.purpose === 'beginner' && guitar.priceKrw > 0 && guitar.priceKrw <= 1450000) score += 4;
    if (pref.purpose === 'upgrade' && guitar.priceKrw >= 1600000) score += 4;
    return Math.min(99, score);
  }

  /* =====================================================================
     5. MANUFACTURER COVERAGE EXPLORER (manufacturers[].stats)
     ===================================================================== */
  function computeLiveBrandStats() {
    const map = new Map();
    state.guitars.forEach((g) => {
      const key = normKey(g.brand);
      if (!key) return;
      let s = map.get(key);
      if (!s) {
        s = { modelCount: 0, officialCount: 0, pricedCount: 0, reviewedCount: 0 };
        map.set(key, s);
      }
      s.modelCount += 1;
      if (g.dataStatus !== 'catalog') s.officialCount += 1;
      if (g.priceKrw > 0 || g.priceUsd > 0 || (g.priceForeign && g.priceForeign.amount > 0)) s.pricedCount += 1;
      if (hasReviewSummary(g) || totalCommunityReviewCount(g) > 0) s.reviewedCount += 1;
    });
    return map;
  }

  function getEnrichedManufacturers() {
    const liveStats = computeLiveBrandStats();
    const seen = new Set();
    const list = MANUFACTURERS.map((m) => {
      const displayName = m.displayName || m.nameEn || m.nameKo || m.id || '';
      const keys = Array.from(new Set([m.id, m.nameEn, m.nameKo, displayName].map(normKey).filter(Boolean)));
      keys.forEach((k) => seen.add(k));

      let stats = m.stats && typeof m.stats === 'object' ? {
        modelCount: Number(m.stats.modelCount) || 0,
        officialCount: Number(m.stats.officialCount) || 0,
        pricedCount: Number(m.stats.pricedCount) || 0,
        reviewedCount: Number(m.stats.reviewedCount) || 0
      } : null;

      // Fallback or sync with live catalog (e.g. after admin approves a new guitar)
      const liveAgg = { modelCount: 0, officialCount: 0, pricedCount: 0, reviewedCount: 0 };
      keys.forEach((k) => {
        const hit = liveStats.get(k);
        if (hit) {
          liveAgg.modelCount += hit.modelCount;
          liveAgg.officialCount += hit.officialCount;
          liveAgg.pricedCount += hit.pricedCount;
          liveAgg.reviewedCount += hit.reviewedCount;
        }
      });

      if (!stats || liveAgg.modelCount > stats.modelCount) {
        stats = liveAgg;
      }

      const origin = m.origin === 'domestic' ? 'domestic' : 'overseas';
      // Find canonical guitar brand value used in state.guitars for exact filter matching
      const matchedGuitar = state.guitars.find((g) => keys.includes(normKey(g.brand)));
      const filterValue = matchedGuitar ? matchedGuitar.brand : displayName;

      return {
        id: m.id || displayName,
        displayName,
        nameEn: m.nameEn || displayName,
        nameKo: m.nameKo || '',
        origin,
        parent: m.parent || '',
        status: m.status || '',
        confidence: m.confidence || '',
        filterValue,
        stats
      };
    });

    // Include any guitar brand not present in MANUFACTURERS
    liveStats.forEach((s, key) => {
      if (seen.has(key)) return;
      const g = state.guitars.find((x) => normKey(x.brand) === key);
      if (!g) return;
      list.push({
        id: g.brand,
        displayName: g.brand,
        nameEn: g.brand,
        nameKo: '',
        origin: String(g.brandTier || '').startsWith('국내') ? 'domestic' : 'overseas',
        parent: '',
        status: '',
        confidence: '',
        filterValue: g.brand,
        stats: s
      });
    });

    return list;
  }

  function renderManufacturerCoverage() {
    const panel = document.getElementById('mfrCoveragePanel');
    if (!panel) return;
    const allMfrs = getEnrichedManufacturers();
    const activeMfrs = allMfrs.filter((m) => m.stats.modelCount > 0);
    const totalPriced = state.guitars.filter((g) => g.priceKrw > 0 || g.priceUsd > 0 || (g.priceForeign && g.priceForeign.amount > 0)).length;
    const totalReviewed = state.guitars.filter((g) => hasReviewSummary(g) || totalCommunityReviewCount(g) > 0).length;

    const elTotal = document.getElementById('mfrTotalCount');
    const elActive = document.getElementById('mfrActiveCount');
    const elPriced = document.getElementById('mfrPricedCount');
    const elReviewed = document.getElementById('mfrReviewedCount');
    if (elTotal) elTotal.textContent = String(allMfrs.length);
    if (elActive) elActive.textContent = String(activeMfrs.length);
    if (elPriced) elPriced.textContent = String(totalPriced);
    if (elReviewed) elReviewed.textContent = String(totalReviewed);

    document.querySelectorAll('.mfr-origin-btn').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.origin === state.mfrOrigin ? 'true' : 'false');
    });

    const byOrigin = allMfrs.filter((m) => state.mfrOrigin === 'all' || m.origin === state.mfrOrigin);

    // Quick-pick brand pills (top brands by modelCount + currently selected brand)
    const quickList = byOrigin
      .filter((m) => m.stats.modelCount > 0 || normKey(m.filterValue) === normKey(state.filters.brand))
      .slice()
      .sort((a, b) => {
        const selA = normKey(a.filterValue) === normKey(state.filters.brand) ? 1 : 0;
        const selB = normKey(b.filterValue) === normKey(state.filters.brand) ? 1 : 0;
        if (selA !== selB) return selB - selA;
        if (b.stats.modelCount !== a.stats.modelCount) return b.stats.modelCount - a.stats.modelCount;
        return a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' });
      })
      .slice(0, 18);

    const quickWrap = document.getElementById('mfrQuickPills');
    if (quickWrap) {
      const isAllSelected = state.filters.brand === 'ALL';
      const allBtn = `
        <button type="button" class="tp-mfr-pill mfr-select-btn" data-brand="ALL" aria-pressed="${isAllSelected ? 'true' : 'false'}">
          <span>전체 브랜드</span>
          <span class="tp-mfr-pill-count">${state.guitars.length}</span>
        </button>`;
      const brandBtns = quickList.map((m) => {
        const pressed = normKey(state.filters.brand) === normKey(m.filterValue);
        return `
          <button type="button" class="tp-mfr-pill mfr-select-btn" data-brand="${escapeHtml(m.filterValue)}" aria-pressed="${pressed ? 'true' : 'false'}">
            <span>${escapeHtml(m.displayName)}</span>
            <span class="tp-mfr-pill-count">${m.stats.modelCount}</span>
          </button>`;
      }).join('');
      quickWrap.innerHTML = allBtn + brandBtns;
    }

    // Expandable Full Directory
    const drawer = document.getElementById('mfrDirectoryDrawer');
    const toggleBtn = document.getElementById('toggleMfrDirectoryBtn');
    if (drawer && toggleBtn) {
      drawer.classList.toggle('tp-hidden', !state.mfrDirectoryOpen);
      toggleBtn.setAttribute('aria-expanded', state.mfrDirectoryOpen ? 'true' : 'false');
      toggleBtn.textContent = state.mfrDirectoryOpen ? '전체 제조사 디렉터리 접기' : '전체 제조사 디렉터리 펼치기';
    }

    if (!state.mfrDirectoryOpen) return;

    const dirGrid = document.getElementById('mfrDirectoryGrid');
    if (!dirGrid) return;

    const variants = I18N ? I18N.queryVariants(state.mfrDirSearch) : [state.mfrDirSearch.trim().toLowerCase()];
    const hasSearch = variants.length > 0;

    const dirItems = byOrigin
      .filter((m) => !state.mfrOnlyWithModels || m.stats.modelCount > 0)
      .filter((m) => {
        if (!hasSearch) return true;
        const hay = [m.displayName, m.nameEn, m.nameKo, m.parent].join(' ').toLowerCase();
        return variants.some((v) => hay.includes(v));
      })
      .slice()
      .sort((a, b) => {
        if (b.stats.modelCount !== a.stats.modelCount) return b.stats.modelCount - a.stats.modelCount;
        return a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' });
      });

    if (dirItems.length === 0) {
      dirGrid.innerHTML = '<div style="grid-column:1/-1;padding:20px;text-align:center;font-size:13.5px;color:var(--color-on-surface-muted);">일치하는 제조사가 없습니다.</div>';
      return;
    }

    dirGrid.innerHTML = dirItems.map((m) => {
      const pressed = normKey(state.filters.brand) === normKey(m.filterValue);
      const emptyCls = m.stats.modelCount === 0 ? 'tp-mfr-card-empty' : '';
      const subParts = [];
      if (m.nameKo && m.nameKo !== m.displayName) subParts.push(m.nameKo);
      subParts.push(m.origin === 'domestic' ? '국산' : '외산');
      if (m.status === 'defunct') subParts.push('폐업');

      return `
        <button type="button" class="tp-mfr-card mfr-select-btn ${emptyCls}" data-brand="${escapeHtml(m.filterValue)}" aria-pressed="${pressed ? 'true' : 'false'}">
          <div style="inline-size:100%;">
            <div class="tp-mfr-card-name">${escapeHtml(m.displayName)}</div>
            <div class="tp-mfr-card-sub">${escapeHtml(subParts.join(' · '))}</div>
          </div>
          <div class="tp-mfr-card-stats">
            <span>${m.stats.modelCount > 0 ? `${m.stats.modelCount}개 모델` : '등록 기타 없음'}</span>
            ${m.stats.pricedCount > 0 ? `<span>가격 ${m.stats.pricedCount}</span>` : ''}
            ${m.stats.reviewedCount > 0 ? `<span>리뷰 ${m.stats.reviewedCount}</span>` : ''}
          </div>
        </button>
      `;
    }).join('');
  }

  function selectBrandFilter(brandVal) {
    if (!brandVal || brandVal === 'ALL' || normKey(state.filters.brand) === normKey(brandVal)) {
      state.filters.brand = 'ALL';
    } else {
      state.filters.brand = brandVal;
    }
    const sel = document.querySelector('.filter-control[data-filter="brand"]');
    if (sel) {
      const matchOpt = Array.from(sel.options).find((o) => normKey(o.value) === normKey(state.filters.brand));
      sel.value = matchOpt ? matchOpt.value : 'ALL';
    }
    renderManufacturerCoverage();
    renderExplore();
  }

  /* =====================================================================
     6. POPULATE 20+ FILTER SELECTS
     ===================================================================== */
  const FILTER_FIELDS = [
    'brand', 'brandTier', 'saleStatus', 'bodyShape', 'bodyWood', 'neckWood', 'frets', 'sizeCategory',
    'headstockDesign', 'headstockMatching', 'pickupConfig', 'pickupSelector',
    'toneKnobs', 'volumeKnobs', 'bridgeType', 'scaleLength', 'positionMark',
    'pushPull', 'activePassive', 'killswitch', 'pickguardStyle', 'nutType', 'toneFeel',
    'bodyClass', 'acousticSubtype'
  ];

  /* 종류별로 의미가 있는 필터만 보여 준다(없으면 양쪽). 값이 하나도 없는 필터는 자동으로 숨긴다. */
  const FILTER_ONLY_TYPE = {
    bodyShape: 'electric', bridgeType: 'electric', frets: 'electric', headstockMatching: 'electric', pickupSelector: 'electric',
    volumeKnobs: 'electric', toneKnobs: 'electric', pushPull: 'electric', activePassive: 'electric', killswitch: 'electric',
    pickguardStyle: 'electric', bodyClass: 'acoustic', acousticSubtype: 'acoustic'
  };
  const BODY_CLASS_LABELS = {
    dreadnought: '드레드노트', jumbo: '점보', auditorium: '오디토리움 · OM', small: '파러 · 콘서트 · 미니', classical: '클래식 바디', other: '기타 바디'
  };
  const SUBTYPE_LABELS = { steel: '스틸 줄 (통기타)', classical: '나일론 줄 (클래식)', electro: '픽업 내장 (일렉-어쿠스틱)' };
  const TYPE_TEXT = {
    electric: {
      title: '일렉기타 스펙과 실측 도면을 비교하세요',
      lead: '바디쉐입·목재·픽업·스케일·킬스위치까지 원하는 조건을 고르고, 평점·리뷰 요약과 공식 홈페이지로 바로 이동하세요.',
      list: '전체 일렉기타'
    },
    acoustic: {
      title: '어쿠스틱 기타 바디 크기와 픽업을 비교하세요',
      lead: '바디 크기·줄 종류·목재·스케일·픽업까지 원하는 조건을 고르고, 평점·리뷰 요약과 공식 홈페이지로 바로 이동하세요.',
      list: '전체 어쿠스틱 기타'
    }
  };

  function filterValue(g, key) {
    if (key === 'bodyClass') return GT ? GT.bodyClass(g) : '';
    if (key === 'acousticSubtype') return GT ? GT.subtypeOf(g) : '';
    return g[key];
  }

  function filterValueLabel(key, v) {
    if (key === 'bodyClass') return BODY_CLASS_LABELS[v] || v;
    if (key === 'acousticSubtype') return SUBTYPE_LABELS[v] || v;
    return v;
  }

  function typeVisible(g) {
    return !GT || GT.matchesType(g, state.guitarType);
  }

  const FILTER_LABELS = {
    brand: '브랜드',
    brandTier: '브랜드 구분',
    saleStatus: '판매/매물 상태',
    bodyShape: '바디쉐입',
    bodyWood: '바디목재',
    neckWood: '넥목재',
    frets: '프렛수',
    sizeCategory: '크기',
    headstockDesign: '헤드디자인',
    headstockMatching: '헤드매칭',
    pickupConfig: '픽업구성',
    pickupSelector: '셀렉터',
    toneKnobs: '톤노브',
    volumeKnobs: '볼륨노브',
    bridgeType: '브릿지',
    scaleLength: '스케일',
    positionMark: '포지션마크',
    pushPull: '푸쉬풀',
    activePassive: '액티브/패시브',
    killswitch: '킬스위치',
    pickguardStyle: '픽가드',
    nutType: '너트',
    toneFeel: '톤 느낌',
    bodyClass: '바디 크기',
    acousticSubtype: '줄 · 픽업'
  };

  /* ---- 기타 종류 선택(일렉 / 어쿠스틱) ---- */
  function renderTypeSwitches() {
    document.querySelectorAll('.tp-type-switch').forEach((box) => {
      box.innerHTML = ['electric', 'acoustic'].map((t) => {
        const m = GT.META[t];
        return `<button type="button" class="tp-type-btn tp-type-btn-${t}" data-type="${t}" aria-pressed="${state.guitarType === t ? 'true' : 'false'}">` +
          `<span class="tp-type-dot" aria-hidden="true"></span><span>${escapeHtml(m.label)}</span></button>`;
      }).join('');
    });
  }

  function syncTypeUI() {
    document.documentElement.setAttribute('data-guitar-type', state.guitarType);
    renderTypeSwitches();
    const txt = TYPE_TEXT[state.guitarType];
    const set = (id, v) => { const el = document.getElementById(id); if (el && el.textContent !== v) el.textContent = v; };
    set('exploreHeading', txt.title);
    set('exploreLead', txt.lead);
    set('exploreResultsHeading', txt.list);
  }

  function setGuitarType(t) {
    if (t !== 'electric' && t !== 'acoustic') return;
    const changed = t !== state.guitarType;
    state.guitarType = t;
    try { localStorage.setItem(TYPE_KEY, t); } catch (e) { /* 저장소 접근 불가 */ }
    if (!changed) { syncTypeUI(); return; }
    // 종류가 바뀌면 선택지(필터 항목·값)가 달라지므로 필터를 초기화한다.
    FILTER_FIELDS.forEach((k) => { state.filters[k] = 'ALL'; });
    state.explorePage = 1;
    syncTypeUI();
    populateFilterOptions();
    if (state.view === 'explore') {
      syncExploreHash(1, { replace: true });
      renderExplore();
      playEnter(document.getElementById('guitarGrid'));
    } else if (state.view === 'used') {
      renderUsedView();
      playEnter(document.getElementById('usedGrid'));
    }
  }

  function populateFilterOptions() {
    document.querySelectorAll('.filter-control').forEach((sel) => {
      const key = sel.dataset.filter;
      const prev = state.filters[key] || 'ALL';
      const only = FILTER_ONLY_TYPE[key];
      const wrap = sel.closest('div');
      const scope = state.guitars.filter(typeVisible);
      let values = Array.from(new Set(scope.map((g) => filterValue(g, key)).filter((v) => v && v !== MISSING))).sort();
      if (key === 'bodyClass' && GT) values = GT.BODY_CLASSES.filter((v) => values.includes(v));
      let labels = null;
      if (key === 'brand') {
        const counts = new Map();
        state.guitars.forEach((g) => counts.set(g.brand, (counts.get(g.brand) || 0) + 1));
        const names = new Set(values);
        MANUFACTURERS.forEach((m) => {
          const dn = m.displayName || m.nameEn || m.nameKo;
          if (dn) names.add(dn);
        });
        values = Array.from(names).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
        labels = new Map(values.map((v) => {
          const m = mfrByKey.get(String(v).toLowerCase());
          const parts = [counts.get(v) ? `${counts.get(v)}개 모델` : '등록 기타 없음'];
          if (m && m.confidence === 'low') parts.push('근거 약함');
          if (m && m.status === 'defunct') parts.push('폐업');
          return [v, `${v} (${parts.join(' · ')})`];
        }));
      }
      sel.innerHTML = '<option value="ALL">전체</option>' +
        values.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(labels ? labels.get(v) : filterValueLabel(key, v))}</option>`).join('');
      sel.value = values.includes(prev) ? prev : 'ALL';
      if (!values.includes(prev)) state.filters[key] = 'ALL';
      if (wrap && wrap.parentElement && !wrap.classList.contains('tp-card')) {
        wrap.classList.toggle('tp-hidden', (only && only !== state.guitarType) || (key !== 'brand' && values.length === 0));
      }
    });
  }

  /* =====================================================================
     7. FILTERING, SORTING & RENDERING EXPLORE GRID
     ===================================================================== */
  function brandMatchesFilter(guitarBrand, filterBrand) {
    const gb = normKey(guitarBrand);
    const fb = normKey(filterBrand);
    if (gb === fb) return true;
    const m = mfrByKey.get(fb);
    if (!m) return false;
    return [m.id, m.nameEn, m.nameKo, m.displayName].some((alias) => alias && normKey(alias) === gb);
  }

  function getFilteredGuitars() {
    const variants = I18N ? I18N.queryVariants(state.filters.search) : [state.filters.search.trim().toLowerCase()];
    const q = variants.length > 0;
    let list = state.guitars.filter((g) => {
      if (!typeVisible(g)) return false;
      for (const key of FILTER_FIELDS) {
        const val = state.filters[key];
        if (!val || val === 'ALL') continue;
        if (key === 'brand') {
          if (!brandMatchesFilter(g.brand, val)) return false;
        } else if (filterValue(g, key) !== val) {
          return false;
        }
      }
      if (q) {
        const hay = [
          g.brand, g.brandTier, g.saleStatus, g.partsReplaced ? '부품교체' : '', g.model, g.bodyShape, g.bodyWood, g.neckWood, g.pickupConfig,
          g.toneFeel, g.bridgeType, g.frets, g.killswitch === '있음' ? '킬스위치 killswitch' : '',
          String(g.pushPull).includes('있음') ? '푸쉬풀 push-pull' : '',
          g.activePassive, g.nutType, g.pickguardStyle, g.colorName, manufacturerNames(g.brand)
        ].join(' ').toLowerCase();
        if (!variants.some((v) => hay.includes(v))) return false;
      }
      return true;
    });

    const pref = getUserPref();
    list = list.slice().sort((a, b) => {
      if (state.algoEnabled && pref && state.sortBy === 'recommend') {
        const sa = computeMatchScore(a) || 0;
        const sb = computeMatchScore(b) || 0;
        if (sb !== sa) return sb - sa;
      }
      if (state.sortBy === 'ratingDesc') {
        const ra = (a.reviewSummary && typeof a.reviewSummary.avgRating === 'number') ? a.reviewSummary.avgRating : -1;
        const rb = (b.reviewSummary && typeof b.reviewSummary.avgRating === 'number') ? b.reviewSummary.avgRating : -1;
        if (rb !== ra) return rb - ra;
        const ca = (a.reviewSummary && a.reviewSummary.reviewCount) || totalCommunityReviewCount(a);
        const cb = (b.reviewSummary && b.reviewSummary.reviewCount) || totalCommunityReviewCount(b);
        if (cb !== ca) return cb - ca;
        return b.likes - a.likes;
      }
      if (state.sortBy === 'priceAsc' || state.sortBy === 'priceDesc') {
        const ka = priceSortKey(a), kb = priceSortKey(b);
        if (ka === null && kb === null) return 0;
        if (ka === null) return 1;
        if (kb === null) return -1;
        return state.sortBy === 'priceAsc' ? ka - kb : kb - ka;
      }
      if (state.sortBy === 'name') return (a.brand + a.model).localeCompare(b.brand + b.model);
      return b.likes - a.likes;
    });

    return list;
  }

  function renderActiveFilterChips() {
    const box = document.getElementById('activeFilterChips');
    if (!box) return;
    const chips = [];
    if (state.filters.search.trim()) {
      chips.push({ key: 'search', label: `검색: "${state.filters.search.trim()}"` });
    }
    for (const key of FILTER_FIELDS) {
      if (state.filters[key] && state.filters[key] !== 'ALL') {
        chips.push({ key, label: `${FILTER_LABELS[key]}: ${filterValueLabel(key, state.filters[key])}` });
      }
    }
    if (chips.length === 0) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = chips.map((c) => `
      <button type="button" class="tp-chip-btn clear-chip-btn" data-key="${escapeHtml(c.key)}">
        <span>${escapeHtml(c.label)}</span>
        <span class="tp-sr-only"> 필터 제거</span>
        <span aria-hidden="true" style="opacity:0.78;">&times;</span>
      </button>
    `).join('');
  }

  function renderGuitarCard(g, idx) {
    const faved = getFavList().includes(g.id);
    const inCompare = state.compareIds.includes(g.id);
    const compareSlot = state.compareIds[0] === g.id ? 'A' : (state.compareIds[1] === g.id ? 'B' : null);
    const matchScore = (state.algoEnabled && getUserPref()) ? computeMatchScore(g) : null;

    const actionLinkLabel = g.saleStatus === '중고존재'
      ? '중고매물'
      : (g.saleStatus === '품절' ? '공식(품절)' : '공식');
    const actionLinkUrl = safeUrl(g.saleStatus === '중고존재' ? g.dealerSearchUrl : g.officialUrl);

    const woods = [g.bodyWood, g.neckWood].filter((v) => v && v !== MISSING).join('/');
    const metaLine = [g.scaleLength && g.scaleLength !== MISSING ? g.scaleLength : '', woods].filter(Boolean).join(' · ');
    const ratingBadge = renderCardRatingBadge(g);

    const topSubParts = [
      g.brandTier || '해외 대기업',
      g.toneFeel && g.toneFeel !== MISSING ? g.toneFeel : null
    ].filter(Boolean);

    const compactSpecs = [
      g.bridgeType && g.bridgeType !== MISSING ? g.bridgeType : null,
      g.nutType && g.nutType !== MISSING ? g.nutType : null,
      String(g.pushPull).includes('있음') ? '푸쉬풀' : null,
      g.activePassive !== 'Passive' && g.activePassive !== MISSING ? g.activePassive : null,
      g.headstockMatching === '있음' ? '매칭헤드' : null
    ].filter(Boolean);

    return `
      <article class="tp-card tp-card-hover tp-guitar-card flex flex-col justify-between">
        <div>
          <!-- Top Quiet Brand Metadata & Accessible 48px Save Controls -->
          <div class="tp-card-header">
            <div class="tp-card-meta-stack">
              <div class="tp-card-brand-row">
                <span class="tp-card-brand">${escapeHtml(g.brand)}</span>
                ${matchScore !== null ? `<span class="tp-card-match tp-tabular">${matchScore}% 일치</span>` : ''}
              </div>
              <div class="tp-card-meta-sub tp-tabular">
                ${topSubParts.map((v) => `<span>${escapeHtml(v)}</span>`).join('<span class="tp-meta-sep" aria-hidden="true">·</span>')}
              </div>
            </div>
            <button type="button" class="icon-fav-btn tp-btn ${faved ? 'tp-btn-amber' : 'tp-btn-gray'}" data-id="${escapeHtml(g.id)}" aria-pressed="${faved ? 'true' : 'false'}">
              <span>${faved ? '저장됨' : '저장'}</span><span class="tp-sr-only"> (${escapeHtml(g.model)})</span>
            </button>
          </div>

          <!-- Official Photo + Title & Price/Rating Trigger -->
          <button type="button" class="open-detail-trigger tp-card-trigger" data-id="${escapeHtml(g.id)}">
            ${renderGuitarPhotoBox(g, false, idx)}
            <h3 class="tp-card-model-title">${escapeHtml(g.model)}</h3>
            <div class="tp-card-price-row">
              <span class="tp-price-text">${escapeHtml(formatPrice(g))}</span>
              ${ratingBadge}
            </div>
            ${metaLine ? `<div class="tp-card-meta-line">${escapeHtml(metaLine)}</div>` : ''}
            <span class="tp-sr-only"> 상세 보기</span>
          </button>

          <!-- Compact Quiet Spec Metadata -->
          ${compactSpecs.length ? `
          <div class="tp-card-specs-line tp-tabular">
            ${compactSpecs.map((v) => `<span>${escapeHtml(v)}</span>`).join('<span class="tp-meta-sep" aria-hidden="true">·</span>')}
          </div>` : ''}
        </div>

        <!-- Action Row (All 48px Accessible Controls) -->
        <div class="tp-card-actions">
          <button type="button" class="open-detail-trigger tp-btn tp-btn-soft tp-card-action-main" data-id="${escapeHtml(g.id)}">
            리뷰 AI요약 · 스펙
          </button>
          <button type="button" class="toggle-compare-btn tp-btn ${inCompare ? 'tp-btn-primary' : 'tp-btn-gray'} tp-card-action-sec" data-id="${escapeHtml(g.id)}" aria-pressed="${inCompare ? 'true' : 'false'}">
            ${inCompare ? `도면 ${compareSlot}` : '+ 도면비교'}
          </button>
          ${actionLinkUrl ? `
            <a href="${escapeHtml(actionLinkUrl)}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-gray tp-card-action-sec" title="공식/판매처 이동">
              ${escapeHtml(actionLinkLabel)}
            </a>` : ''}
        </div>
      </article>
    `;
  }

  function hasProfile(g) {
    const t = g.toneScores || {};
    return (t.clean || 0) + (t.crunch || 0) + (t.highGain || 0) + (t.playability || 0) > 0;
  }

  function isUsedListing(g) {
    return g.saleStatus === '중고존재' && g.dataStatus !== 'catalog';
  }

  function renderUsedMarket() {
    const box = document.getElementById('usedMarketBox');
    if (!box) return;
    const models = (state.usedMarket && state.usedMarket.models) || [];
    box.classList.toggle('tp-hidden', models.length === 0);
    if (models.length === 0) return;
    document.getElementById('usedMarketNote').textContent = state.usedMarket.note || '';
    const th = (t) => `<th scope="col">${escapeHtml(t)}</th>`;
    const td = (t, extraCls) => `<td class="${extraCls || ''}">${t}</td>`;
    const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
    document.getElementById('usedMarketTable').innerHTML =
      `<caption class="tp-sr-only">중고 시세 참고 집계표</caption><thead><tr>${th('브랜드')}${th('모델')}${th('최저')}${th('중앙값')}${th('최고')}${th('표본 수')}${th('기준일')}${th('출처')}</tr></thead><tbody>` +
      models.map((m) => {
        const u = m.usedPrice || {};
        const srcUrl = safeUrl(u.sourceUrl);
        const srcCell = srcUrl
          ? `<a href="${escapeHtml(srcUrl)}" target="_blank" rel="noopener noreferrer" class="tp-table-link">${escapeHtml(u.sourceName || '출처')}</a>`
          : escapeHtml(u.sourceName || MISSING);
        return `<tr>${td(escapeHtml(m.brand))}${td(escapeHtml(m.model))}${td(escapeHtml(won(u.min)), 'tp-tabular')}${td(escapeHtml(won(u.median)), 'tp-tabular')}${td(escapeHtml(won(u.max)), 'tp-tabular')}${td(escapeHtml(u.sampleSize), 'tp-tabular')}${td(escapeHtml(u.asOf), 'tp-tabular')}${td(srcCell, srcUrl ? 'tp-table-link-cell' : '')}</tr>`;
      }).join('') + '</tbody>';
  }

  function renderUsedView() {
    const inputEl = document.getElementById('usedSearchInput');
    const variants = I18N ? I18N.queryVariants(inputEl ? inputEl.value : '') : [];
    let list = state.guitars.filter(isUsedListing).filter(typeVisible);
    if (variants.length > 0) {
      list = list.filter((g) => {
        const hay = [g.brand, g.model, g.bodyShape, g.pickupConfig, manufacturerNames(g.brand)].join(' ').toLowerCase();
        return variants.some((v) => hay.includes(v));
      });
    }
    list = list.filter(isUsedListing);
    document.getElementById('usedCountBadge').textContent = `${list.length}대`;
    document.getElementById('usedGrid').innerHTML = list.map(renderGuitarCard).join('');
    document.getElementById('usedEmptyBox').classList.toggle('tp-hidden', list.length > 0);
    renderUsedMarket();
  }

  const PAGE_SIZE = 60;
  let lastExploreFilterSig = null;
  let lastExploreTotal = 0;
  let lastPaginationMode = '';
  let pageScrollToken = 0;

  function syncStickyHeaderHeight() {
    const header = document.getElementById('siteHeader');
    if (!header) return;
    const h = Math.ceil(header.getBoundingClientRect().height || header.offsetHeight || 84);
    document.documentElement.style.setProperty('--tp-header-height', `${h}px`);
  }

  function getExploreFilterSig() {
    const pref = state.algoEnabled ? getUserPref() : null;
    return JSON.stringify([state.filters, state.sortBy, state.algoEnabled, pref, state.guitarType]);
  }

  function getPaginationLayoutMode() {
    const w = window.innerWidth || document.documentElement.clientWidth || 1024;
    if (w <= 480) return 'mobile';
    if (w < 1024) return 'tablet';
    return 'desktop';
  }

  function buildPageTokens(currentPage, totalPages, mode) {
    if (totalPages <= 1) return [];

    if (mode === 'mobile') {
      if (totalPages <= 4) {
        return Array.from({ length: totalPages }, (_, i) => i + 1);
      }
      if (currentPage <= 2) {
        return [1, 2, 3, 'ellipsis', totalPages];
      }
      if (currentPage >= totalPages - 1) {
        return [1, 'ellipsis', totalPages - 2, totalPages - 1, totalPages];
      }
      return [1, 'ellipsis', currentPage, 'ellipsis', totalPages];
    }

    const siblingCount = mode === 'desktop' ? 2 : 1;
    const maxFull = siblingCount * 2 + 5;
    if (totalPages <= maxFull) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    const leftSibling = Math.max(currentPage - siblingCount, 2);
    const rightSibling = Math.min(currentPage + siblingCount, totalPages - 1);
    const showLeftEllipsis = leftSibling > 2;
    const showRightEllipsis = rightSibling < totalPages - 1;

    const tokens = [1];
    if (!showLeftEllipsis && showRightEllipsis) {
      const leftCount = 3 + siblingCount * 2;
      for (let p = 2; p <= leftCount; p++) tokens.push(p);
      tokens.push('ellipsis', totalPages);
    } else if (showLeftEllipsis && !showRightEllipsis) {
      tokens.push('ellipsis');
      const start = totalPages - (2 + siblingCount * 2);
      for (let p = start; p <= totalPages; p++) tokens.push(p);
    } else {
      tokens.push('ellipsis');
      for (let p = leftSibling; p <= rightSibling; p++) tokens.push(p);
      tokens.push('ellipsis', totalPages);
    }
    return tokens;
  }

  function scrollIntoViewAsync(element, options) {
    const result = element.scrollIntoView(options);
    if (result instanceof Promise) {
      return result;
    }
    return new Promise((resolve) => {
      let timeoutId;
      const finish = () => {
        clearTimeout(timeoutId);
        window.removeEventListener('scrollend', finish);
        window.removeEventListener('scroll', onScroll);
        resolve();
      };
      const onScroll = () => {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(finish, 100);
      };
      window.addEventListener('scrollend', finish, { once: true });
      window.addEventListener('scroll', onScroll, { passive: true });
      timeoutId = setTimeout(finish, 100);
    });
  }

  function focusExploreResultsHeading(isKeyboardNav) {
    const heading = document.getElementById('exploreResultsHeading');
    if (!heading || typeof heading.focus !== 'function') return;
    if (isKeyboardNav) {
      heading.setAttribute('data-kbd-focus', 'true');
      heading.addEventListener('blur', () => heading.removeAttribute('data-kbd-focus'), { once: true });
    } else {
      heading.removeAttribute('data-kbd-focus');
    }
    heading.focus({ preventScroll: true });
  }

  async function scrollToExploreResultsAndFocus(isKeyboardNav) {
    const token = ++pageScrollToken;
    syncStickyHeaderHeight();
    const resultsHeader = document.getElementById('exploreResultsHeader');
    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = prefersReducedMotion ? 'auto' : 'smooth';

    if (resultsHeader && typeof resultsHeader.scrollIntoView === 'function') {
      const scrollPromise = scrollIntoViewAsync(resultsHeader, { behavior, block: 'start' });
      focusExploreResultsHeading(isKeyboardNav);
      await scrollPromise;
      if (token !== pageScrollToken) return;
      focusExploreResultsHeading(isKeyboardNav);
    } else {
      focusExploreResultsHeading(isKeyboardNav);
    }
  }

  function announceExplorePage(currentPage, totalPages, totalItems, startNum, endNum) {
    const liveEl = document.getElementById('explorePageLive');
    if (!liveEl || totalItems <= 0) return;
    const msgKo = `${currentPage} / ${totalPages} 페이지로 이동했습니다. 전체 ${totalItems.toLocaleString('ko-KR')}대 중 ${startNum.toLocaleString('ko-KR')}–${endNum.toLocaleString('ko-KR')}번째 모델을 표시합니다.`;
    liveEl.textContent = '';
    requestAnimationFrame(() => {
      liveEl.textContent = I18N ? I18N.t(msgKo) : msgKo;
    });
  }

  function renderExplorePagination(totalItems, currentPage) {
    const nav = document.getElementById('explorePagination');
    const listEl = document.getElementById('explorePaginationList');
    const metaEl = document.getElementById('explorePageMeta');
    if (!nav || !listEl || !metaEl) return;

    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    if (totalItems === 0 || totalPages <= 1) {
      nav.classList.add('tp-hidden');
      listEl.innerHTML = '';
      metaEl.textContent = '';
      return;
    }

    const mode = getPaginationLayoutMode();
    lastPaginationMode = mode;
    const tokens = buildPageTokens(currentPage, totalPages, mode);
    const prevDisabled = currentPage <= 1;
    const nextDisabled = currentPage >= totalPages;

    const prevIcon = '<span class="tp-page-arrow" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" focusable="false"><path d="M10 3.5L5.5 8L10 12.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    const nextIcon = '<span class="tp-page-arrow" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" focusable="false"><path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';

    const itemsHtml = [];
    itemsHtml.push(`
      <li class="tp-page-item">
        <button type="button" class="tp-page-btn tp-page-nav" data-page="${currentPage - 1}"${prevDisabled ? ' disabled' : ''}>
          ${prevIcon}<span class="tp-page-nav-label">이전 페이지</span>
        </button>
      </li>
    `);

    tokens.forEach((tok) => {
      if (tok === 'ellipsis') {
        itemsHtml.push('<li class="tp-page-item" aria-hidden="true"><span class="tp-page-ellipsis">…</span></li>');
      } else {
        const isCurrent = tok === currentPage;
        itemsHtml.push(`
          <li class="tp-page-item">
            <button type="button" class="tp-page-btn tp-page-num${isCurrent ? ' is-current' : ''}" data-page="${tok}" aria-label="${tok} 페이지"${isCurrent ? ' aria-current="page"' : ''}>
              ${tok}
            </button>
          </li>
        `);
      }
    });

    itemsHtml.push(`
      <li class="tp-page-item">
        <button type="button" class="tp-page-btn tp-page-nav" data-page="${currentPage + 1}"${nextDisabled ? ' disabled' : ''}>
          <span class="tp-page-nav-label">다음 페이지</span>${nextIcon}
        </button>
      </li>
    `);

    listEl.innerHTML = itemsHtml.join('');

    const startNum = (currentPage - 1) * PAGE_SIZE + 1;
    const endNum = Math.min(currentPage * PAGE_SIZE, totalItems);
    metaEl.textContent = `${currentPage} / ${totalPages} 페이지 · ${startNum.toLocaleString('ko-KR')}–${endNum.toLocaleString('ko-KR')} / ${totalItems.toLocaleString('ko-KR')}대`;
    nav.classList.remove('tp-hidden');
  }

  async function goToExplorePage(targetPage, opts) {
    opts = opts || {};
    const list = getFilteredGuitars();
    const totalItems = list.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    const nextPage = Math.min(Math.max(1, parseInt(targetPage, 10) || 1), totalPages);
    if (nextPage === state.explorePage && !opts.force) return;

    const isKeyboardNav = lastInputModality === 'keyboard';
    state.explorePage = nextPage;
    if (state.view === 'explore' && !opts.skipHistory) {
      syncExploreHash(nextPage, { replace: !!opts.replaceHistory });
    }
    renderExplore();

    const startNum = totalItems === 0 ? 0 : (nextPage - 1) * PAGE_SIZE + 1;
    const endNum = Math.min(nextPage * PAGE_SIZE, totalItems);
    announceExplorePage(nextPage, totalPages, totalItems, startNum, endNum);

    if (opts.scroll !== false) {
      await scrollToExploreResultsAndFocus(isKeyboardNav);
    }
  }

  /* 다음 페이지 첫 줄 이미지를 브라우저가 한가할 때 낮은 우선순위로 미리 받아 둔다(데이터 절약 모드 제외). */
  let prefetchedImgs = [];
  function prefetchNextPageImages(list, fromIdx) {
    prefetchedImgs = [];
    if (state.view !== 'explore') return;
    const conn = navigator.connection || {};
    if (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || '')) return;
    const urls = list.slice(fromIdx, fromIdx + 24).map((g) => safeUrl(g.imageUrl)).filter(Boolean)
      .map((u) => sizedImageUrl(u, CARD_IMG_WIDTH)).slice(0, 3);
    if (urls.length === 0) return;
    const run = () => {
      prefetchedImgs = urls.map((u) => {
        const im = new Image();
        im.decoding = 'async';
        im.fetchPriority = 'low';
        im.referrerPolicy = 'no-referrer';
        im.src = u;
        return im;
      });
    };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 1200);
  }

  function renderExplore() {
    const list = getFilteredGuitars();
    const totalItems = list.length;
    lastExploreTotal = totalItems;
    document.getElementById('resultCountBadge').textContent = `${totalItems}대`;
    renderActiveFilterChips();

    const gA = state.guitars.find((x) => x.id === state.compareIds[0]);
    const gB = state.guitars.find((x) => x.id === state.compareIds[1]);
    document.getElementById('compareBarLabel').textContent =
      (gA && gB) ? `선택됨: ${gA.brand} ${gA.model.split(' ')[0]} vs ${gB.brand} ${gB.model.split(' ')[0]}` : '2대를 선택해 도면 비교';

    const grid = document.getElementById('guitarGrid');
    const empty = document.getElementById('emptyStateBox');

    const sig = getExploreFilterSig();
    if (lastExploreFilterSig !== null && sig !== lastExploreFilterSig) {
      state.explorePage = 1;
      if (state.view === 'explore') syncExploreHash(1, { replace: true });
    }
    lastExploreFilterSig = sig;

    if (totalItems === 0) {
      state.explorePage = 1;
      grid.innerHTML = '';
      empty.classList.remove('tp-hidden');
      renderExplorePagination(0, 1);
    } else {
      empty.classList.add('tp-hidden');
      const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
      const clampedPage = Math.min(Math.max(1, parseInt(state.explorePage, 10) || 1), totalPages);
      if (clampedPage !== state.explorePage) {
        state.explorePage = clampedPage;
        if (state.view === 'explore') syncExploreHash(clampedPage, { replace: true });
      }
      const startIdx = (clampedPage - 1) * PAGE_SIZE;
      grid.innerHTML = list.slice(startIdx, startIdx + PAGE_SIZE).map(renderGuitarCard).join('');
      renderExplorePagination(totalItems, clampedPage);
      prefetchNextPageImages(list, startIdx + PAGE_SIZE);
    }
    if (state.view === 'used') renderUsedView();
  }

  /* =====================================================================
     8. DETAIL VIEW (#/guitar/<id>) & EXPLORE HASH ROUTING (#explore?page=N)
     ===================================================================== */
  const DETAIL_HASH = '#/guitar/';
  let listScrollY = 0;
  let cameFromList = false;
  let lastHandledNavKey = '';
  const TITLE_KO = document.title;

  function parseExploreHash(hashStr) {
    const h = String(hashStr || '');
    const m = h.match(/^#\/?explore(?:\?(.*))?$/);
    if (!m) return null;
    let page = 1;
    if (m[1]) {
      const params = new URLSearchParams(m[1]);
      const raw = parseInt(params.get('page'), 10);
      if (Number.isFinite(raw) && raw >= 1) page = raw;
    }
    return { page };
  }

  function buildExploreHash(page) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    return p > 1 ? `#explore?page=${p}` : '#explore';
  }

  function currentNavKey() {
    let st = '';
    try { st = JSON.stringify(history.state); } catch (e) { st = ''; }
    return `${location.href}|${st}`;
  }

  function syncExploreHash(page, opts) {
    opts = opts || {};
    const p = Math.max(1, parseInt(page, 10) || 1);
    const targetHash = buildExploreHash(p);
    const nextUrl = location.pathname + location.search + targetHash;
    const nextState = { view: 'explore', page: p };
    if (location.hash === targetHash || opts.replace) {
      history.replaceState(nextState, '', nextUrl);
    } else {
      history.pushState(nextState, '', nextUrl);
    }
    lastHandledNavKey = currentNavKey();
  }

  function openDetailModal(guitarId) {
    if (!state.guitars.some((x) => x.id === guitarId)) return;
    listScrollY = window.scrollY;
    cameFromList = true;
    if (state.view === 'explore') {
      syncExploreHash(state.explorePage, { replace: true });
    }
    location.hash = DETAIL_HASH + encodeURIComponent(guitarId);
  }

  function currentDetailId() {
    if (!location.hash.startsWith(DETAIL_HASH)) return null;
    try { return decodeURIComponent(location.hash.slice(DETAIL_HASH.length)); } catch (e) { return null; }
  }

  function leaveDetail() {
    if (cameFromList && currentDetailId()) { history.back(); return; }
    const backView = state.lastListView || 'explore';
    if (backView === 'explore') {
      syncExploreHash(state.explorePage, { replace: true });
    } else {
      history.replaceState({ view: backView }, '', location.pathname + location.search);
      lastHandledNavKey = currentNavKey();
    }
    route({ focusHeading: true });
  }

  function pickDefaultReviewTab(g) {
    const r = g.reviews || {};
    const cur = state.detailReviewSource;
    if (Array.isArray(r[cur]) && r[cur].length > 0) return cur;
    if (Array.isArray(r.global) && r.global.length > 0) return 'global';
    if (Array.isArray(r.mule) && r.mule.length > 0) return 'mule';
    if (Array.isArray(r.dc) && r.dc.length > 0) return 'dc';
    return 'mule';
  }

  function route(opts) {
    opts = opts || {};
    lastHandledNavKey = currentNavKey();
    const id = currentDetailId();
    if (id) {
      const g = state.guitars.find((x) => x.id === id);
      if (g) {
        if (state.activeDetailId !== id) {
          state.activeDetailId = id;
          state.detailReviewSource = pickDefaultReviewTab(g);
          state.detailBlueprintTab = '2d';
          if (BP3D) BP3D.disposeAll();
        }
        renderDetailModalContent();
        showView('detail', Object.assign({ scrollTop: true }, opts));
        document.title = `${g.brand} ${g.model} — TonePick`;
        return;
      }
      if (state.guitars.length === 0) return;
      history.replaceState(null, '', location.pathname + location.search);
      lastHandledNavKey = currentNavKey();
      showToast('찾을 수 없는 기타입니다.');
    }
    state.activeDetailId = null;

    let hashView = (location.hash.match(/^#\/(quiz|login|signup)$/) || [])[1];
    if ((hashView === 'login' || hashView === 'signup') && isStaticModeActive() && !state.currentUser) {
      // 읽기 전용 모드에서는 로그인·가입 화면에 직접 접근해도 탐색 화면으로 돌려보낸다.
      state.explorePage = 1;
      syncExploreHash(1, { replace: true });
      hashView = null;
    }
    if (hashView) {
      showView(hashView, Object.assign({ scrollTop: true }, opts));
      return;
    }

    const exploreHash = parseExploreHash(location.hash);
    if (exploreHash) {
      const prevView = state.view;
      const prevPage = state.explorePage;
      state.explorePage = exploreHash.page;
      document.title = I18N ? I18N.t(TITLE_KO) : TITLE_KO;

      if (prevView === 'detail') {
        showView('explore', Object.assign({ restoreScroll: true }, opts));
        return;
      }
      if (prevView === 'explore' && !opts.initial && exploreHash.page !== prevPage) {
        renderExplore();
        const totalPages = Math.max(1, Math.ceil(lastExploreTotal / PAGE_SIZE));
        const clamped = Math.min(Math.max(1, state.explorePage), totalPages);
        const startNum = lastExploreTotal === 0 ? 0 : (clamped - 1) * PAGE_SIZE + 1;
        const endNum = Math.min(clamped * PAGE_SIZE, lastExploreTotal);
        announceExplorePage(clamped, totalPages, lastExploreTotal, startNum, endNum);
        scrollToExploreResultsAndFocus(lastInputModality === 'keyboard');
        return;
      }
      showView('explore', opts);
      return;
    }

    document.title = I18N ? I18N.t(TITLE_KO) : TITLE_KO;
    const prevView = state.view;
    if (opts.fromHistory && history.state && history.state.view) {
      const histView = history.state.view;
      if (histView === 'explore') {
        state.explorePage = Math.max(1, parseInt(history.state.page, 10) || 1);
      }
      showView(histView, Object.assign({ restoreScroll: prevView === 'detail' }, opts));
      return;
    }

    if (state.view === 'login' || state.view === 'signup') state.view = state.lastListView || 'explore';
    if (opts.fromHistory && state.view === 'explore') state.explorePage = 1;
    showView(state.view === 'detail' ? (state.lastListView || 'explore') : state.view, Object.assign({ restoreScroll: prevView === 'detail' }, opts));
  }

  function handleHistoryNavigation() {
    const key = currentNavKey();
    if (key === lastHandledNavKey) return;
    lastHandledNavKey = key;
    route({ focusHeading: true, fromHistory: true });
  }

  function renderReviewSummaryCard(g) {
    if (!hasReviewSummary(g)) return '';
    const rs = g.reviewSummary;
    const scale = rs.ratingScale || 5;
    const avg = typeof rs.avgRating === 'number' && rs.avgRating > 0 ? rs.avgRating.toFixed(1) : null;
    const count = rs.reviewCount > 0 ? rs.reviewCount : 0;
    const pros = Array.isArray(rs.pros) ? rs.pros.filter(Boolean) : [];
    const cons = Array.isArray(rs.cons) ? rs.cons.filter(Boolean) : [];
    const sources = Array.isArray(rs.sources) ? rs.sources : [];

    return `
      <section class="tp-review-summary" aria-labelledby="reviewSummaryHeading">
        <div class="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <h3 id="reviewSummaryHeading" style="font-size:17px;font-weight:700;margin:0 0 4px 0;color:var(--color-on-surface);">종합 평점 · 리뷰 요약</h3>
            <div style="font-size:13px;color:var(--color-on-surface-muted);">
              ${count > 0 ? `총 ${count}건 리뷰 기반` : '공개 출처 기반 요약'}${rs.verifiedAt ? ` · 확인일 ${escapeHtml(rs.verifiedAt)}` : ''}
            </div>
          </div>
          ${avg ? `
            <div class="tp-review-score-box">
              <span class="tp-sr-only">평균 평점 </span>
              <span class="tp-rating-star" aria-hidden="true" style="font-size:20px;">★</span>
              <span class="tp-review-score-num">${avg}</span>
              <span style="font-size:13px;font-weight:700;">/ ${scale}</span>
            </div>` : ''}
        </div>

        ${rs.verdict ? `<p style="font-size:15px;font-weight:700;color:var(--color-on-surface);margin:0 0 12px 0;line-height:1.5;">${escapeHtml(rs.verdict)}</p>` : ''}

        ${(pros.length > 0 || cons.length > 0) ? `
          <div class="tp-grid-2 mb-3" style="gap:12px;">
            ${pros.length > 0 ? `
              <div style="background:var(--color-success-container);border-radius:14px;padding:12px 14px;">
                <div style="font-size:13px;font-weight:600;color:var(--color-on-success-container);margin-block-end:6px;">주요 장점</div>
                <ul style="margin:0;padding-inline-start:18px;font-size:13.5px;color:var(--color-on-surface);">
                  ${pros.map((p) => `<li style="margin-block-end:4px;">${escapeHtml(p)}</li>`).join('')}
                </ul>
              </div>` : ''}
            ${cons.length > 0 ? `
              <div style="background:var(--color-error-container);border-radius:14px;padding:12px 14px;">
                <div style="font-size:13px;font-weight:600;color:var(--color-on-error-container);margin-block-end:6px;">체크할 단점</div>
                <ul style="margin:0;padding-inline-start:18px;font-size:13.5px;color:var(--color-on-surface);">
                  ${cons.map((c) => `<li style="margin-block-end:4px;">${escapeHtml(c)}</li>`).join('')}
                </ul>
              </div>` : ''}
          </div>` : ''}

        ${rs.bestFor ? `
          <div style="padding:10px 14px;background:var(--color-primary-container);border-radius:12px;font-size:13.5px;color:var(--color-on-primary-container);font-weight:700;">
            추천 대상: ${escapeHtml(rs.bestFor)}
          </div>` : ''}

        ${sources.length > 0 ? `
          <div style="margin-block-start:14px;">
            <div style="font-size:13px;font-weight:600;color:var(--color-on-surface-variant);margin-block-end:6px;">검증된 리뷰 출처</div>
            <div class="tp-review-sources">
              ${sources.map((s) => {
                const href = safeUrl(s && s.url);
                const sRating = s && typeof s.rating === 'number' && s.rating > 0 ? `★ ${s.rating.toFixed(1)}` : '';
                const sCount = s && Number(s.reviewCount) > 0 ? `리뷰 ${Number(s.reviewCount)}건` : '';
                const meta = [sRating, sCount].filter(Boolean).join(' · ');
                const inner = `
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span style="font-size:13.5px;font-weight:600;color:${href ? 'var(--color-primary)' : 'var(--color-on-surface)'};">${escapeHtml((s && s.name) || '출처')}</span>
                    ${meta ? `<span class="tp-tabular" style="font-size:12.5px;font-weight:700;color:var(--color-on-warning-container);">${escapeHtml(meta)}</span>` : ''}
                  </div>
                  ${s && s.excerpt ? `<div style="font-size:13px;color:var(--color-on-surface-variant);line-height:1.45;">“${escapeHtml(s.excerpt)}”</div>` : ''}
                `;
                return href
                  ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="tp-source-card">${inner}</a>`
                  : `<div class="tp-source-card">${inner}</div>`;
              }).join('')}
            </div>
          </div>` : ''}
      </section>
    `;
  }

  function setDetailBlueprintTab(tab) {
    const next = tab === '3d' ? '3d' : '2d';
    state.detailBlueprintTab = next;
    const g = state.guitars.find((x) => x.id === state.activeDetailId);
    const tab2d = document.getElementById('detailBpTab2d');
    const tab3d = document.getElementById('detailBpTab3d');
    const panel2d = document.getElementById('detailBpPanel2d');
    const panel3d = document.getElementById('detailBpPanel3d');
    const mount3d = document.getElementById('detailBp3dMount');
    if (tab2d) {
      tab2d.setAttribute('aria-selected', next === '2d' ? 'true' : 'false');
      tab2d.tabIndex = next === '2d' ? 0 : -1;
    }
    if (tab3d) {
      tab3d.setAttribute('aria-selected', next === '3d' ? 'true' : 'false');
      tab3d.tabIndex = next === '3d' ? 0 : -1;
    }
    if (panel2d) {
      panel2d.classList.toggle('tp-hidden', next !== '2d');
      panel2d.hidden = next !== '2d';
    }
    if (panel3d) {
      panel3d.classList.toggle('tp-hidden', next !== '3d');
      panel3d.hidden = next !== '3d';
    }
    if (next === '3d' && mount3d && BP3D && g && hasBlueprintSpec(g)) {
      BP3D.mount(mount3d, { guitars: [g], mode: 'single' });
    } else if (mount3d && BP3D) {
      BP3D.disposeContainer(mount3d);
    }
  }

  function renderDetailModalContent() {
    const g = state.guitars.find((x) => x.id === state.activeDetailId);
    if (!g) return;
    const existingDetail3d = document.getElementById('detailBp3dMount');
    if (existingDetail3d && BP3D) BP3D.disposeContainer(existingDetail3d);
    const faved = getFavList().includes(g.id);
    const aiOpen = !!state.aiRevealedIds[g.id];

    const muleReviews = (g.reviews && Array.isArray(g.reviews.mule)) ? g.reviews.mule : [];
    const dcReviews = (g.reviews && Array.isArray(g.reviews.dc)) ? g.reviews.dc : [];
    const globalReviews = (g.reviews && Array.isArray(g.reviews.global)) ? g.reviews.global : [];
    const activeSrc = ['mule', 'dc', 'global'].includes(state.detailReviewSource) ? state.detailReviewSource : 'mule';
    const reviews = activeSrc === 'global' ? globalReviews : (activeSrc === 'dc' ? dcReviews : muleReviews);

    document.getElementById('detailBrandRow').innerHTML = `
      <span class="tp-pill tp-pill-blue">${escapeHtml(g.brand)}</span>
      <span class="tp-pill">${escapeHtml(g.brandTier || '해외 대기업')}</span>
      ${renderSaleStatusBadge(g)}
      ${g.targetLevel && hasProfile(g) ? `<span class="tp-pill">${escapeHtml(g.targetLevel)}</span>` : ''}
      ${g.toneFeel && g.toneFeel !== MISSING ? `<span class="tp-pill tp-pill-green">${escapeHtml(g.toneFeel)}</span>` : ''}
      ${renderCardRatingBadge(g)}
    `;
    document.getElementById('detailTitle').textContent = g.model;

    const isAcoustic = GT && GT.typeOf(g) === 'acoustic';
    const ELECTRIC_ONLY_SPECS = ['헤드 매칭', '픽업 셀렉터', '볼륨 노브', '톤 노브', '푸쉬풀 노브', '액티브/패시브', '킬스위치 유무', '픽가드 스타일'];
    const acousticSpecs = isAcoustic ? [
      ['바디 크기', BODY_CLASS_LABELS[GT.bodyClass(g)] || MISSING], ['줄 · 픽업', SUBTYPE_LABELS[GT.subtypeOf(g)] || MISSING]
    ] : [];
    const specRows = acousticSpecs.concat([
      ['바디 쉐입', g.bodyShape], ['바디 목재', g.bodyWood], ['넥 목재', g.neckWood],
      ['프렛 수', g.frets], ['크기 / 실측', g.lengthMm ? `${g.sizeCategory} (${g.lengthMm}×${g.widthMm}mm)` : MISSING],
      ['프렛 스케일', g.scaleMm ? `${g.scaleLength} (${g.scaleMm}mm)` : g.scaleLength], ['헤드 디자인', g.headstockDesign],
      ['헤드 매칭', g.headstockMatching], ['픽업 구성', g.pickupConfig],
      ['픽업 셀렉터', g.pickupSelector], ['볼륨 노브', g.volumeKnobs], ['톤 노브', g.toneKnobs],
      ['브릿지 타입', g.bridgeType], ['포지션마크', g.positionMark], ['푸쉬풀 노브', g.pushPull],
      ['액티브/패시브', g.activePassive], ['킬스위치 유무', g.killswitch],
      ['픽가드 스타일', g.pickguardStyle], ['너트 재질', g.nutType], ['전체 톤 느낌', g.toneFeel]
    ]).filter(([k]) => !(isAcoustic && ELECTRIC_ONLY_SPECS.includes(k)));

    const officialHref = safeUrl(g.officialUrl);
    const dealerHref = safeUrl(g.dealerSearchUrl);
    const blueprintHref = safeUrl(g.blueprintUrl);
    const showCommunitySection = totalCommunityReviewCount(g) > 0 || hasAiSummary(g) || hasProfile(g);

    document.getElementById('detailBody').innerHTML = `
      <div class="tp-grid-2 mb-5">
        <div class="tp-well" style="display:flex;flex-direction:column;justify-content:space-between;">
          ${renderGuitarPhotoBox(g, true)}
          ${g.partsReplaced ? `<div style="margin-block-start:10px;padding:9px 12px;background:var(--color-error-container);color:var(--color-on-error-container);border-radius:10px;font-size:13px;font-weight:700;">부품교체 내역: ${escapeHtml(g.partsReplacedNote || '중고 부품 교체 이력 있음')}</div>` : ''}
          <div class="flex flex-col gap-1 mt-3">
            ${g.colorName ? `<span style="font-size:13px;color:var(--color-on-surface-variant);font-weight:600;">대표 컬러: ${escapeHtml(g.colorName)}</span>` : ''}
            <span class="tp-price-text" style="font-size:16px;">${escapeHtml(formatPrice(g))}</span>
          </div>
        </div>

        <div class="flex flex-col justify-between gap-3">
          ${!hasProfile(g) ? `
            <div class="tp-well" style="border-style:dashed;font-size:13.5px;color:var(--color-on-surface-variant);font-weight:600;">
              ${g.dataStatus === 'official' ? '공식 사이트에서 확인된 정보만 표시합니다. 톤 프로파일 점수는 아직 집계되지 않았습니다.' : '검증 전 목록 — 가격·치수·이미지·리뷰는 아직 확인되지 않았습니다. 공식 링크에서 확인해 주세요.'}
            </div>` : `
            <div class="tp-well">
              <div style="font-size:14px;font-weight:600;margin-block-end:10px;">톤 & 연주감 프로파일</div>
              ${[
                ['클린 톤', g.toneScores.clean, '#3F6B2B'],
                ['크런치 / 드라이브', g.toneScores.crunch, '#047857'],
                ['하이게인 / 메탈', g.toneScores.highGain, '#DC2626'],
                ['연주 편의성', g.toneScores.playability, '#6D28D9']
              ].map(([label, val, col]) => `
                <div class="mb-2">
                  <div class="flex justify-between tp-tabular" style="font-size:13px;font-weight:700;margin-block-end:4px;">
                    <span>${escapeHtml(label)}</span><span>${Number(val)}/100</span>
                  </div>
                  <div style="block-size:8px;background:var(--color-surface-container-high);border-radius:999px;overflow:hidden;">
                    <div style="inline-size:${Math.max(0, Math.min(100, Number(val) || 0))}%;block-size:100%;background:${col};border-radius:999px;"></div>
                  </div>
                </div>
              `).join('')}
            </div>`}

          <div class="flex flex-wrap gap-2">
            ${officialHref ? `
              <a href="${escapeHtml(officialHref)}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-primary" style="flex:1;">
                ${g.dataStatus === 'catalog' ? '공식 사이트 검색' : '공식 홈페이지 바로가기'}
              </a>` : ''}
            ${dealerHref ? `
              <a href="${escapeHtml(dealerHref)}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-soft">
                뮬 매물/시세
              </a>` : ''}
          </div>
          <div class="flex flex-wrap gap-2">
            <button id="detailFavBtn" type="button" class="tp-btn ${faved ? 'tp-btn-amber' : 'tp-btn-gray'}" aria-pressed="${faved ? 'true' : 'false'}" style="flex:1;">
              ${faved ? '즐겨찾기됨' : '즐겨찾기'}
            </button>
            <button id="detailCompareBtn" type="button" class="tp-btn tp-btn-gray">도면 비교 담기</button>
          </div>
        </div>
      </div>

      ${renderReviewSummaryCard(g)}

      ${!showCommunitySection ? '' : `
        <!-- Community & Global Reviews (Mule / DC Inside / Global) + AI Summary -->
        <section class="tp-well mb-5" style="padding:18px;" aria-labelledby="communityReviewsHeading">
          <div class="mb-3">
            <h3 id="communityReviewsHeading" style="font-size:16px;font-weight:700;margin:0 0 4px 0;">커뮤니티 · 해외 공식 리뷰 & AI 핵심 요약</h3>
            <div style="font-size:13px;color:var(--color-on-surface-muted);">뮬(Mule) · 디시 일렉갤 · 해외·공식 출처별 리뷰와 핵심 요약을 함께 확인하세요.</div>
          </div>

          <div class="tp-tablist" role="tablist" aria-label="리뷰 출처 탭">
            <button type="button" role="tab" id="revTab-mule" aria-selected="${activeSrc === 'mule' ? 'true' : 'false'}" class="tp-tab-btn review-src-btn" data-src="mule">
              <span>뮬(Mule)</span> <span class="tp-tabular">(${muleReviews.length})</span>
            </button>
            <button type="button" role="tab" id="revTab-dc" aria-selected="${activeSrc === 'dc' ? 'true' : 'false'}" class="tp-tab-btn review-src-btn" data-src="dc">
              <span>디시 일렉갤</span> <span class="tp-tabular">(${dcReviews.length})</span>
            </button>
            <button type="button" role="tab" id="revTab-global" aria-selected="${activeSrc === 'global' ? 'true' : 'false'}" class="tp-tab-btn review-src-btn" data-src="global">
              <span>해외·공식</span> <span class="tp-tabular">(${globalReviews.length})</span>
            </button>
          </div>

          <div role="tabpanel" aria-labelledby="revTab-${activeSrc}" class="flex flex-col gap-2 mb-3">
            ${reviews.length > 0 ? reviews.map((txt) => `
              <div style="background:var(--color-surface);border:1px solid var(--color-outline-variant);border-radius:12px;padding:12px 14px;font-size:14px;color:var(--color-on-surface-variant);line-height:1.55;">
                “${escapeHtml(txt)}”
              </div>
            `).join('') : `
              <div style="background:var(--color-surface);border:1px dashed var(--color-outline);border-radius:12px;padding:16px;font-size:13.5px;color:var(--color-on-surface-muted);text-align:center;">
                선택한 출처에 등록된 리뷰가 아직 없습니다.
              </div>
            `}
          </div>

          ${hasAiSummary(g) ? `
            <button id="runAiSummaryBtn" type="button" class="tp-btn tp-btn-primary" aria-expanded="${aiOpen ? 'true' : 'false'}" aria-controls="aiSummaryDrawer" style="inline-size:100%;">
              ${aiOpen ? 'AI 리뷰 요약 접기' : '리뷰 통합 AI 핵심 요약 보기'}
            </button>

            ${aiOpen ? `
              <div id="aiSummaryDrawer" style="margin-block-start:12px;background:var(--color-surface);border:1.5px solid rgba(37,99,235,0.28);border-radius:16px;padding:16px;">
                <div class="flex items-center gap-2 flex-wrap mb-2">
                  <span class="tp-pill tp-pill-blue">AI 요약 완료</span>
                  <span style="font-size:14.5px;font-weight:700;color:var(--color-on-surface);">${escapeHtml(g.aiSummary.oneLiner)}</span>
                </div>
                <div class="tp-grid-2 mt-3" style="gap:12px;">
                  ${(g.aiSummary.pros && g.aiSummary.pros.length) ? `
                    <div style="background:var(--color-success-container);border-radius:12px;padding:12px 14px;">
                      <div style="font-size:13px;font-weight:600;color:var(--color-on-success-container);margin-block-end:6px;">주요 장점</div>
                      <ul style="margin:0;padding-inline-start:18px;font-size:13.5px;color:var(--color-on-surface);">
                        ${g.aiSummary.pros.map((p) => `<li style="margin-block-end:4px;">${escapeHtml(p)}</li>`).join('')}
                      </ul>
                    </div>` : ''}
                  ${(g.aiSummary.cons && g.aiSummary.cons.length) ? `
                    <div style="background:var(--color-error-container);border-radius:12px;padding:12px 14px;">
                      <div style="font-size:13px;font-weight:600;color:var(--color-on-error-container);margin-block-end:6px;">체크할 단점</div>
                      <ul style="margin:0;padding-inline-start:18px;font-size:13.5px;color:var(--color-on-surface);">
                        ${g.aiSummary.cons.map((c) => `<li style="margin-block-end:4px;">${escapeHtml(c)}</li>`).join('')}
                      </ul>
                    </div>` : ''}
                </div>
                ${g.aiSummary.bestFor ? `
                  <div style="margin-block-start:10px;padding:10px 12px;background:var(--color-primary-container);border-radius:12px;font-size:13.5px;color:var(--color-on-primary-container);font-weight:700;">
                    추천 대상: ${escapeHtml(g.aiSummary.bestFor)}
                  </div>` : ''}
              </div>
            ` : ''}
          ` : ''}
        </section>
      `}

      <!-- Source & Verification -->
      <div class="tp-well mb-5">
        <h3 style="font-size:16px;font-weight:700;margin:0 0 10px 0;">출처 · 검수</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%, 210px),1fr));gap:10px;font-size:13px;">
          <div><div style="color:var(--color-on-surface-muted);font-weight:600;">데이터 상태</div><div style="font-weight:700;">${g.dataStatus === 'official' ? '공식 사이트 확인' : (g.dataStatus === 'catalog' ? '검증 전 목록' : '공식 출처 검증 등록')}</div></div>
          <div><div style="color:var(--color-on-surface-muted);font-weight:600;">확인일</div><div class="tp-tabular" style="font-weight:700;">${escapeHtml(g.verifiedAt || MISSING)}</div></div>
          <div><div style="color:var(--color-on-surface-muted);font-weight:600;">검수 결과</div><div style="font-weight:700;">${g.verification === 'verified' ? '공식 페이지 대조 완료' : (g.verification === 'partial' ? '일부 항목 대조 실패(제외됨)' : (g.verification === 'unverified' ? '페이지 접근 불가로 미검수' : MISSING))}</div></div>
          <div><div style="color:var(--color-on-surface-muted);font-weight:600;">가격 기준</div><div style="font-weight:700;">${g.priceKrw > 0 ? '원화 가격 범위' : (g.priceUsd > 0 ? '공식 상점 달러 가격 (환산 아님)' : (g.priceForeign ? `공식 ${escapeHtml(g.priceForeign.currency)} 가격 (환산 아님)` : MISSING))}</div></div>
          ${g.colorOptions && g.colorOptions.length ? `<div><div style="color:var(--color-on-surface-muted);font-weight:600;">색상 옵션</div><div style="font-weight:700;">${escapeHtml(g.colorOptions.join(', '))}</div></div>` : ''}
        </div>
        ${g.sourceNote ? `<div style="font-size:13px;color:var(--color-on-surface-muted);margin-block-start:10px;">${escapeHtml(g.sourceNote)}</div>` : ''}
      </div>

      <!-- Official / Parametric Blueprint & 3D Viewer -->
      <section class="mb-5" aria-labelledby="detailBlueprintHeading">
        ${hasBlueprintSpec(g) ? `
          <div class="tp-bp-section-head">
            <h3 id="detailBlueprintHeading" class="tp-card-title tp-m-0">정밀 도면 · 3D 모델</h3>
            <div class="tp-tablist tp-tablist-inline" role="tablist" aria-label="도면 보기 방식">
              <button id="detailBpTab2d" type="button" role="tab" aria-selected="${state.detailBlueprintTab === '2d' ? 'true' : 'false'}" tabindex="${state.detailBlueprintTab === '2d' ? '0' : '-1'}" class="tp-tab-btn detail-bp-tab-btn" data-bptab="2d">2D 도면</button>
              <button id="detailBpTab3d" type="button" role="tab" aria-selected="${state.detailBlueprintTab === '3d' ? 'true' : 'false'}" tabindex="${state.detailBlueprintTab === '3d' ? '0' : '-1'}" class="tp-tab-btn detail-bp-tab-btn" data-bptab="3d">3D 모델</button>
            </div>
          </div>
          <div id="detailBpPanel2d" role="tabpanel" aria-labelledby="detailBpTab2d" class="${state.detailBlueprintTab === '2d' ? '' : 'tp-hidden'}"${state.detailBlueprintTab === '2d' ? '' : ' hidden'}>
            ${BP2D.renderDetailBlueprintHtml(g)}
          </div>
          <div id="detailBpPanel3d" role="tabpanel" aria-labelledby="detailBpTab3d" class="${state.detailBlueprintTab === '3d' ? '' : 'tp-hidden'}"${state.detailBlueprintTab === '3d' ? '' : ' hidden'}>
            <div id="detailBp3dMount"></div>
          </div>` : `
          <h3 id="detailBlueprintHeading" style="font-size:16px;font-weight:700;margin:0 0 10px 0;">도면 (공식 제공)</h3>
          ${blueprintHref ? `
            <div style="background:var(--color-surface);border:1px solid var(--color-outline-variant);border-radius:16px;padding:12px;text-align:center;">
              <img src="${escapeHtml(blueprintHref)}" alt="${escapeHtml(g.brand)} ${escapeHtml(g.model)} 도면" loading="lazy" referrerpolicy="no-referrer" style="max-inline-size:100%;block-size:auto;max-block-size:420px;object-fit:contain;" onerror="this.parentNode.innerHTML='<div class=&quot;tp-no-blueprint&quot;>도면 없음</div>'" />
            </div>` : `
            <div class="tp-no-blueprint">도면 없음</div>
            <div style="font-size:13px;color:var(--color-on-surface-muted);margin-block-start:6px;">공식 사이트에서 제공하는 도면이 확인되지 않았습니다. 임의로 그린 도면은 표시하지 않습니다.</div>`}`}
      </section>

      <!-- Complete Spec Grid -->
      <div>
        <h3 style="font-size:16px;font-weight:700;margin:0 0 10px 0;">전체 ${specRows.length}개 상세 스펙</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%, 180px),1fr));gap:10px;">
          ${specRows.map(([k, v]) => `
            <div style="background:var(--color-surface-container-low);border:1px solid var(--color-outline-variant);border-radius:12px;padding:10px 12px;">
              <div style="font-size:12px;font-weight:600;color:var(--color-on-surface-muted);">${escapeHtml(k)}</div>
              <div style="font-size:13.5px;font-weight:700;color:var(--color-on-surface);margin-block-start:3px;">${escapeHtml(v)}</div>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    if (hasBlueprintSpec(g) && state.detailBlueprintTab === '3d') {
      const mountEl = document.getElementById('detailBp3dMount');
      if (mountEl && BP3D) BP3D.mount(mountEl, { guitars: [g], mode: 'single' });
    }
  }

  /* =====================================================================
     9. DUAL GUITAR BLUEPRINT CANVAS OVERLAY COMPARISON
     ===================================================================== */
  function populateCompareSelects() {
    const selA = document.getElementById('compareSelectA');
    const selB = document.getElementById('compareSelectB');
    const cmp = state.guitars.filter(isComparable);
    if (!cmp.length) return;
    const opts = cmp.map((g) => `<option value="${escapeHtml(g.id)}">[${escapeHtml(g.brand)}] ${escapeHtml(g.model)}</option>`).join('');
    selA.innerHTML = opts;
    selB.innerHTML = opts;
    if (!cmp.some((g) => g.id === state.compareIds[0])) state.compareIds[0] = cmp[0].id;
    if (!cmp.some((g) => g.id === state.compareIds[1])) state.compareIds[1] = (cmp[1] || cmp[0]).id;
    selA.value = state.compareIds[0];
    selB.value = state.compareIds[1];
  }

  function applyBlueprintImageOrientation(img, layer) {
    if (!img || !layer) return;
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    if (nw <= 0 || nh <= 0) return;

    const innerW = layer.clientWidth || Number(layer.dataset.innerW) || 0;
    const innerH = layer.clientHeight || Number(layer.dataset.innerH) || 0;
    if (innerW > 0 && innerH > 0) {
      layer.style.setProperty('--tp-bp-inner-w', `${innerW}px`);
      layer.style.setProperty('--tp-bp-inner-h', `${innerH}px`);
    }

    const isLayerLandscape = innerW >= innerH;
    const isImagePortrait = nh > nw;
    const shouldRotate = isLayerLandscape && isImagePortrait;

    img.classList.toggle('tp-bp-img-rotated', shouldRotate);
    img.classList.remove('tp-bp-img-pending');
    img.dataset.orient = isImagePortrait ? 'portrait' : (nw > nh ? 'landscape' : 'square');
    img.dataset.rotated = shouldRotate ? 'true' : 'false';
    layer.dataset.orient = img.dataset.orient;
    layer.dataset.rotated = img.dataset.rotated;
  }

  function renderBlueprintCanvas() {
    const wrap = document.getElementById('blueprintCanvasWrap');
    if (!wrap) return;
    const gA = state.guitars.find((g) => g.id === state.compareIds[0]);
    const gB = state.guitars.find((g) => g.id === state.compareIds[1]);
    if (!gA || !gB) return;

    const w = wrap.clientWidth || 720;
    const h = wrap.clientHeight || 440;
    const dimA = BP2D ? BP2D.getCanvasDimsMm(gA) : { lengthMm: gA.lengthMm, widthMm: gA.widthMm, scaleMm: gA.scaleMm, nutXMm: gA.lengthMm - 175, bridgeXMm: 145 };
    const dimB = BP2D ? BP2D.getCanvasDimsMm(gB) : { lengthMm: gB.lengthMm, widthMm: gB.widthMm, scaleMm: gB.scaleMm, nutXMm: gB.lengthMm - 175, bridgeXMm: 145 };

    const customA = state.customBlueprints && state.customBlueprints[gA.id];
    const customB = state.customBlueprints && state.customBlueprints[gB.id];
    const useParamA = !customA && hasBlueprintSpec(gA);
    const useParamB = !customB && hasBlueprintSpec(gB);
    const srcA = (customA && customA.startsWith('data:image/')) ? customA : (safeUrl(gA.blueprintUrl) || safeUrl(gA.imageUrl));
    const srcB = (customB && customB.startsWith('data:image/')) ? customB : (safeUrl(gB.blueprintUrl) || safeUrl(gB.imageUrl));
    const useTint = state.tintBlueprint !== false;

    function buildLayer(g, dim, useParam, src, isA, leftPx, topPx, widthPx, heightPx, opacity, pxPerMm, anchorMm) {
      const borderCol = isA ? '#3B82F6' : '#F43F5E';
      const bgCol = isA ? 'rgba(59, 130, 246, 0.14)' : 'rgba(244, 63, 94, 0.14)';
      const imgClass = useTint ? (isA ? 'tp-bp-img-a' : 'tp-bp-img-b') : 'tp-bp-img-raw';
      const labelTag = isA ? 'A' : 'B';

      if (useParam && BP2D) {
        const svgMarkup = BP2D.renderCompareLayerSvg(g, labelTag, useTint);
        return `
          <div class="tp-bp-layer tp-bp-layer-svg" data-slot="${labelTag}" data-bp-renderer="parametric-svg" data-px-per-mm="${pxPerMm.toFixed(6)}" data-anchor-x-mm="${anchorMm.toFixed(2)}" data-nut-x-mm="${dim.nutXMm.toFixed(2)}" data-bridge-x-mm="${dim.bridgeXMm.toFixed(2)}" data-length-mm="${dim.lengthMm.toFixed(2)}" data-width-mm="${dim.widthMm.toFixed(2)}" style="left:${leftPx.toFixed(2)}px;top:${topPx.toFixed(2)}px;width:${widthPx.toFixed(2)}px;height:${heightPx.toFixed(2)}px;opacity:${opacity};">
            ${svgMarkup}
          </div>`;
      }

      const boxW = Math.round(widthPx);
      const boxH = Math.round(heightPx);
      const innerW = Math.max(1, boxW - 2);
      const innerH = Math.max(1, boxH - 2);

      const fallbackBox = `
        <div class="tp-bp-dim-fallback" style="border:1.5px dashed ${borderCol};background:${bgCol};color:#E2E8F0;display:${src ? 'none' : 'flex'};">
          <div style="color:${borderCol};font-size:12.5px;margin-block-end:2px;">[${labelTag}] ${escapeHtml(g.brand)} ${escapeHtml(g.model)}</div>
          <div class="tp-tabular">실측 프레임: ${dim.lengthMm}mm × ${dim.widthMm}mm (스케일 ${dim.scaleMm}mm)</div>
          <div style="font-size:11px;color:#CBD5E1;margin-block-start:3px;">공식 이미지/도면 미로드 — 임의 그림을 생성하지 않습니다</div>
        </div>`;

      const imgEl = src
        ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(g.brand)} ${escapeHtml(g.model)} 실제 도면/사진" referrerpolicy="no-referrer" class="tp-bp-img ${imgClass} tp-bp-img-pending" data-orient="pending" data-rotated="false" />`
        : '';

      return `
        <div class="tp-bp-layer" data-slot="${labelTag}" data-bp-renderer="image-fallback" data-px-per-mm="${pxPerMm.toFixed(6)}" data-inner-w="${innerW}" data-inner-h="${innerH}" data-orient="${src ? 'pending' : 'none'}" data-rotated="false" style="left:${Math.round(leftPx)}px;top:${Math.round(topPx)}px;width:${boxW}px;height:${boxH}px;--tp-bp-inner-w:${innerW}px;--tp-bp-inner-h:${innerH}px;opacity:${opacity};border:1px dashed ${borderCol}66;border-radius:10px;">
          ${imgEl}
          ${fallbackBox}
        </div>`;
    }

    let layersHtml = '';
    let refLineHtml = '';
    let sharedPxPerMm = 0;

    if (state.compareMode === 'overlay') {
      const padX = 40;
      const padY = state.showCallouts ? 74 : 28;
      const availW = Math.max(200, w - padX * 2);
      const availH = Math.max(160, h - padY * 2);

      const anchorA = BP2D ? BP2D.getAnchorXMm(gA, state.compareAlign) : (state.compareAlign === 'bridge' ? dimA.bridgeXMm : (state.compareAlign === 'nut' ? dimA.nutXMm : dimA.lengthMm / 2));
      const anchorB = BP2D ? BP2D.getAnchorXMm(gB, state.compareAlign) : (state.compareAlign === 'bridge' ? dimB.bridgeXMm : (state.compareAlign === 'nut' ? dimB.nutXMm : dimB.lengthMm / 2));

      const maxLeftMm = Math.max(anchorA, anchorB);
      const maxRightMm = Math.max(dimA.lengthMm - anchorA, dimB.lengthMm - anchorB);
      const spanLenMm = Math.max(maxLeftMm + maxRightMm, 900);
      const maxWidMm = Math.max(dimA.widthMm, dimB.widthMm, 360);
      const pxPerMm = Math.min(availW / spanLenMm, availH / maxWidMm);
      sharedPxPerMm = pxPerMm;

      const unionW = (maxLeftMm + maxRightMm) * pxPerMm;
      const unionLeft = (w - unionW) / 2;
      const refX = unionLeft + maxLeftMm * pxPerMm;

      const wA = dimA.lengthMm * pxPerMm;
      const hA = dimA.widthMm * pxPerMm;
      const wB = dimB.lengthMm * pxPerMm;
      const hB = dimB.widthMm * pxPerMm;

      const leftA = refX - anchorA * pxPerMm;
      const leftB = refX - anchorB * pxPerMm;
      const topA = (h - hA) / 2;
      const topB = (h - hB) / 2;

      refLineHtml = `<div class="tp-bp-ref-line" data-align="${escapeHtml(state.compareAlign)}" data-ref-x="${refX.toFixed(2)}" style="position:absolute;top:14px;bottom:14px;left:${refX.toFixed(2)}px;border-left:1.5px dashed rgba(255,255,255,0.40);z-index:2;pointer-events:none;"></div>`;
      layersHtml =
        buildLayer(gA, dimA, useParamA, srcA, true, leftA, topA, wA, hA, 0.96, pxPerMm, anchorA) +
        buildLayer(gB, dimB, useParamB, srcB, false, leftB, topB, wB, hB, state.compareOpacityB, pxPerMm, anchorB);
    } else {
      const padX = 24;
      const padY = state.showCallouts ? 68 : 24;
      const halfW = (w - padX * 3) / 2;
      const availH = Math.max(140, h - padY * 2);
      const maxLen = Math.max(dimA.lengthMm, dimB.lengthMm, 950);
      const maxWid = Math.max(dimA.widthMm, dimB.widthMm, 360);
      const pxPerMm = Math.min(halfW / maxLen, availH / maxWid);
      sharedPxPerMm = pxPerMm;

      const wA = dimA.lengthMm * pxPerMm;
      const hA = dimA.widthMm * pxPerMm;
      const wB = dimB.lengthMm * pxPerMm;
      const hB = dimB.widthMm * pxPerMm;

      const leftA = padX + (halfW - wA) / 2;
      const leftB = padX * 2 + halfW + (halfW - wB) / 2;
      const topA = (h - hA) / 2;
      const topB = (h - hB) / 2;
      refLineHtml = '<div style="position:absolute;top:14px;bottom:14px;left:50%;border-left:1px solid rgba(148,163,184,0.28);z-index:2;pointer-events:none;"></div>';
      layersHtml =
        buildLayer(gA, dimA, useParamA, srcA, true, leftA, topA, wA, hA, 0.98, pxPerMm, dimA.lengthMm / 2) +
        buildLayer(gB, dimB, useParamB, srcB, false, leftB, topB, wB, hB, state.compareOpacityB, pxPerMm, dimB.lengthMm / 2);
    }

    wrap.dataset.pxPerMm = sharedPxPerMm.toFixed(6);
    wrap.dataset.compareMode = state.compareMode;
    wrap.dataset.compareAlign = state.compareAlign;

    const accA = useParamA && BP2D ? ` · ${BP2D.getAccuracyInfo(gA.blueprintSpec).label}` : '';
    const accB = useParamB && BP2D ? ` · ${BP2D.getAccuracyInfo(gB.blueprintSpec).label}` : '';

    const calloutTop = state.showCallouts ? `
      <div class="tp-bp-callout-bar" style="inset-block-start:10px;color:#BFDBFE;">
        <span>[A] ${escapeHtml(gA.brand)} ${escapeHtml(gA.model)}${escapeHtml(accA)}</span>
        <span>전장 ${Math.round(dimA.lengthMm)}mm · 폭 ${Math.round(dimA.widthMm)}mm · 스케일 ${escapeHtml(gA.scaleLength)} · ${escapeHtml(gA.frets)} · ${escapeHtml(gA.pickupConfig)} · 푸쉬풀(${String(gA.pushPull).includes('있음') ? 'O' : 'X'}) · 킬스위치(${gA.killswitch === '있음' ? 'O' : 'X'})</span>
      </div>` : '';

    const calloutBottom = state.showCallouts ? `
      <div class="tp-bp-callout-bar" style="inset-block-end:10px;color:#FECDD3;">
        <span>[B] ${escapeHtml(gB.brand)} ${escapeHtml(gB.model)}${escapeHtml(accB)}</span>
        <span>전장 ${Math.round(dimB.lengthMm)}mm · 폭 ${Math.round(dimB.widthMm)}mm · 스케일 ${escapeHtml(gB.scaleLength)} · ${escapeHtml(gB.frets)} · ${escapeHtml(gB.pickupConfig)} · 푸쉬풀(${String(gB.pushPull).includes('있음') ? 'O' : 'X'}) · 킬스위치(${gB.killswitch === '있음' ? 'O' : 'X'})</span>
      </div>` : '';

    wrap.innerHTML = refLineHtml + layersHtml + calloutTop + calloutBottom;

    wrap.querySelectorAll('img.tp-bp-img').forEach((img) => {
      const layer = img.closest('.tp-bp-layer');
      if (!layer) return;
      const handleLoad = () => {
        if (!img.isConnected || img.closest('#blueprintCanvasWrap') !== wrap) return;
        applyBlueprintImageOrientation(img, layer);
      };
      const handleError = () => {
        if (!img.isConnected || img.closest('#blueprintCanvasWrap') !== wrap) return;
        img.classList.remove('tp-bp-img-rotated', 'tp-bp-img-pending');
        img.dataset.orient = 'error';
        img.dataset.rotated = 'false';
        layer.dataset.orient = 'error';
        layer.dataset.rotated = 'false';
        img.style.display = 'none';
        const fb = layer.querySelector('.tp-bp-dim-fallback');
        if (fb) fb.style.display = 'flex';
      };
      img.addEventListener('load', handleLoad);
      img.addEventListener('error', handleError);
      if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
        handleLoad();
      }
    });
  }

  function syncCompareBlueprintTabs(gA, gB) {
    const tabWrap = document.getElementById('compareViewTabWrap');
    const tab2d = document.getElementById('compareTab2d');
    const tab3d = document.getElementById('compareTab3d');
    const panel2d = document.getElementById('comparePanel2d');
    const panel3d = document.getElementById('comparePanel3d');
    const mount3d = document.getElementById('blueprint3dCompareWrap');
    if (!tabWrap || !panel2d || !panel3d) return;

    const specs = [gA, gB].filter((g) => g && hasBlueprintSpec(g));
    const hasAnySpec = specs.length > 0;
    tabWrap.classList.toggle('tp-hidden', !hasAnySpec);

    if (!hasAnySpec) {
      state.compareBlueprintTab = '2d';
    }
    const is3d = hasAnySpec && state.compareBlueprintTab === '3d';
    if (tab2d) {
      tab2d.setAttribute('aria-selected', is3d ? 'false' : 'true');
      tab2d.tabIndex = is3d ? -1 : 0;
    }
    if (tab3d) {
      tab3d.setAttribute('aria-selected', is3d ? 'true' : 'false');
      tab3d.tabIndex = is3d ? 0 : -1;
    }
    panel2d.classList.toggle('tp-hidden', is3d);
    panel2d.hidden = is3d;
    panel3d.classList.toggle('tp-hidden', !is3d);
    panel3d.hidden = !is3d;

    if (is3d && mount3d && BP3D) {
      BP3D.mount(mount3d, { guitars: specs, mode: specs.length >= 2 ? 'compare' : 'single' });
    } else if (mount3d && BP3D) {
      BP3D.disposeContainer(mount3d);
    }
  }

  function setCompareBlueprintTab(tab) {
    state.compareBlueprintTab = tab === '3d' ? '3d' : '2d';
    const gA = state.guitars.find((g) => g.id === state.compareIds[0]);
    const gB = state.guitars.find((g) => g.id === state.compareIds[1]);
    syncCompareBlueprintTabs(gA, gB);
    if (state.compareBlueprintTab === '2d') {
      requestAnimationFrame(renderBlueprintCanvas);
    }
  }

  function renderCompareView() {
    populateCompareSelects();
    const gA = state.guitars.find((g) => g.id === state.compareIds[0]);
    const gB = state.guitars.find((g) => g.id === state.compareIds[1]);
    if (!gA || !gB) return;

    const btnOverlay = document.getElementById('modeOverlayBtn');
    const btnSide = document.getElementById('modeSideBtn');
    btnOverlay.className = `tp-btn ${state.compareMode === 'overlay' ? 'tp-btn-primary' : 'tp-btn-gray'}`;
    btnSide.className = `tp-btn ${state.compareMode === 'side' ? 'tp-btn-primary' : 'tp-btn-gray'}`;
    btnOverlay.setAttribute('aria-pressed', state.compareMode === 'overlay' ? 'true' : 'false');
    btnSide.setAttribute('aria-pressed', state.compareMode === 'side' ? 'true' : 'false');

    const dimA = BP2D ? BP2D.getCanvasDimsMm(gA) : { lengthMm: gA.lengthMm, widthMm: gA.widthMm, scaleMm: gA.scaleMm };
    const dimB = BP2D ? BP2D.getCanvasDimsMm(gB) : { lengthMm: gB.lengthMm, widthMm: gB.widthMm, scaleMm: gB.scaleMm };
    const lenDiff = Math.round(dimA.lengthMm - dimB.lengthMm);
    const widDiff = Math.round(dimA.widthMm - dimB.widthMm);
    const scaleDiff = Math.round(dimA.scaleMm - dimB.scaleMm);
    document.getElementById('compareQuickDelta').innerHTML = `
      <div class="tp-well">
        <div style="font-size:13px;font-weight:600;color:var(--color-on-surface);margin-block-end:6px;">실측 크기 차이 (A vs B)</div>
        <div class="tp-tabular" style="font-size:13.5px;color:var(--color-on-surface-variant);">
          전장: <b>${lenDiff === 0 ? '동일' : (lenDiff > 0 ? `A가 ${lenDiff}mm 김` : `B가 ${Math.abs(lenDiff)}mm 김`)}</b> ·
          바디폭: <b>${widDiff === 0 ? '동일' : (widDiff > 0 ? `A가 ${widDiff}mm 넓음` : `B가 ${Math.abs(widDiff)}mm 넓음`)}</b> ·
          스케일: <b>${scaleDiff === 0 ? '동일' : (scaleDiff > 0 ? `A가 ${scaleDiff}mm 김` : `B가 ${Math.abs(scaleDiff)}mm 김`)}</b>
        </div>
      </div>
      <div class="tp-well">
        <div style="font-size:13px;font-weight:600;color:var(--color-on-surface);margin-block-end:6px;">핵심 기능 비교</div>
        <div class="flex flex-wrap gap-1.5">
          <span class="tp-pill tp-pill-blue">A: ${escapeHtml(gA.frets)} · ${escapeHtml(gA.pickupConfig)} · 푸쉬풀(${String(gA.pushPull).includes('있음') ? 'O' : 'X'}) · 킬스위치(${gA.killswitch === '있음' ? 'O' : 'X'})</span>
          <span class="tp-pill tp-pill-red">B: ${escapeHtml(gB.frets)} · ${escapeHtml(gB.pickupConfig)} · 푸쉬풀(${String(gB.pushPull).includes('있음') ? 'O' : 'X'}) · 킬스위치(${gB.killswitch === '있음' ? 'O' : 'X'})</span>
        </div>
      </div>
    `;

    document.getElementById('thGuitarA').textContent = `${gA.brand} ${gA.model}`;
    document.getElementById('thGuitarB').textContent = `${gB.brand} ${gB.model}`;

    const urlA = safeUrl(gA.officialUrl);
    const urlB = safeUrl(gB.officialUrl);
    const rows = [
      ['브랜드 구분', escapeHtml(gA.brandTier || '해외 대기업'), escapeHtml(gB.brandTier || '해외 대기업')],
      ['판매 / 매물 상태', escapeHtml(gA.saleStatus + (gA.partsReplaced ? ' (부품교체)' : '')), escapeHtml(gB.saleStatus + (gB.partsReplaced ? ' (부품교체)' : ''))],
      ['가격 범위', escapeHtml(formatPrice(gA)), escapeHtml(formatPrice(gB))],
      ['바디 쉐입', escapeHtml(gA.bodyShape), escapeHtml(gB.bodyShape)],
      ['바디 목재', escapeHtml(gA.bodyWood), escapeHtml(gB.bodyWood)],
      ['넥 목재', escapeHtml(gA.neckWood), escapeHtml(gB.neckWood)],
      ['프렛 수', escapeHtml(gA.frets), escapeHtml(gB.frets)],
      ['크기 (전장×폭)', escapeHtml(`${gA.sizeCategory} (${gA.lengthMm}×${gA.widthMm}mm)`), escapeHtml(`${gB.sizeCategory} (${gB.lengthMm}×${gB.widthMm}mm)`)],
      ['프렛 스케일', escapeHtml(`${gA.scaleLength} (${gA.scaleMm}mm)`), escapeHtml(`${gB.scaleLength} (${gB.scaleMm}mm)`)],
      ['헤드 디자인', escapeHtml(gA.headstockDesign), escapeHtml(gB.headstockDesign)],
      ['헤드 매칭', escapeHtml(gA.headstockMatching), escapeHtml(gB.headstockMatching)],
      ['픽업 구성', escapeHtml(gA.pickupConfig), escapeHtml(gB.pickupConfig)],
      ['픽업 셀렉터', escapeHtml(gA.pickupSelector), escapeHtml(gB.pickupSelector)],
      ['볼륨 노브', escapeHtml(gA.volumeKnobs), escapeHtml(gB.volumeKnobs)],
      ['톤 노브', escapeHtml(gA.toneKnobs), escapeHtml(gB.toneKnobs)],
      ['브릿지 타입', escapeHtml(gA.bridgeType), escapeHtml(gB.bridgeType)],
      ['포지션마크 디자인', escapeHtml(gA.positionMark), escapeHtml(gB.positionMark)],
      ['푸쉬풀 노브', escapeHtml(gA.pushPull), escapeHtml(gB.pushPull)],
      ['액티브/패시브', escapeHtml(gA.activePassive), escapeHtml(gB.activePassive)],
      ['킬스위치 유무', escapeHtml(gA.killswitch), escapeHtml(gB.killswitch)],
      ['픽가드 스타일', escapeHtml(gA.pickguardStyle), escapeHtml(gB.pickguardStyle)],
      ['너트 재질', escapeHtml(gA.nutType), escapeHtml(gB.nutType)],
      ['전체 톤 느낌', escapeHtml(gA.toneFeel), escapeHtml(gB.toneFeel)],
      ['공식 홈페이지',
        urlA ? `<a href="${escapeHtml(urlA)}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-soft" style="padding:8px 12px;font-size:12.5px;">공식 페이지</a>` : escapeHtml(MISSING),
        urlB ? `<a href="${escapeHtml(urlB)}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-danger" style="padding:8px 12px;font-size:12.5px;">공식 페이지</a>` : escapeHtml(MISSING)
      ]
    ];

    const filtered = state.onlyDiff ? rows.filter((r) => r[1] !== r[2]) : rows;
    document.getElementById('compareTableBody').innerHTML = filtered.map(([label, vA, vB]) => {
      const isDiff = vA !== vB;
      return `
        <tr class="${isDiff ? 'tp-diff-row' : ''}">
          <th scope="row">${escapeHtml(label)} ${isDiff ? '<span aria-hidden="true" style="display:inline-block;inline-size:6px;block-size:6px;border-radius:50%;background:var(--color-primary);vertical-align:middle;"></span>' : ''}</th>
          <td style="font-weight:${isDiff ? '700' : '500'};">${vA}</td>
          <td style="font-weight:${isDiff ? '700' : '500'};">${vB}</td>
        </tr>
      `;
    }).join('');

    syncCompareBlueprintTabs(gA, gB);
    if (state.compareBlueprintTab !== '3d') {
      requestAnimationFrame(renderBlueprintCanvas);
    }
  }

  /* =====================================================================
     10. MYPAGE & ADMIN VIEWS
     ===================================================================== */
  /* 서버가 GET /api/requests 를 관리자 전용(403)으로 막은 경우 빈 화면 대신 이유를 안내한다.
     관리자 토큰은 이 화면에서 입력받거나 저장하지 않는다(프론트에 토큰 보관 금지). */
  function renderRequestsAccessNotice(kind) {
    const title = kind === 'admin' ? '관리자 인증이 필요합니다' : '내 요청 내역은 이 화면에서 조회할 수 없습니다';
    const body = kind === 'admin'
      ? '요청 목록과 승인·반려는 서버에서 관리자 전용 인증이 필요하며, 이 화면은 관리자 토큰을 입력받거나 저장하지 않습니다. 서버 관리자 채널에서 요청을 처리해 주세요.'
      : '요청 목록 조회는 서버에서 관리자 인증이 필요한 기능이라 일반 계정으로는 불러올 수 없습니다. 이번 접속에서 제출한 요청만 표시됩니다.';
    return `<div class="tp-static-notice" role="status"><div>${escapeHtml(title)}</div><div style="font-weight:500;margin-block-start:4px;">${escapeHtml(body)}</div></div>`;
  }

  function renderMyPage() {
    const user = state.currentUser;
    document.getElementById('myAvatar').textContent = user ? user.name.charAt(0).toUpperCase() : 'G';
    document.getElementById('myUserName').textContent = user ? user.name : '게스트 (로그인해 주세요)';
    document.getElementById('myRoleBadge').textContent = user ? (user.role === 'admin' ? '임시 어드민' : '일반 유저') : '게스트';
    document.getElementById('myRoleBadge').className = `tp-pill ${user && user.role === 'admin' ? 'tp-pill-red' : 'tp-pill-blue'}`;
    document.getElementById('myUserEmail').textContent = user ? user.email : '로그인하면 즐겨찾기·취향 추천·요청 내역이 계정에 저장됩니다.';
    document.getElementById('myAuthBtn').textContent = user ? '로그아웃' : '로그인';

    const pref = getUserPref();
    document.getElementById('myPrefSummary').innerHTML = pref
      ? `<b>저장된 내 취향 프로필:</b> ${pref.purpose === 'beginner' ? '취미 입문' : '추가 구매'} · 바디 <b>${escapeHtml(pref.bodyShape || '상관없음')}</b> · 컬러 <b>${escapeHtml(pref.color || '상관없음')}</b> · 톤 <b>${escapeHtml(pref.tone || '상관없음')}</b> · 픽업 <b>${escapeHtml(pref.pickup || '상관없음')}</b> (추천 알고리즘: <b>${state.algoEnabled ? 'ON' : 'OFF'}</b>)`
      : '아직 취향 추천 프로필이 설정되지 않았습니다. 오른쪽 <b>[취향 추천 재설정]</b>을 눌러 맞춤 추천을 시작해 보세요.';

    const favIds = getFavList();
    const myReqs = state.requests.filter((r) => r.requesterEmail === getCurrentUserKey() || (!user && r.requesterEmail === 'guest'));

    document.getElementById('myFavCount').textContent = String(favIds.length);
    document.getElementById('myReqCount').textContent = String(myReqs.length);

    document.querySelectorAll('.my-tab-btn').forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.mytab === state.myPageTab ? 'true' : 'false');
    });

    const container = document.getElementById('myPageContent');
    if (state.myPageTab === 'favorites') {
      const ids = favIds;
      const items = state.guitars.filter((g) => ids.includes(g.id));
      if (items.length === 0) {
        container.innerHTML = `
          <div class="tp-card" style="padding:40px 20px;text-align:center;">
            <div style="font-size:16px;font-weight:700;margin-block-end:6px;">아직 저장한 기타가 없어요</div>
            <p style="font-size:13.5px;color:var(--color-on-surface-muted);margin:0;">기타 탐색 화면에서 저장 버튼을 눌러 담아보세요.</p>
          </div>`;
      } else {
        container.innerHTML = `<div class="tp-grid-guitars">${items.map(renderGuitarCard).join('')}</div>`;
      }
    } else {
      const accessNotice = state.requestsAccess === 'forbidden' ? renderRequestsAccessNotice('mypage') : '';
      if (myReqs.length === 0) {
        container.innerHTML = accessNotice + `
          <div class="tp-card" style="padding:40px 20px;text-align:center;">
            <div style="font-size:16px;font-weight:700;margin-block-end:10px;">제출한 기타 추가 요청이 없어요</div>
            <button type="button" class="tp-btn tp-btn-primary open-request-inline">원하는 기타 추가 요청하기</button>
          </div>`;
      } else {
        container.innerHTML = accessNotice + '<div class="flex flex-col gap-3">' + myReqs.map((r) => `
          <div class="tp-card" style="padding:16px 18px;">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <div style="font-size:15.5px;font-weight:700;">[${escapeHtml(r.brand)}] ${escapeHtml(r.model)}</div>
              <span class="tp-pill ${r.status === 'approved' ? 'tp-pill-green' : (r.status === 'rejected' ? 'tp-pill-red' : 'tp-pill-amber')}">
                ${r.status === 'approved' ? '승인 완료 (카탈로그 등록됨)' : (r.status === 'rejected' ? '반려됨' : '어드민 검토 대기')}
              </span>
            </div>
            <div style="font-size:13.5px;color:var(--color-on-surface-variant);">
              ${escapeHtml(r.bodyShape)} · ${escapeHtml(r.pickupConfig)} · ${escapeHtml(r.frets)} · ${escapeHtml(r.scaleLength)} · ${escapeHtml(r.toneFeel)}
            </div>
            ${r.notes ? `<div style="font-size:13px;color:var(--color-on-surface-muted);margin-block-start:4px;">메모: ${escapeHtml(r.notes)}</div>` : ''}
          </div>
        `).join('') + '</div>';
      }
    }
  }

  function renderAdminView() {
    if (state.requestsAccess === 'forbidden') {
      document.getElementById('adminStatsBadges').innerHTML = `
        <span class="tp-pill tp-tabular">전체 기타 ${state.guitars.length}대</span>
      `;
      document.getElementById('adminRequestList').innerHTML = renderRequestsAccessNotice('admin');
      return;
    }
    const pending = state.requests.filter((r) => r.status === 'pending').length;
    const approved = state.requests.filter((r) => r.status === 'approved').length;
    document.getElementById('adminStatsBadges').innerHTML = `
      <span class="tp-pill tp-pill-amber tp-tabular">대기 ${pending}건</span>
      <span class="tp-pill tp-pill-green tp-tabular">승인 ${approved}건</span>
      <span class="tp-pill tp-tabular">전체 기타 ${state.guitars.length}대</span>
    `;

    const listEl = document.getElementById('adminRequestList');
    if (state.requests.length === 0) {
      listEl.innerHTML = '<div class="tp-card" style="padding:36px;text-align:center;color:var(--color-on-surface-muted);">요청 내역이 없습니다.</div>';
      return;
    }

    listEl.innerHTML = state.requests.map((r) => {
      const reqUrl = safeUrl(r.officialUrl);
      return `
        <div class="tp-card" style="padding:18px 20px;">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div class="flex items-center gap-2 flex-wrap mb-1">
                <span class="tp-pill ${r.status === 'approved' ? 'tp-pill-green' : (r.status === 'rejected' ? 'tp-pill-red' : 'tp-pill-amber')}">
                  ${r.status === 'approved' ? '승인됨' : (r.status === 'rejected' ? '반려됨' : '검토 대기')}
                </span>
                <span class="tp-tabular" style="font-size:12.5px;color:var(--color-on-surface-muted);">요청자: ${escapeHtml(r.requesterEmail)} · ${escapeHtml(r.createdAt)}</span>
              </div>
              <div style="font-size:16.5px;font-weight:700;">[${escapeHtml(r.brand)}] ${escapeHtml(r.model)}</div>
              <div style="font-size:13.5px;color:var(--color-on-surface-variant);margin-block-start:3px;">
                ${escapeHtml(r.bodyShape)} · ${escapeHtml(r.pickupConfig)} · ${escapeHtml(r.frets)} · ${escapeHtml(r.scaleLength)} · ${escapeHtml(r.toneFeel)}
              </div>
              ${r.notes ? `<div style="font-size:13px;color:var(--color-on-surface-muted);margin-block-start:4px;">메모: ${escapeHtml(r.notes)}</div>` : ''}
              ${reqUrl ? `<a href="${escapeHtml(reqUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:13px;color:var(--color-primary);font-weight:700;display:inline-block;margin-block-start:6px;">제출된 공식 링크 확인</a>` : ''}
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              ${r.status === 'pending' ? `
                <button type="button" class="admin-approve-btn tp-btn tp-btn-primary" data-reqid="${escapeHtml(r.id)}">승인 및 등록</button>
                <button type="button" class="admin-reject-btn tp-btn tp-btn-danger" data-reqid="${escapeHtml(r.id)}">반려</button>
              ` : '<span style="font-size:13px;font-weight:700;color:var(--color-on-surface-muted);">처리 완료</span>'}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  /* =====================================================================
     11. UI SYNC, STATIC MODE NOTICE, VIEW TRANSITIONS & NAVIGATION
     ===================================================================== */
  function syncStaticModeUI() {
    const isStatic = isStaticModeActive();
    ['staticModeBadge', 'exploreStaticNote', 'requestStaticNotice', 'ingestStaticNotice', 'adminStaticNotice'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('tp-hidden', !isStatic);
    });
    // 정적(읽기 전용) 모드에는 서버가 없어 로그인·가입이 localStorage 에만 남으므로 진입점을 숨긴다.
    const hideAuth = isStatic && !state.currentUser;
    ['authActionBtn', 'signupActionBtn', 'myAuthBtn'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('tp-hidden', hideAuth);
    });
  }

  function syncHeaderAndAlgoUI() {
    const user = state.currentUser;
    document.getElementById('authActionBtn').textContent = user ? `${user.name} · 로그아웃` : '로그인';
    document.getElementById('signupActionBtn').classList.toggle('tp-hidden', !!user);
    document.getElementById('userRolePill').textContent = user ? (user.role === 'admin' ? '어드민' : `${user.name}`) : '게스트 모드';

    const isAdmin = user && user.role === 'admin';
    document.getElementById('navAdminBtn').classList.toggle('tp-hidden', !isAdmin);
    document.getElementById('mobileAdminBtn').classList.toggle('tp-hidden', !isAdmin);

    const pendingCount = state.requests.filter((r) => r.status === 'pending').length;
    document.getElementById('navAdminBadge').textContent = String(pendingCount);
    document.getElementById('navCompareBadge').textContent = String(state.compareIds.length);

    const sw = document.getElementById('algoToggleSwitch');
    sw.setAttribute('aria-checked', state.algoEnabled ? 'true' : 'false');
    const pref = getUserPref();
    document.getElementById('algoStatusText').textContent = state.algoEnabled
      ? (pref ? `ON · ${[pref.bodyShape, pref.tone].filter(Boolean).join(' / ') || '내 취향'} 우선 노출` : 'ON · 취향을 설정해 주세요')
      : 'OFF · 기본 정렬 모드';

    syncStaticModeUI();
  }

  function switchView(viewName) {
    if (viewName === 'admin' && (!state.currentUser || state.currentUser.role !== 'admin')) {
      showToast('어드민 계정으로 로그인해야 접근할 수 있습니다.');
      return;
    }
    if ((viewName === 'login' || viewName === 'signup') && isStaticModeActive() && !state.currentUser) {
      viewName = 'explore';
    }
    if (viewName === 'explore') {
      syncExploreHash(state.explorePage, { replace: state.view === 'explore' && location.hash === buildExploreHash(state.explorePage) });
    } else if (location.hash || state.view !== viewName) {
      history.pushState({ view: viewName }, '', location.pathname + location.search);
      lastHandledNavKey = currentNavKey();
    }
    showView(viewName, { scrollTop: true, focusHeading: true });
  }

  const VIEW_HEADING_IDS = {
    quiz: 'quizHeading',
    login: 'loginHeading',
    signup: 'signupHeading',
    explore: 'exploreHeading',
    compare: 'compareHeading',
    used: 'usedHeading',
    mypage: 'myUserName',
    detail: 'detailTitle',
    admin: 'adminHeading'
  };

  let lastInputModality = 'pointer';

  function bindInputModalityTracker() {
    document.addEventListener('pointerdown', () => {
      lastInputModality = 'pointer';
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      lastInputModality = 'keyboard';
    }, true);
    const skipLink = document.querySelector('.tp-skip-link');
    const mainEl = document.getElementById('mainContent');
    if (skipLink && mainEl) {
      skipLink.addEventListener('click', () => {
        if (lastInputModality === 'keyboard') {
          mainEl.setAttribute('data-kbd-focus', 'true');
          mainEl.addEventListener('blur', () => mainEl.removeAttribute('data-kbd-focus'), { once: true });
        } else {
          mainEl.removeAttribute('data-kbd-focus');
        }
      });
    }
  }

  let bootPaintedView = null;

  /* 한 번 재생되는 진입 모션(.tp-view-enter). 끝나면 클래스를 제거해 transform 이 남지 않게 한다. */
  function playEnter(el) {
    if (!el || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    el.classList.remove('tp-view-enter');
    void el.offsetWidth;
    el.classList.add('tp-view-enter');
    const done = (e) => {
      if (e.target !== el || e.animationName !== 'tpViewIn') return; // 자식 요소의 animationend 는 무시
      el.classList.remove('tp-view-enter');
      el.removeEventListener('animationend', done);
    };
    el.addEventListener('animationend', done);
  }

  function showView(viewName, opts) {
    opts = opts || {};
    const prevView = state.view;
    const isKeyboardNav = lastInputModality === 'keyboard';
    if (viewName !== 'detail' && viewName !== 'login' && viewName !== 'signup') state.lastListView = viewName;
    if (prevView !== viewName && BP3D) {
      BP3D.disposeAll();
    }
    state.view = viewName;

    const transitionApi = typeof document.startViewTransition === 'function' &&
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: no-preference)').matches;

    function applyDomUpdate() {
      ['quiz', 'login', 'signup', 'explore', 'compare', 'mypage', 'admin', 'detail', 'used'].forEach((v) => {
        document.getElementById(`view-${v}`).classList.toggle('tp-hidden', v !== viewName);
      });
      const navView = viewName === 'detail' ? (state.lastListView === 'used' ? 'used' : 'explore') : viewName;
      document.querySelectorAll('.tp-nav-btn[data-view]').forEach((btn) => {
        const isActive = btn.dataset.view === navView;
        btn.classList.toggle('active', isActive);
        if (isActive) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
      });
      // init() 이 데이터 로딩 전에 이미 그린 부트 뷰는 입력 중인 폼이 지워지지 않도록 다시 그리지 않는다.
      const alreadyPainted = opts.initial && bootPaintedView === viewName;
      if ((viewName === 'quiz' || viewName === 'login' || viewName === 'signup') && window.TPQuiz && !alreadyPainted) window.TPQuiz.onShow(viewName);
      if (viewName === 'explore') renderExplore();
      if (viewName === 'used') renderUsedView();
      if (viewName === 'compare') renderCompareView();
      if (viewName === 'mypage') renderMyPage();
      if (viewName === 'admin') renderAdminView();
      // View Transitions API 가 없을 때의 폴백: 새로 보이는 뷰만 페이드 + 8px 슬라이드(CSS 가 reduced-motion 을 처리)
      if (!opts.initial && prevView !== viewName && !transitionApi) playEnter(document.getElementById(`view-${viewName}`));
      if (opts.restoreScroll) {
        requestAnimationFrame(() => window.scrollTo({ top: listScrollY, behavior: 'instant' }));
      } else if (opts.scrollTop) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    }

    function routeAccessibilityFocus() {
      if (!opts.focusHeading && viewName !== 'detail') return;
      const heading = document.getElementById(VIEW_HEADING_IDS[viewName]);
      if (heading && typeof heading.focus === 'function') {
        if (isKeyboardNav) {
          heading.setAttribute('data-kbd-focus', 'true');
          heading.addEventListener('blur', () => heading.removeAttribute('data-kbd-focus'), { once: true });
        } else {
          heading.removeAttribute('data-kbd-focus');
        }
        heading.focus({ preventScroll: true });
      }
    }

    const canTransition =
      !opts.initial &&
      prevView !== viewName &&
      typeof document.startViewTransition === 'function' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: no-preference)').matches;

    if (canTransition) {
      const transition = document.startViewTransition(applyDomUpdate);
      if (transition && transition.finished) {
        transition.finished.catch(() => {}).finally(routeAccessibilityFocus);
      }
    } else {
      applyDomUpdate();
      routeAccessibilityFocus();
    }
  }

  /* mock 인증: 가입/로그인 화면(quiz.js)에서 검증을 마친 뒤 호출. 서버 없음 → localStorage 세션. */
  function loginAs(email, role, displayName) {
    const name = displayName || (role === 'admin' ? 'TonePick 어드민' : email.split('@')[0]);
    // 로그인 전 게스트로 푼 퀴즈 결과는 계정에 이어 붙인다(계정에 이미 있으면 유지).
    if (!state.userPrefs[email] && state.userPrefs.guest) state.userPrefs[email] = state.userPrefs.guest;
    state.currentUser = { email, name, role };
    saveState();
    syncHeaderAndAlgoUI();
    renderExplore();
    if (state.view === 'mypage') renderMyPage();
    showToast(`${name}님으로 로그인되었습니다.`);
    const nextView = state.userPrefs[email] ? 'explore' : 'quiz';
    if (nextView === 'explore') {
      syncExploreHash(state.explorePage, { replace: false });
    } else if (location.hash) {
      history.pushState({ view: 'quiz' }, '', location.pathname + location.search);
      lastHandledNavKey = currentNavKey();
    }
    showView(nextView, { scrollTop: true, focusHeading: true });
  }

  function logout() {
    state.currentUser = null;
    if (state.view === 'admin') switchView('explore');
    saveState();
    syncHeaderAndAlgoUI();
    renderExplore();
    if (state.view === 'mypage') renderMyPage();
    showToast('로그아웃되었습니다.');
  }

  function toggleFavorite(id) {
    const key = getCurrentUserKey();
    if (!state.userFavorites[key]) state.userFavorites[key] = [];
    const g = state.guitars.find((x) => x.id === id);
    if (!g) return;
    const idx = state.userFavorites[key].indexOf(id);
    if (idx >= 0) {
      state.userFavorites[key].splice(idx, 1);
      showToast('즐겨찾기에서 제거되었습니다.');
    } else {
      state.userFavorites[key].push(id);
      showToast(`"${g.model}" 즐겨찾기에 저장되었습니다.`);
    }
    saveState();
    renderExplore();
    if (state.view === 'mypage') renderMyPage();
    if (state.activeDetailId === id) renderDetailModalContent();
  }

  function toggleCompareItem(id) {
    const target = state.guitars.find((x) => x.id === id);
    if (target && !isComparable(target)) {
      showToast('치수 데이터가 없어 도면 비교에 담을 수 없습니다.');
      return;
    }
    if (state.compareIds.includes(id)) {
      showToast('이미 도면 비교에 담겨 있습니다. 도면 비교 탭에서 확인하세요.');
      return;
    }
    state.compareIds = [state.compareIds[1], id];
    saveState();
    syncHeaderAndAlgoUI();
    renderExplore();
    if (state.view === 'compare') renderCompareView();
    const g = state.guitars.find((x) => x.id === id);
    showToast(`"${g ? g.model : ''}" 모델이 도면 비교 B 슬롯에 담겼습니다.`);
  }

  /* =====================================================================
     12. EVENT LISTENERS (Including Keyboard Arrow Navigation on Tablists)
     ===================================================================== */
  function bindTablistKeyboard() {
    document.addEventListener('keydown', (e) => {
      const tab = e.target && e.target.closest ? e.target.closest('[role="tab"]') : null;
      if (!tab) return;
      const list = tab.closest('[role="tablist"]');
      if (!list) return;
      const tabs = Array.from(list.querySelectorAll('[role="tab"]:not(.tp-hidden)'));
      const idx = tabs.indexOf(tab);
      if (idx === -1) return;

      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;

      if (nextIdx !== -1) {
        e.preventDefault();
        tabs[nextIdx].focus();
        tabs[nextIdx].click();
      }
    });
  }

  function bindEvents() {
    bindInputModalityTracker();
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.tp-type-btn');
      if (btn) setGuitarType(btn.dataset.type);
    });
    bindTablistKeyboard();

    // Navigation
    document.querySelectorAll('.tp-nav-btn[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    document.getElementById('logoHomeBtn').addEventListener('click', () => switchView('explore'));
    document.getElementById('goCompareBtn').addEventListener('click', () => switchView('compare'));

    // Manufacturer Coverage Explorer Controls
    document.querySelectorAll('.mfr-origin-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mfrOrigin = btn.dataset.origin || 'all';
        renderManufacturerCoverage();
      });
    });
    document.getElementById('toggleMfrDirectoryBtn').addEventListener('click', () => {
      state.mfrDirectoryOpen = !state.mfrDirectoryOpen;
      renderManufacturerCoverage();
    });
    document.getElementById('mfrDirSearch').addEventListener('input', (e) => {
      state.mfrDirSearch = e.target.value;
      renderManufacturerCoverage();
    });
    document.getElementById('mfrOnlyWithModels').addEventListener('change', (e) => {
      state.mfrOnlyWithModels = e.target.checked;
      renderManufacturerCoverage();
    });

    // Auth buttons
    document.getElementById('authActionBtn').addEventListener('click', () => {
      if (state.currentUser) logout();
      else switchView('login');
    });
    document.getElementById('signupActionBtn').addEventListener('click', () => switchView('signup'));
    document.getElementById('myAuthBtn').addEventListener('click', () => {
      if (state.currentUser) logout();
      else switchView('login');
    });

    // Onboarding & Recommendation Algorithm Toggle
    document.getElementById('openOnboardingBtn').addEventListener('click', () => switchView('quiz'));
    document.getElementById('myPrefBtn').addEventListener('click', () => switchView('quiz'));

    document.getElementById('algoToggleSwitch').addEventListener('click', () => {
      if (!state.algoEnabled && !getUserPref()) {
        switchView('quiz');
        return;
      }
      state.algoEnabled = !state.algoEnabled;
      saveState();
      syncHeaderAndAlgoUI();
      renderExplore();
      showToast(state.algoEnabled ? '맞춤 추천 알고리즘 ON (취향 상위 노출)' : '맞춤 추천 알고리즘 OFF (기본 정렬)');
    });

    // Filters & Search
    document.getElementById('searchInput').addEventListener('input', (e) => {
      state.filters.search = e.target.value;
      renderExplore();
    });
    document.getElementById('sortSelect').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderExplore();
    });
    document.querySelectorAll('.filter-control').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        state.filters[e.target.dataset.filter] = e.target.value;
        if (e.target.dataset.filter === 'brand') renderManufacturerCoverage();
        renderExplore();
      });
    });
    document.getElementById('toggleAdvancedFiltersBtn').addEventListener('click', () => {
      state.showAdvancedFilters = !state.showAdvancedFilters;
      document.getElementById('advancedFiltersBox').classList.toggle('tp-hidden', !state.showAdvancedFilters);
      const btn = document.getElementById('toggleAdvancedFiltersBtn');
      btn.setAttribute('aria-expanded', state.showAdvancedFilters ? 'true' : 'false');
      btn.textContent = state.showAdvancedFilters ? '상세 스펙 필터 접기' : '상세 스펙 필터 (15+)';
    });

    function resetAllFilters() {
      state.filters.search = '';
      document.getElementById('searchInput').value = '';
      FILTER_FIELDS.forEach((k) => { state.filters[k] = 'ALL'; });
      state.explorePage = 1;
      if (state.view === 'explore') syncExploreHash(1, { replace: true });
      populateFilterOptions();
      renderManufacturerCoverage();
      renderExplore();
      showToast('모든 필터가 초기화되었습니다.');
    }
    document.getElementById('resetFiltersBtn').addEventListener('click', resetAllFilters);
    document.getElementById('emptyResetBtn').addEventListener('click', resetAllFilters);

    document.getElementById('activeFilterChips').addEventListener('click', (e) => {
      const btn = e.target.closest('.clear-chip-btn');
      if (!btn) return;
      const k = btn.dataset.key;
      if (k === 'search') {
        state.filters.search = '';
        document.getElementById('searchInput').value = '';
      } else {
        state.filters[k] = 'ALL';
        const sel = document.querySelector(`.filter-control[data-filter="${k}"]`);
        if (sel) sel.value = 'ALL';
        if (k === 'brand') renderManufacturerCoverage();
      }
      renderExplore();
    });

    // Delegated clicks across Explore, Detail, MyPage, Admin & Manufacturer Strip
    document.addEventListener('click', (e) => {
      const mfrBtn = e.target.closest('.mfr-select-btn');
      if (mfrBtn) {
        selectBrandFilter(mfrBtn.dataset.brand);
        return;
      }

      const favBtn = e.target.closest('.icon-fav-btn');
      if (favBtn) { toggleFavorite(favBtn.dataset.id); return; }

      const cmpBtn = e.target.closest('.toggle-compare-btn');
      if (cmpBtn) { toggleCompareItem(cmpBtn.dataset.id); return; }

      const detailTrig = e.target.closest('.open-detail-trigger');
      if (detailTrig) { openDetailModal(detailTrig.dataset.id); return; }

      const reqInline = e.target.closest('.open-request-inline');
      if (reqInline) { openModal('requestModal'); return; }

      // Detail page internal controls
      const detailBpTab = e.target.closest('.detail-bp-tab-btn');
      if (detailBpTab) {
        setDetailBlueprintTab(detailBpTab.dataset.bptab);
        detailBpTab.focus();
        return;
      }
      const compareBpTab = e.target.closest('.compare-bp-tab-btn');
      if (compareBpTab) {
        setCompareBlueprintTab(compareBpTab.dataset.bptab);
        compareBpTab.focus();
        return;
      }
      const revBtn = e.target.closest('.review-src-btn');
      if (revBtn) {
        state.detailReviewSource = revBtn.dataset.src;
        renderDetailModalContent();
        const focusedTab = document.getElementById(`revTab-${state.detailReviewSource}`);
        if (focusedTab) focusedTab.focus();
        return;
      }
      if (e.target.closest('#runAiSummaryBtn')) {
        state.aiRevealedIds[state.activeDetailId] = !state.aiRevealedIds[state.activeDetailId];
        renderDetailModalContent();
        return;
      }
      if (e.target.closest('#detailFavBtn')) { toggleFavorite(state.activeDetailId); return; }
      if (e.target.closest('#detailCompareBtn')) { toggleCompareItem(state.activeDetailId); return; }

      // Admin Approve / Reject
      const appBtn = e.target.closest('.admin-approve-btn');
      if (appBtn) {
        if (isStaticModeActive()) {
          showToast('정적 테스트 배포 모드에서는 읽기 전용입니다');
          return;
        }
        const req = state.requests.find((r) => r.id === appBtn.dataset.reqid);
        if (!req) return;
        req.status = 'approved';
        const newGuitar = {
          id: 'custom-' + Date.now(),
          brand: req.brand,
          model: req.model,
          dataStatus: 'catalog',
          saleStatus: MISSING,
          bodyShape: req.bodyShape,
          pickupConfig: req.pickupConfig,
          frets: req.frets,
          scaleLength: req.scaleLength,
          toneFeel: req.toneFeel,
          officialUrl: req.officialUrl || '',
          sourceNote: '사용자 요청으로 등록 — 제출된 값이며 공식 확인 전'
        };
        state.guitars.unshift(normalizeGuitar(newGuitar));
        persist(API.addGuitar(newGuitar).then(() => API.setRequestStatus(req.id, 'approved')));
        populateFilterOptions();
        renderManufacturerCoverage();
        renderCatalogStats();
        saveState();
        syncHeaderAndAlgoUI();
        renderAdminView();
        showToast(`"${req.brand} ${req.model}" 승인 완료. 카탈로그에 등록되었습니다.`);
        return;
      }
      const rejBtn = e.target.closest('.admin-reject-btn');
      if (rejBtn) {
        if (isStaticModeActive()) {
          showToast('정적 테스트 배포 모드에서는 읽기 전용입니다');
          return;
        }
        const req = state.requests.find((r) => r.id === rejBtn.dataset.reqid);
        if (!req) return;
        req.status = 'rejected';
        persist(API.setRequestStatus(req.id, 'rejected'));
        saveState();
        syncHeaderAndAlgoUI();
        renderAdminView();
        showToast('요청이 반려 처리되었습니다.');
      }
    });

    document.getElementById('detailBackBtn').addEventListener('click', leaveDetail);
    // Accessible arrow-key navigation inside Blueprint 2D/3D tablists
    document.addEventListener('keydown', (e) => {
      const tab = e.target && e.target.closest ? e.target.closest('.detail-bp-tab-btn, .compare-bp-tab-btn') : null;
      if (!tab) return;
      const list = tab.closest('[role="tablist"]');
      if (!list) return;
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      if (tabs.length < 2) return;
      const idx = tabs.indexOf(tab);
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx !== -1) {
        e.preventDefault();
        tabs[nextIdx].focus();
      }
    });
    const explorePagEl = document.getElementById('explorePagination');
    if (explorePagEl) {
      explorePagEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.tp-page-btn');
        if (!btn || btn.disabled || btn.getAttribute('aria-current') === 'page') return;
        const pageNum = parseInt(btn.dataset.page, 10);
        if (Number.isFinite(pageNum) && pageNum >= 1) {
          goToExplorePage(pageNum);
        }
      });
    }
    document.getElementById('usedSearchInput').addEventListener('input', renderUsedView);
    window.addEventListener('hashchange', handleHistoryNavigation);
    window.addEventListener('popstate', handleHistoryNavigation);
    document.addEventListener('tp-lang-change', syncStickyHeaderHeight);

    // Blueprint Compare Controls
    document.getElementById('compareSelectA').addEventListener('change', (e) => {
      state.compareIds[0] = e.target.value;
      saveState();
      renderCompareView();
    });
    document.getElementById('compareSelectB').addEventListener('change', (e) => {
      state.compareIds[1] = e.target.value;
      saveState();
      renderCompareView();
    });
    document.getElementById('swapCompareBtn').addEventListener('click', () => {
      state.compareIds = [state.compareIds[1], state.compareIds[0]];
      saveState();
      renderCompareView();
    });
    document.getElementById('modeOverlayBtn').addEventListener('click', () => {
      state.compareMode = 'overlay';
      renderCompareView();
    });
    document.getElementById('modeSideBtn').addEventListener('click', () => {
      state.compareMode = 'side';
      renderCompareView();
    });
    document.getElementById('alignModeSelect').addEventListener('change', (e) => {
      state.compareAlign = e.target.value;
      renderBlueprintCanvas();
    });
    document.getElementById('opacitySlider').addEventListener('input', (e) => {
      state.compareOpacityB = Number(e.target.value) / 100;
      renderBlueprintCanvas();
    });
    document.getElementById('tintBlueprintCheck').addEventListener('change', (e) => {
      state.tintBlueprint = e.target.checked;
      renderBlueprintCanvas();
    });
    document.getElementById('uploadBlueprintA').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        state.customBlueprints[state.compareIds[0]] = String(r.result || '');
        renderBlueprintCanvas();
        showToast('기타 A의 실제 도면 이미지가 적용되었습니다.');
      };
      r.readAsDataURL(f);
    });
    document.getElementById('uploadBlueprintB').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        state.customBlueprints[state.compareIds[1]] = String(r.result || '');
        renderBlueprintCanvas();
        showToast('기타 B의 실제 도면 이미지가 적용되었습니다.');
      };
      r.readAsDataURL(f);
    });
    document.getElementById('showCalloutsCheck').addEventListener('change', (e) => {
      state.showCallouts = e.target.checked;
      renderBlueprintCanvas();
    });
    document.getElementById('onlyDiffCheck').addEventListener('change', (e) => {
      state.onlyDiff = e.target.checked;
      renderCompareView();
    });

    // MyPage tabs
    document.querySelectorAll('.my-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.myPageTab = btn.dataset.mytab;
        renderMyPage();
        if (typeof btn.scrollIntoView === 'function') {
          btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      });
    });

    // Guitar Request Modal
    function openReqModal() {
      syncStaticModeUI();
      openModal('requestModal');
    }
    document.getElementById('openRequestBtn').addEventListener('click', openReqModal);
    document.getElementById('emptyRequestBtn').addEventListener('click', openReqModal);
    document.getElementById('closeRequestModal').addEventListener('click', () => closeModal('requestModal'));
    document.getElementById('cancelRequestBtn').addEventListener('click', () => closeModal('requestModal'));
    document.getElementById('guitarRequestForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (isStaticModeActive()) {
        showToast('정적 테스트 배포 모드에서는 읽기 전용입니다');
        return;
      }
      const [frets, scaleRaw] = document.getElementById('reqFretsScale').value.split('|');
      const req = {
        id: 'req-' + Date.now(),
        requesterEmail: getCurrentUserKey(),
        brand: document.getElementById('reqBrand').value.trim(),
        model: document.getElementById('reqModel').value.trim(),
        bodyShape: document.getElementById('reqBodyShape').value,
        pickupConfig: document.getElementById('reqPickup').value,
        frets,
        scaleLength: scaleRaw + '"',
        toneFeel: document.getElementById('reqTone').value,
        officialUrl: document.getElementById('reqUrl').value.trim(),
        notes: document.getElementById('reqNotes').value.trim(),
        status: 'pending',
        createdAt: new Date().toISOString().slice(0, 10)
      };
      state.requests.unshift(req);
      persist(API.addRequest(req).then((res) => {
        if (res && typeof res.id === 'string') req.id = res.id; // 서버가 생성한 id 로 교체
        return res;
      }));
      saveState();
      e.target.reset();
      closeModal('requestModal');
      syncHeaderAndAlgoUI();
      if (state.view === 'mypage') renderMyPage();
      if (state.view === 'admin') renderAdminView();
      showToast('기타 추가 요청이 접수되었습니다. 어드민 승인 후 등록됩니다.');
    });

    // Close modals on backdrop click
    ['requestModal'].forEach((id) => {
      document.getElementById(id).addEventListener('click', (e) => {
        if (e.target.id === id) closeModal(id);
      });
    });

    // Responsive Canvas Resize Observer
    const wrap = document.getElementById('blueprintCanvasWrap');
    if (typeof ResizeObserver !== 'undefined' && wrap) {
      const ro = new ResizeObserver(() => {
        if (state.view === 'compare') renderBlueprintCanvas();
      });
      ro.observe(wrap);
    }
    window.addEventListener('resize', () => {
      syncStickyHeaderHeight();
      if (state.view === 'compare') renderBlueprintCanvas();
      if (state.view === 'explore') {
        const nextMode = getPaginationLayoutMode();
        if (nextMode !== lastPaginationMode) {
          renderExplorePagination(lastExploreTotal, state.explorePage);
        }
      }
    });
  }

  /* =====================================================================
     13. STRICT ANTI-HALLUCINATION VALIDATOR & VERIFIED DATA INGESTION
     ===================================================================== */
  function isValidHttpsUrl(str) {
    if (typeof str !== 'string') return false;
    try {
      const u = new URL(str.trim());
      return u.protocol === 'https:' && u.hostname.includes('.');
    } catch (e) {
      return false;
    }
  }

  function validateGuitarRecord(raw, idx) {
    const errors = [];
    const r = Object.assign({}, raw);
    const label = `#${idx + 1} (${r.brand || '브랜드없음'} ${r.model || '모델없음'})`;

    if (!r.brand || String(r.brand).trim().length < 1) errors.push('brand 누락');
    if (!r.model || String(r.model).trim().length < 2) errors.push('model 누락');
    if (!isValidHttpsUrl(r.officialUrl)) errors.push('officialUrl은 유효한 https:// 공식 출처여야 함');
    if (r.imageUrl && !isValidHttpsUrl(r.imageUrl)) errors.push('imageUrl은 유효한 https:// 이미지 주소여야 함');

    const len = Number(r.lengthMm);
    const wid = Number(r.widthMm);
    const scl = Number(r.scaleMm);
    if (!Number.isFinite(len) || len < 750 || len > 1250) errors.push('lengthMm 물리 범위 오류(750~1250mm)');
    if (!Number.isFinite(wid) || wid < 240 || wid > 460) errors.push('widthMm 물리 범위 오류(240~460mm)');
    if (!Number.isFinite(scl) || scl < 550 || scl > 762) errors.push('scaleMm 물리 범위 오류(550~762mm)');

    const pMin = Number(r.priceMinKrw);
    const pMax = Number(r.priceMaxKrw);
    if (!Number.isFinite(pMin) || pMin <= 0) errors.push('priceMinKrw 양수 필수');
    if (!Number.isFinite(pMax) || pMax < pMin) errors.push('priceMaxKrw는 priceMinKrw 이상이어야 함');

    const validStatus = ['판매중', '품절', '중고존재'];
    const saleStatus = validStatus.includes(r.saleStatus) ? r.saleStatus : null;
    if (!saleStatus) errors.push('saleStatus는 판매중/품절/중고존재 중 하나여야 함');

    const validTiers = ['국내 대기업', '국내 중소·부티크', '국내 브랜드', '해외 대기업', '해외 하이엔드', '해외 중견/부티크', '해외 중소·부티크'];
    const brandTier = validTiers.includes(r.brandTier) ? r.brandTier : '해외 중소·부티크';

    if (!r.bodyShape) errors.push('bodyShape 누락');
    if (!r.pickupConfig) errors.push('pickupConfig 누락');
    if (!r.frets) errors.push('frets 누락');
    if (!r.scaleLength) errors.push('scaleLength 누락');

    if (errors.length > 0) {
      return { ok: false, label, errors };
    }

    const id = r.id || ('verified-' + String(r.brand + '-' + r.model).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36) + '-' + idx);
    const normalized = {
      id,
      brand: String(r.brand).trim(),
      brandTier,
      model: String(r.model).trim(),
      priceMinKrw: pMin,
      priceMaxKrw: pMax,
      priceKrw: Math.round((pMin + pMax) / 2),
      saleStatus,
      partsReplaced: Boolean(r.partsReplaced === true || r.partsReplaced === 'true' || r.partsReplaced === 'Y'),
      partsReplacedNote: r.partsReplacedNote ? String(r.partsReplacedNote).trim() : '',
      imageUrl: r.imageUrl ? String(r.imageUrl).trim() : '',
      targetLevel: r.targetLevel || '공식 검증 등록',
      colorFamily: r.colorFamily || 'Black',
      colorHex: r.colorHex || '#3F6B2B',
      colorAccent: r.colorAccent || '#93C5FD',
      colorName: r.colorName || 'Official Finish',
      bodyShape: String(r.bodyShape).trim(),
      bodyWood: r.bodyWood || 'Alder',
      neckWood: r.neckWood || 'Maple',
      frets: String(r.frets).trim(),
      sizeCategory: r.sizeCategory || 'Full (4/4)',
      lengthMm: len,
      widthMm: wid,
      scaleMm: scl,
      headstockDesign: r.headstockDesign || '6-in-Line',
      headstockMatching: r.headstockMatching || '없음',
      pickupConfig: String(r.pickupConfig).trim(),
      pickupSelector: r.pickupSelector || '5-Way Blade',
      toneKnobs: r.toneKnobs || '1 Tone',
      volumeKnobs: r.volumeKnobs || '1 Vol',
      bridgeType: r.bridgeType || '2-Point Tremolo',
      scaleLength: String(r.scaleLength).trim(),
      positionMark: r.positionMark || 'Dot',
      pushPull: r.pushPull || '없음',
      activePassive: r.activePassive || 'Passive',
      killswitch: r.killswitch || '없음',
      pickguardStyle: r.pickguardStyle || '3-Ply Classic',
      nutType: r.nutType || 'Bone',
      toneFeel: r.toneFeel || '올라운드/밸런스',
      officialUrl: String(r.officialUrl).trim(),
      dealerSearchUrl: r.dealerSearchUrl && isValidHttpsUrl(r.dealerSearchUrl)
        ? String(r.dealerSearchUrl).trim()
        : 'https://www.mule.co.kr/bbs/market/sell?qf=title&qs=' + encodeURIComponent(r.brand + ' ' + r.model),
      likes: Number(r.likes) || 1,
      toneScores: r.toneScores || { clean: 88, crunch: 88, highGain: 80, playability: 90 },
      reviews: r.reviews || {
        mule: ['공식 출처 무결성 검증을 통과해 등록된 모델입니다.'],
        dc: ['공식 홈페이지 링크에서 세부 스펙을 확인하실 수 있습니다.'],
        global: []
      },
      aiSummary: r.aiSummary || {
        oneLiner: `${r.brand} ${r.model} — 공식 출처 및 도면 치수 무결성 검증 완료 모델`,
        pros: ['공식 URL·실측 도면(mm)·가격 범위 검증 통과', `${r.bodyShape} · ${r.pickupConfig} · ${r.scaleLength}`],
        cons: ['커뮤니티 실사용 리뷰 추가 누적 예정'],
        bestFor: `${r.brand}의 ${r.bodyShape} 스타일을 찾는 연주자`
      }
    };
    return { ok: true, label, record: normalized };
  }

  function parseIngestInput(text) {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('입력된 데이터가 없습니다.');
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [parsed];
    }
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error('CSV는 헤더 1줄과 데이터 1줄 이상이 필요합니다.');
    const headers = lines[0].split(',').map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const cols = line.split(',').map((c) => c.trim());
      const obj = {};
      headers.forEach((h, i) => { obj[h] = cols[i] !== undefined ? cols[i] : ''; });
      return obj;
    });
  }

  function bindIngestEvents() {
    const modal = document.getElementById('ingestModal');
    const openBtn = document.getElementById('openIngestBtn');
    const closeBtn = document.getElementById('closeIngestModal');
    const tabBatch = document.getElementById('ingestTabBatch');
    const tabLookup = document.getElementById('ingestTabLookup');
    const panelBatch = document.getElementById('ingestPanelBatch');
    const panelLookup = document.getElementById('ingestPanelLookup');
    const textarea = document.getElementById('ingestTextarea');
    const reportBox = document.getElementById('ingestValidationReport');

    openBtn.addEventListener('click', () => {
      syncStaticModeUI();
      openModal('ingestModal');
    });
    closeBtn.addEventListener('click', () => closeModal('ingestModal'));
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal('ingestModal'); });

    tabBatch.addEventListener('click', () => {
      tabBatch.setAttribute('aria-selected', 'true');
      tabLookup.setAttribute('aria-selected', 'false');
      panelBatch.classList.remove('tp-hidden');
      panelLookup.classList.add('tp-hidden');
    });
    tabLookup.addEventListener('click', () => {
      tabLookup.setAttribute('aria-selected', 'true');
      tabBatch.setAttribute('aria-selected', 'false');
      panelLookup.classList.remove('tp-hidden');
      panelBatch.classList.add('tp-hidden');
    });

    document.getElementById('ingestFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        textarea.value = String(reader.result || '');
        showToast(`"${file.name}" 파일을 불러왔습니다. 무결성 검증을 실행하세요.`);
      };
      reader.readAsText(file, 'UTF-8');
    });

    document.getElementById('loadSampleJsonBtn').addEventListener('click', () => {
      const sample = [
        {
          brand: 'Fender',
          brandTier: '해외 대기업',
          model: 'Player II Modified Telecaster',
          bodyShape: 'Telecaster',
          bodyWood: 'Alder',
          neckWood: 'Maple',
          frets: '22F',
          scaleLength: '25.5"',
          lengthMm: 980,
          widthMm: 325,
          scaleMm: 648,
          pickupConfig: 'SS',
          bridgeType: 'Tele Fixed',
          nutType: 'Graph Tech TUSQ',
          toneFeel: '트왱/선명함',
          priceMinKrw: 1350000,
          priceMaxKrw: 1520000,
          saleStatus: '판매중',
          partsReplaced: false,
          officialUrl: 'https://www.fender.com/products/player-ii-modified-telecaster',
          imageUrl: 'https://www.fender.com/cdn-cgi/image/format=png,fit=cover,width=500,height=800,gravity=0.5x1,background=transparent,rotate=270/https://www.fmicassets.com/Damroot/eCommPNG/10001/0113942750_fen_ins_frt_1_rr.png'
        }
      ];
      textarea.value = JSON.stringify(sample, null, 2);
      showToast('검증된 공식 샘플 JSON을 입력했습니다.');
    });

    document.getElementById('downloadCsvTemplateBtn').addEventListener('click', () => {
      const csv = [
        'brand,brandTier,model,bodyShape,bodyWood,neckWood,frets,scaleLength,lengthMm,widthMm,scaleMm,pickupConfig,bridgeType,nutType,toneFeel,priceMinKrw,priceMaxKrw,saleStatus,partsReplaced,partsReplacedNote,officialUrl,imageUrl',
        'Fender,해외 대기업,Player II Modified Telecaster,Telecaster,Alder,Maple,22F,25.5",980,325,648,SS,Tele Fixed,Graph Tech TUSQ,트왱/선명함,1350000,1520000,판매중,false,,https://www.fender.com/products/player-ii-modified-telecaster,'
      ].join('\n');
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'tonepick_verified_guitar_template.csv';
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('exportCatalogBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state.guitars, null, 2)], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tonepick_catalog_${state.guitars.length}_guitars.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`현재 ${state.guitars.length}대 검증 카탈로그 JSON을 내보냈습니다.`);
    });

    function executeValidation(shouldImport) {
      if (shouldImport && isStaticModeActive()) {
        showToast('정적 테스트 배포 모드에서는 읽기 전용입니다');
        return;
      }
      try {
        const rows = parseIngestInput(textarea.value);
        const results = rows.map((r, i) => validateGuitarRecord(r, i));
        const passed = results.filter((x) => x.ok);
        const failed = results.filter((x) => !x.ok);

        let importedCount = 0;
        if (shouldImport && passed.length > 0) {
          passed.forEach((p) => {
            const exists = state.guitars.some((g) => g.brand.toLowerCase() === p.record.brand.toLowerCase() && g.model.toLowerCase() === p.record.model.toLowerCase());
            if (!exists) {
              state.guitars.unshift(normalizeGuitar(p.record));
              persist(API.addGuitar(p.record));
              importedCount += 1;
            }
          });
          populateFilterOptions();
          renderManufacturerCoverage();
          renderCatalogStats();
          saveState();
          renderExplore();
          if (state.view === 'compare') renderCompareView();
          showToast(`무결성 검증 통과 ${importedCount}대가 카탈로그에 등록되었습니다.`);
        }

        reportBox.innerHTML = `
          <div class="tp-well" style="font-size:13px;">
            <div class="flex items-center gap-2 flex-wrap mb-2">
              <span class="tp-pill tp-pill-green tp-tabular">검증 통과: ${passed.length}건</span>
              <span class="tp-pill tp-tabular ${failed.length > 0 ? 'tp-pill-red' : ''}">검증 실패(차단): ${failed.length}건</span>
              ${shouldImport ? `<span class="tp-pill tp-pill-blue tp-tabular">신규 등록: ${importedCount}건</span>` : ''}
            </div>
            ${failed.length > 0 ? failed.map((f) => `<div style="color:var(--color-on-error-container);margin-block-start:4px;">${escapeHtml(f.label)}: ${escapeHtml(f.errors.join(', '))}</div>`).join('') : '<div style="color:var(--color-on-success-container);font-weight:700;">모든 레코드가 HTTPS 공식 출처 및 도면 치수(mm) 무결성 검증을 통과했습니다.</div>'}
          </div>
        `;
      } catch (err) {
        reportBox.innerHTML = `<div style="background:var(--color-error-container);color:var(--color-on-error-container);border-radius:12px;padding:12px 14px;font-size:13px;font-weight:700;">파싱 오류: ${escapeHtml(err.message)}</div>`;
      }
    }

    document.getElementById('runValidateOnlyBtn').addEventListener('click', () => executeValidation(false));
    document.getElementById('runValidateImportBtn').addEventListener('click', () => executeValidation(true));

    document.getElementById('generateSourceLinksBtn').addEventListener('click', () => {
      const b = document.getElementById('lookupBrandInput').value.trim();
      const m = document.getElementById('lookupModelInput').value.trim();
      if (!b && !m) {
        showToast('브랜드 또는 모델명을 입력해 주세요.');
        return;
      }
      const q = encodeURIComponent(`${b} ${m}`.trim());
      document.getElementById('lookupLinksResult').innerHTML = `
        <div class="flex flex-wrap gap-2 mt-2">
          <a href="https://www.google.com/search?q=${q}+official+specs" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-primary">공식 스펙 검색</a>
          <a href="https://www.google.com/search?q=${q}+guitar+dimensions+mm+scale+length" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-soft">도면 실측(mm) 검색</a>
          <a href="https://www.mule.co.kr/bbs/market/sell?qf=title&qs=${q}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-gray">뮬 중고 매물 확인</a>
          <a href="https://reverb.com/marketplace?query=${q}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-gray">Reverb 글로벌 시세</a>
        </div>
        <p style="font-size:13px;color:var(--color-on-surface-muted);margin:10px 0 0 0;">
          위 공식 출처에서 확인한 실제 URL·이미지·치수를 [JSON / CSV 일괄 검증 등록] 탭에 입력하면 허위 데이터 없이 바로 추가됩니다.
        </p>
      `;
    });
  }

  /* =====================================================================
     14. DATA NORMALIZATION & INIT
     ===================================================================== */
  function isComparable(g) {
    if (hasBlueprintSpec(g)) return true;
    return g.dataStatus !== 'catalog' && !!g.imageUrl && g.lengthMm > 0 && g.widthMm > 0 && g.scaleMm > 0;
  }

  function manufacturerNames(brand) {
    const m = mfrByKey.get(String(brand).toLowerCase());
    return m ? [m.nameEn, m.nameKo, m.parent || ''].join(' ') : '';
  }

  function normalizeGuitar(raw) {
    const g = Object.assign({}, raw);
    ['bodyWood', 'neckWood', 'frets', 'sizeCategory', 'headstockDesign', 'headstockMatching', 'pickupConfig',
      'pickupSelector', 'toneKnobs', 'volumeKnobs', 'bridgeType', 'scaleLength', 'positionMark', 'pushPull',
      'activePassive', 'killswitch', 'pickguardStyle', 'nutType', 'toneFeel', 'bodyShape', 'saleStatus'
    ].forEach((k) => { if (g[k] === undefined || g[k] === null || g[k] === '') g[k] = MISSING; });
    ['priceKrw', 'priceMinKrw', 'priceMaxKrw', 'priceUsd', 'likes', 'lengthMm', 'widthMm', 'scaleMm'].forEach((k) => { g[k] = Number(g[k]) || 0; });
    if (g.blueprintSpec && typeof g.blueprintSpec === 'object' && g.blueprintSpec.dimensionsMm) {
      const dim = g.blueprintSpec.dimensionsMm;
      if (g.lengthMm <= 0 && Number(dim.totalLength) > 0) g.lengthMm = Math.round(Number(dim.totalLength));
      if (g.widthMm <= 0 && Number(dim.bodyWidth) > 0) g.widthMm = Math.round(Number(dim.bodyWidth));
      if (g.scaleMm <= 0 && Number(dim.scaleLength) > 0) g.scaleMm = Math.round(Number(dim.scaleLength));
    }
    g.brandTier = g.brandTier || '해외 중소·부티크';
    g.targetLevel = g.targetLevel || (g.dataStatus === 'catalog' ? '검증 전' : '');
    g.colorName = g.colorName || '';
    g.colorHex = g.colorHex || '#526071';
    g.colorAccent = g.colorAccent || '#E2E8F0';
    g.imageUrl = g.imageUrl || '';
    g.partsReplaced = !!g.partsReplaced;
    g.toneScores = Object.assign({ clean: 0, crunch: 0, highGain: 0, playability: 0 }, g.toneScores || {});

    const rawRev = g.reviews && typeof g.reviews === 'object' ? g.reviews : {};
    g.reviews = {
      mule: Array.isArray(rawRev.mule) ? rawRev.mule.filter(Boolean) : [],
      dc: Array.isArray(rawRev.dc) ? rawRev.dc.filter(Boolean) : [],
      global: Array.isArray(rawRev.global) ? rawRev.global.filter(Boolean) : []
    };

    if (g.reviewSummary && typeof g.reviewSummary === 'object') {
      const rs = g.reviewSummary;
      const avg = Number(rs.avgRating);
      g.reviewSummary = {
        avgRating: Number.isFinite(avg) && avg > 0 ? avg : null,
        ratingScale: Number(rs.ratingScale) > 0 ? Number(rs.ratingScale) : 5,
        reviewCount: Number(rs.reviewCount) > 0 ? Number(rs.reviewCount) : 0,
        verdict: rs.verdict ? String(rs.verdict).trim() : '',
        pros: Array.isArray(rs.pros) ? rs.pros.filter(Boolean) : [],
        cons: Array.isArray(rs.cons) ? rs.cons.filter(Boolean) : [],
        bestFor: rs.bestFor ? String(rs.bestFor).trim() : '',
        sources: Array.isArray(rs.sources) ? rs.sources.filter((s) => s && typeof s === 'object') : [],
        verifiedAt: rs.verifiedAt ? String(rs.verifiedAt).trim() : ''
      };
    } else {
      g.reviewSummary = null;
    }

    const rawAi = g.aiSummary && typeof g.aiSummary === 'object' ? g.aiSummary : {};
    g.aiSummary = {
      oneLiner: rawAi.oneLiner ? String(rawAi.oneLiner).trim() : '',
      pros: Array.isArray(rawAi.pros) ? rawAi.pros.filter(Boolean) : [],
      cons: Array.isArray(rawAi.cons) ? rawAi.cons.filter(Boolean) : [],
      bestFor: rawAi.bestFor ? String(rawAi.bestFor).trim() : ''
    };

    if (!g.aiSummary.oneLiner && g.reviewSummary && g.reviewSummary.verdict) {
      g.aiSummary.oneLiner = g.reviewSummary.verdict;
      if (g.aiSummary.pros.length === 0) g.aiSummary.pros = g.reviewSummary.pros.slice();
      if (g.aiSummary.cons.length === 0) g.aiSummary.cons = g.reviewSummary.cons.slice();
      if (!g.aiSummary.bestFor) g.aiSummary.bestFor = g.reviewSummary.bestFor;
    }

    return g;
  }

  function indexManufacturers(list) {
    MANUFACTURERS = list.map((m) => Object.assign({}, m, { displayName: m.nameEn || m.nameKo || m.id || '' }));
    mfrByKey.clear();
    MANUFACTURERS.forEach((m) => {
      [m.id, m.nameEn, m.nameKo, m.displayName].filter(Boolean).forEach((n) => mfrByKey.set(String(n).toLowerCase(), m));
    });
    const dl = document.getElementById('brandDatalist');
    if (dl) dl.innerHTML = MANUFACTURERS.map((m) => `<option value="${escapeHtml(m.displayName)}"></option>`).join('');
  }

  function renderCatalogStats() {
    const el = document.getElementById('catalogStats');
    if (el) el.textContent = `제조사 ${MANUFACTURERS.length}곳 · 모델 ${state.guitars.length}종`;
  }

  function persist(promise) {
    promise.catch((err) => {
      if (err && err.code === 'STATIC_READ_ONLY') {
        syncStaticModeUI();
        showToast('정적 테스트 배포 모드에서는 읽기 전용입니다');
        return;
      }
      if (err && (err.status === 401 || err.status === 403)) {
        showToast('관리자 인증이 필요한 작업이라 서버에 저장하지 못했습니다');
        return;
      }
      showToast('서버에 저장하지 못했습니다. 변경 내용은 이 브라우저에만 남아 있습니다.');
    });
  }

  async function loadRemoteData() {
    const [guitars, manufacturers, requests] = await Promise.all([API.guitars(), API.manufacturers(), API.requests()]);
    try { state.usedMarket = await API.usedMarket(); } catch (e) { state.usedMarket = { models: [] }; }
    indexManufacturers(manufacturers);
    state.guitars = guitars.map(normalizeGuitar);
    state.requests = requests;
    state.requestsAccess = typeof API.requestsAccess === 'function' ? API.requestsAccess() : 'unknown';
    const cmp = state.guitars.filter(isComparable);
    if (cmp.length > 0) {
      if (!cmp.some((g) => g.id === state.compareIds[0])) state.compareIds[0] = cmp[0].id;
      if (!cmp.some((g) => g.id === state.compareIds[1])) state.compareIds[1] = (cmp[1] || cmp[0]).id;
    }
  }

  /* quiz.js(퀴즈/가입/로그인 화면)가 쓰는 최소 브리지 */
  window.TPApp = {
    getState: () => state,
    getGuitars: () => state.guitars,
    getPref: getUserPref,
    savePref(pref) {
      state.userPrefs[getCurrentUserKey()] = pref;
      state.algoEnabled = true;
      state.sortBy = 'recommend';
      state.explorePage = 1;
      const sel = document.getElementById('sortSelect');
      if (sel) sel.value = 'recommend';
      saveState();
      syncHeaderAndAlgoUI();
      renderExplore();
    },
    applyRecommendedSort() {
      state.explorePage = 1;
      renderExplore();
    },
    getGuitarType: () => state.guitarType,
    setGuitarType,
    loginAs,
    isStatic: isStaticModeActive,
    go: switchView,
    toast: showToast,
    escapeHtml,
    formatPrice
  };

  async function init() {
    loadState();
    syncTypeUI(); // 종류 스위치는 데이터 로딩 전에 먼저 그려 레이아웃 이동을 막는다
    bindEvents();
    bindIngestEvents();
    // 데이터 로딩 전에도 부트 뷰(index.html head 스크립트가 결정)가 비어 보이지 않도록 먼저 그린다.
    const bootView = document.documentElement.getAttribute('data-boot-view');
    // login/signup 은 읽기 전용 모드 여부(데이터 로딩 후 확정)에 따라 탐색으로 돌려보내므로 미리 그리지 않는다.
    if (bootView === 'quiz' && window.TPQuiz) {
      window.TPQuiz.onShow(bootView);
      bootPaintedView = bootView;
    }
    try {
      await loadRemoteData();
    } catch (e) {
      showToast('서버에 연결할 수 없어 데이터를 불러오지 못했습니다. 백엔드를 실행했는지 확인해 주세요.');
    }
    syncTypeUI();
    populateFilterOptions();
    renderManufacturerCoverage();
    renderCatalogStats();
    syncHeaderAndAlgoUI();
    syncStickyHeaderHeight();

    const initialExploreHash = parseExploreHash(location.hash);
    if (initialExploreHash) {
      state.view = 'explore';
      state.explorePage = initialExploreHash.page;
    } else if (!location.hash) {
      // 해시 없는 화면(도면 비교·중고매물·마이페이지)은 새로고침 시 히스토리 상태로 복원한다.
      const savedView = history.state && history.state.view;
      if (savedView === 'compare' || savedView === 'used' || savedView === 'mypage') state.view = savedView;
      else if (!getUserPref()) state.view = 'quiz';
    }
    lastExploreFilterSig = getExploreFilterSig();
    renderExplore();
    if (!history.state) {
      history.replaceState(
        state.view === 'explore' ? { view: 'explore', page: state.explorePage } : { view: state.view },
        '',
        location.href
      );
    }
    route({ initial: true });
    document.documentElement.removeAttribute('data-boot-view');
    bootPaintedView = null;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
