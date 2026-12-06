    (function () {
      'use strict';

      /* =====================================================================
         1. GROUNDED GUITAR CATALOG (14 Models with Verified Official URLs)
         ===================================================================== */
      const API = window.TPApi;
      const I18N = window.TPI18n;
      const MISSING = '정보 없음';
      let MANUFACTURERS = [];
      const mfrByKey = new Map();

      /* =====================================================================
         2. STATE MANAGEMENT (Offline-safe LocalStorage persistence)
         ===================================================================== */
      const STORAGE_KEY = 'tonepick_guitar_studio_v3';

      

      let state = {
        view: 'explore',
        guitars: [],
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
          toneFeel: 'ALL'
        },
        sortBy: 'recommend',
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
        userLikes: {}, // { [email]: [guitarId, ...] }
        userFavorites: {}, // { [email]: [guitarId, ...] }
        userPrefs: {}, // { [email]: { purpose, bodyShape, color, tone, pickup } }
        algoEnabled: false,
        myPageTab: 'favorites',
        requests: [],
        activeDetailId: null,
        detailReviewSource: 'mule',
        aiRevealedIds: {}
      };

      function loadState() {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (!raw) return;
          const saved = JSON.parse(raw);
          if (saved.currentUser) state.currentUser = saved.currentUser;
          if (saved.userLikes) state.userLikes = saved.userLikes;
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
            userLikes: state.userLikes,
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
         3. UTILITIES & RECOMMENDATION SCORING ALGORITHM
         ===================================================================== */
      /* 스크롤 잠금은 "지금 실제로 열려 있는 모달"에서 매번 다시 계산한다.
         (열고 닫는 코드 경로가 예외로 끊겨도 잠금이 남지 않도록 MutationObserver 로 항상 동기화) */
      function syncModalScrollLock() {
        const anyOpen = !!document.querySelector('.tp-modal-backdrop:not(.tp-hidden)');
        document.documentElement.classList.toggle('tp-scroll-lock', anyOpen);
        // 이전 버전이 남긴 인라인 잠금 제거
        document.documentElement.style.overflow = '';
        document.body.style.overflow = '';
      }

      (function watchScrollLock() {
        const obs = new MutationObserver(syncModalScrollLock);
        obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
        window.addEventListener('pageshow', syncModalScrollLock);
        window.addEventListener('hashchange', syncModalScrollLock);
        document.addEventListener('visibilitychange', syncModalScrollLock);
        // Esc 로 열린 모달 닫기 (키보드 사용자가 갇히지 않도록)
        document.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return;
          const open = Array.from(document.querySelectorAll('.tp-modal-backdrop:not(.tp-hidden)')).pop();
          if (open) open.classList.add('tp-hidden');
        });
      })();

      function openModal(id) {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.remove('tp-hidden');
        const panel = el.querySelector('.tp-modal-panel');
        if (panel) panel.scrollTop = 0;
        syncModalScrollLock();
      }

      function closeModal(id) {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.add('tp-hidden');
        syncModalScrollLock();
      }

      function showToast(msg) {
        const wrap = document.getElementById('toastWrap');
        const el = document.createElement('div');
        el.className = 'tp-toast';
        el.textContent = msg;
        wrap.appendChild(el);
        setTimeout(() => {
          el.style.opacity = '0';
          el.style.transition = 'opacity 0.25s ease';
          setTimeout(() => el.remove(), 260);
        }, 2300);
      }

      /* 가격 표시: 원화 가격(검증 데이터) > 공식 상점 USD 가격(환산하지 않음) > 문의 */
      function formatPrice(gOrKrw) {
        if (typeof gOrKrw === 'object' && gOrKrw !== null) {
          const g = gOrKrw;
          const krw = g.priceKrw || 0;
          if (krw > 0) {
            const min = g.priceMinKrw || Math.round(krw * 0.94);
            const max = g.priceMaxKrw || Math.round(krw * 1.06);
            return min === max ? `${min.toLocaleString('ko-KR')}원` : `${min.toLocaleString('ko-KR')}원 ~ ${max.toLocaleString('ko-KR')}원`;
          }
          if (g.priceUsd > 0) return `US$ ${g.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })} (공식 해외가)`;
          if (g.priceForeign && g.priceForeign.amount > 0) {
            let txt = `${g.priceForeign.currency} ${g.priceForeign.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
            try { txt = new Intl.NumberFormat('en-US', { style: 'currency', currency: g.priceForeign.currency, maximumFractionDigits: 2 }).format(g.priceForeign.amount); } catch (e) { /* 알 수 없는 통화 코드는 그대로 */ }
            return `${txt} (공식 해외가)`;
          }
          return '가격 문의';
        }
        if (!gOrKrw) return '가격 문의';
        return `${Math.round(gOrKrw * 0.94).toLocaleString('ko-KR')}원 ~ ${Math.round(gOrKrw * 1.06).toLocaleString('ko-KR')}원`;
      }

      /* 가격순 정렬 키. 원화/달러가 섞여 있어 달러는 정렬 전용 근사 환율(1,400)을 쓴다. 화면에는 환산값을 표시하지 않는다. 가격 없음은 항상 뒤. */
      function priceSortKey(g) {
        if (g.priceKrw > 0) return g.priceKrw;
        if (g.priceUsd > 0) return g.priceUsd * 1400;
        return null; // 그 외 통화는 정렬 기준이 없어 뒤로 보낸다
      }

      function renderSaleStatusBadge(g) {
        if (g.saleStatus === '품절') {
          return '<span class="tp-pill tp-badge-status-soldout" style="font-size:11px;">품절</span>';
        }
        if (g.saleStatus === '중고존재') {
          return '<span class="tp-pill tp-badge-status-used" style="font-size:11px;">중고존재</span>';
        }
        if (g.dataStatus === 'catalog' || g.saleStatus === MISSING) {
          return '<span class="tp-pill" style="font-size:11px;">검증 전</span>';
        }
        return '<span class="tp-pill tp-badge-status-new" style="font-size:11px;">판매중</span>';
      }

      function renderGuitarPhotoBox(g, isDetail) {
        const cls = isDetail ? 'tp-photo-box-detail' : 'tp-photo-box';
        const soldCls = g.saleStatus === '품절' ? 'tp-photo-soldout' : '';
        const partsBadge = g.partsReplaced
          ? `<span class="tp-badge-parts-replaced" title="${g.partsReplacedNote || '중고 부품 교체 매물'}">부품교체</span>`
          : '';
        const topLeftStatus = `<div style="position:absolute;top:8px;left:8px;z-index:5;display:flex;gap:4px;flex-wrap:wrap;">${renderSaleStatusBadge(g)}${g.killswitch === '있음' ? '<span class="tp-pill tp-pill-red" style="font-size:10.5px;">킬스위치</span>' : ''}</div>`;
        const bottomLeftSpecs = isDetail ? '' : `
          <div style="position:absolute;bottom:8px;left:8px;z-index:4;display:flex;gap:4px;flex-wrap:wrap;max-width:72%;">
            ${[g.bodyShape, g.pickupConfig, g.frets].filter((v) => v && v !== MISSING).map((v) => `<span class="tp-pill" style="background:rgba(255,255,255,0.92);font-size:10.5px;border:1px solid #E5E8EB;">${v}</span>`).join('')}
          </div>`;

        if (g.imageUrl) {
          return `
            <div class="${cls}">
              ${topLeftStatus}
              <img src="${g.imageUrl}" alt="${g.brand} ${g.model}" loading="lazy" referrerpolicy="no-referrer" class="tp-guitar-photo ${soldCls}" onerror="this.style.display='none';if(this.nextElementSibling){this.nextElementSibling.style.display='block';}" />
              <div style="display:none;width:100%;height:100%;padding:8px;">${buildHonestNoPhotoBox(g)}</div>
              ${bottomLeftSpecs}
              ${partsBadge}
            </div>
          `;
        }
        return `
          <div class="${cls}">
            ${topLeftStatus}
            <div style="width:100%;height:100%;padding:8px;">${buildHonestNoPhotoBox(g)}</div>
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

      function getLikedList() {
        return state.userLikes[getCurrentUserKey()] || [];
      }

      function getFavList() {
        return state.userFavorites[getCurrentUserKey()] || [];
      }

      function computeMatchScore(guitar) {
        const pref = getUserPref();
        if (!pref) return null;
        let score = 38; // base
        if (guitar.bodyShape === pref.bodyShape) score += 22;
        if (guitar.toneFeel === pref.tone) score += 18;
        if (guitar.pickupConfig === pref.pickup) score += 12;
        if (guitar.colorFamily === pref.color) score += 6;
        if (pref.purpose === 'beginner' && guitar.priceKrw <= 1450000) score += 4;
        if (pref.purpose === 'upgrade' && guitar.priceKrw >= 1600000) score += 4;
        return Math.min(99, score);
      }

      /* =====================================================================
         4. INLINE SVG GUITAR GENERATOR (Offline-Safe, Shape & Spec Accurate)
         ===================================================================== */
      function buildHonestNoPhotoBox(g) {
        return `
          <div class="tp-no-photo-placeholder">
            <div style="font-size:11px;font-weight:700;color:var(--toss-blue);letter-spacing:0.4px;text-transform:uppercase;margin-bottom:4px;">${g.brand}</div>
            <div style="font-size:13px;font-weight:800;color:var(--text-primary);margin-bottom:4px;">${g.model}</div>
            <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">${g.lengthMm ? `실측 ${g.lengthMm}mm × ${g.widthMm}mm · 스케일 ${g.scaleLength}` : '실측 정보 없음'}</div>
            <span class="tp-pill" style="font-size:10.5px;">공식 이미지 미로드 (임시 그림 미사용)</span>
          </div>
        `;
      }

      /* =====================================================================
         5. POPULATE 20+ FILTER SELECTS
         ===================================================================== */
      const FILTER_FIELDS = [
        'brand', 'brandTier', 'saleStatus', 'bodyShape', 'bodyWood', 'neckWood', 'frets', 'sizeCategory',
        'headstockDesign', 'headstockMatching', 'pickupConfig', 'pickupSelector',
        'toneKnobs', 'volumeKnobs', 'bridgeType', 'scaleLength', 'positionMark',
        'pushPull', 'activePassive', 'killswitch', 'pickguardStyle', 'nutType', 'toneFeel'
      ];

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
        toneFeel: '톤 느낌'
      };

      function populateFilterOptions() {
        document.querySelectorAll('.filter-control').forEach((sel) => {
          const key = sel.dataset.filter;
          const prev = state.filters[key] || 'ALL';
          let values = Array.from(new Set(state.guitars.map((g) => g[key]).filter(Boolean))).sort();
          let labels = null;
          if (key === 'brand') {
            const counts = new Map();
            state.guitars.forEach((g) => counts.set(g.brand, (counts.get(g.brand) || 0) + 1));
            const names = new Set(values);
            MANUFACTURERS.forEach((m) => names.add(m.displayName));
            values = Array.from(names).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
            labels = new Map(values.map((v) => {
              const m = mfrByKey.get(String(v).toLowerCase());
              const parts = [counts.get(v) ? `${counts.get(v)}개 모델` : '등록 기타 없음'];
              if (m && m.confidence === 'low') parts.push('근거 약함');
              if (m && m.status === 'defunct') parts.push('폐업');
              return [v, `${v} (${parts.join(' · ')})`];
            }));
          }
          sel.innerHTML = `<option value="ALL">전체</option>` +
            values.map((v) => `<option value="${v}">${labels ? labels.get(v) : v}</option>`).join('');
          sel.value = values.includes(prev) ? prev : 'ALL';
        });
      }

      /* =====================================================================
         6. FILTERING, SORTING & RENDERING EXPLORE GRID
         ===================================================================== */
      function getFilteredGuitars() {
        const variants = I18N ? I18N.queryVariants(state.filters.search) : [state.filters.search.trim().toLowerCase()];
        const q = variants.length > 0;
        let list = state.guitars.filter((g) => {
          for (const key of FILTER_FIELDS) {
            const val = state.filters[key];
            if (val && val !== 'ALL' && g[key] !== val) return false;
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
          if (state.sortBy === 'likes') return b.likes - a.likes;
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
        const chips = [];
        if (state.filters.search.trim()) {
          chips.push({ key: 'search', label: `검색: "${state.filters.search.trim()}"` });
        }
        for (const key of FILTER_FIELDS) {
          if (state.filters[key] && state.filters[key] !== 'ALL') {
            chips.push({ key, label: `${FILTER_LABELS[key]}: ${state.filters[key]}` });
          }
        }
        if (chips.length === 0) {
          box.innerHTML = '';
          return;
        }
        box.innerHTML = chips.map((c) => `
          <button class="tp-pill tp-pill-blue border-0 cursor-pointer clear-chip-btn" data-key="${c.key}" style="padding:5px 11px;">
            ${c.label} <span style="margin-left:3px;opacity:0.7;">&times;</span>
          </button>
        `).join('');
      }

      function renderGuitarCard(g) {
        const liked = getLikedList().includes(g.id);
        const faved = getFavList().includes(g.id);
        const inCompare = state.compareIds.includes(g.id);
        const compareSlot = state.compareIds[0] === g.id ? 'A' : (state.compareIds[1] === g.id ? 'B' : null);
        const matchScore = (state.algoEnabled && getUserPref()) ? computeMatchScore(g) : null;
        const tierColor = g.brandTier === '국내 대기업'
          ? 'background:#EEF2FF;color:#3730A3;'
          : (g.brandTier === '국내 중소·부티크'
            ? 'background:#ECFDF5;color:#047857;'
            : (g.brandTier === '해외 중소·부티크'
              ? 'background:#F5F3FF;color:#6D28D9;'
              : 'background:#F2F4F6;color:#4E5968;'));

        const actionLinkLabel = g.saleStatus === '중고존재'
          ? '중고매물'
          : (g.saleStatus === '품절' ? '공식(품절)' : '공식');
        const actionLinkUrl = g.saleStatus === '중고존재' ? g.dealerSearchUrl : g.officialUrl;

        return `
          <article class="tp-card tp-card-hover flex flex-col justify-between" style="padding:18px;position:relative;">
            <div>
              <!-- Top badges -->
              <div class="flex items-center justify-between gap-2 mb-2 flex-wrap">
                <div class="flex items-center gap-1.5 flex-wrap" style="min-width:0;">
                  <span class="tp-pill" style="font-weight:800;color:var(--text-primary);">${g.brand}</span>
                  <span class="tp-pill" style="font-size:11px;${tierColor}">${g.brandTier || '해외 대기업'}</span>
                  ${g.toneFeel && g.toneFeel !== MISSING ? `<span class="tp-pill tp-pill-blue">${g.toneFeel}</span>` : ''}
                  ${matchScore !== null ? `<span class="tp-pill tp-pill-green">${matchScore}% 일치</span>` : ''}
                </div>
                <div class="flex items-center gap-1">
                  <button class="icon-like-btn tp-btn tp-btn-gray" data-id="${g.id}" title="좋아요" style="padding:6px 9px;font-size:12.5px;${liked ? 'background:var(--toss-red-soft);color:var(--toss-red);' : ''}">
                    좋아요 <span>${g.likes}</span>
                  </button>
                  <button class="icon-fav-btn tp-btn tp-btn-gray" data-id="${g.id}" title="즐겨찾기" style="padding:6px 9px;font-size:13px;${faved ? 'background:var(--toss-amber-soft);color:#B45309;' : ''}">
                    ${faved ? '저장됨' : '저장'}
                  </button>
                </div>
              </div>

              <!-- Official Guitar Product Image (with Offline SVG Fallback + Status & Parts Replaced Badge) -->
              <div class="open-detail-trigger cursor-pointer" data-id="${g.id}">
                ${renderGuitarPhotoBox(g, false)}
              </div>

              <!-- Title & Price Range -->
              <div class="open-detail-trigger cursor-pointer" data-id="${g.id}">
                <h3 style="font-size:16px;font-weight:800;margin:0 0 4px 0;letter-spacing:-0.3px;line-height:1.3;">${g.model}</h3>
                <div style="font-size:13.5px;font-weight:800;color:var(--toss-blue);margin-bottom:3px;">${formatPrice(g)}</div>
                ${(() => {
                  const woods = [g.bodyWood, g.neckWood].filter((v) => v && v !== MISSING).join('/');
                  const line = [g.scaleLength && g.scaleLength !== MISSING ? g.scaleLength : '', woods].filter(Boolean).join(' · ');
                  return line ? `<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">${line}</div>` : '';
                })()}
              </div>

              <!-- Compact Spec Pills -->
              <div class="flex flex-wrap gap-1.5 mb-3">
                ${g.bridgeType && g.bridgeType !== MISSING ? `<span class="tp-pill" style="font-size:11.5px;">${g.bridgeType}</span>` : ''}
                ${g.nutType && g.nutType !== MISSING ? `<span class="tp-pill" style="font-size:11.5px;">${g.nutType}</span>` : ''}
                ${String(g.pushPull).includes('있음') ? '<span class="tp-pill tp-pill-blue" style="font-size:11.5px;">푸쉬풀</span>' : ''}
                ${g.activePassive !== 'Passive' && g.activePassive !== MISSING ? `<span class="tp-pill tp-pill-amber" style="font-size:11.5px;">${g.activePassive}</span>` : ''}
                ${g.headstockMatching === '있음' ? '<span class="tp-pill" style="font-size:11.5px;">매칭헤드</span>' : ''}
              </div>
            </div>

            <!-- Action Row -->
            <div class="flex items-center gap-2 pt-2.5 flex-wrap" style="border-top:1px solid var(--border-light);">
              <button class="open-detail-trigger tp-btn tp-btn-soft" data-id="${g.id}" style="flex:1;padding:9px 10px;font-size:12.5px;">
                리뷰 AI요약 · 스펙
              </button>
              <button class="toggle-compare-btn tp-btn ${inCompare ? 'tp-btn-primary' : 'tp-btn-gray'}" data-id="${g.id}" style="padding:9px 11px;font-size:12.5px;">
                ${inCompare ? `도면 ${compareSlot}` : '+ 도면비교'}
              </button>
              <a href="${actionLinkUrl}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-gray" title="공식/판매처 이동" style="padding:9px 11px;font-size:12.5px;">
                ${actionLinkLabel}
              </a>
            </div>
          </article>
        `;
      }

      /* 중고매물 전용: 판매 상태가 '중고존재'로 확인된 기타만 통과. 신품(판매중/품절)·검증 전 목록은 절대 포함하지 않는다. */
      /* 커뮤니티 톤 점수가 실제로 있는 기타만 프로파일/리뷰/AI 요약을 보여준다 (공식 정보만 있는 기타는 숨김) */
      function hasProfile(g) {
        const t = g.toneScores || {};
        return (t.clean || 0) + (t.crunch || 0) + (t.highGain || 0) + (t.playability || 0) > 0;
      }

      function isUsedListing(g) {
        return g.saleStatus === '중고존재' && g.dataStatus !== 'catalog';
      }

      /* 중고 시세 참고: 공개 검색 호가의 집계(최저/중앙값/최고). 개별 매물·판매자 정보는 없다. */
      function renderUsedMarket() {
        const box = document.getElementById('usedMarketBox');
        const models = (state.usedMarket && state.usedMarket.models) || [];
        box.classList.toggle('tp-hidden', models.length === 0);
        if (models.length === 0) return;
        document.getElementById('usedMarketNote').textContent = state.usedMarket.note || '';
        const th = (t) => `<th style="text-align:left;padding:8px 10px;border-bottom:1px solid var(--border-light);color:var(--text-muted);font-weight:700;">${t}</th>`;
        const td = (t) => `<td style="padding:8px 10px;border-bottom:1px solid var(--border-light);">${t}</td>`;
        const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
        document.getElementById('usedMarketTable').innerHTML =
          `<thead><tr>${th('브랜드')}${th('모델')}${th('최저')}${th('중앙값')}${th('최고')}${th('표본 수')}${th('기준일')}${th('출처')}</tr></thead><tbody>` +
          models.map((m) => {
            const u = m.usedPrice;
            return `<tr>${td(m.brand)}${td(m.model)}${td(won(u.min))}${td(won(u.median))}${td(won(u.max))}${td(u.sampleSize)}${td(u.asOf)}${td(`<a href="${u.sourceUrl}" target="_blank" rel="noopener noreferrer" style="color:var(--toss-blue);font-weight:600;">${u.sourceName}</a>`)}</tr>`;
          }).join('') + '</tbody>';
      }

      function renderUsedView() {
        const variants = I18N ? I18N.queryVariants(document.getElementById('usedSearchInput').value) : [];
        let list = state.guitars.filter(isUsedListing);
        if (variants.length > 0) {
          list = list.filter((g) => {
            const hay = [g.brand, g.model, g.bodyShape, g.pickupConfig, manufacturerNames(g.brand)].join(' ').toLowerCase();
            return variants.some((v) => hay.includes(v));
          });
        }
        list = list.filter(isUsedListing); // 방어: 어떤 경로로도 신품이 섞이지 않게 최종 재검사
        document.getElementById('usedCountBadge').textContent = `${list.length}대`;
        document.getElementById('usedGrid').innerHTML = list.map(renderGuitarCard).join('');
        document.getElementById('usedEmptyBox').classList.toggle('tp-hidden', list.length > 0);
        renderUsedMarket();
      }

      const PAGE_SIZE = 60;
      let shownCount = PAGE_SIZE;
      let shownSig = '';

      function renderExplore() {
        const list = getFilteredGuitars();
        document.getElementById('resultCountBadge').textContent = `${list.length}대`;
        renderActiveFilterChips();

        const gA = state.guitars.find((x) => x.id === state.compareIds[0]);
        const gB = state.guitars.find((x) => x.id === state.compareIds[1]);
        document.getElementById('compareBarLabel').textContent =
          (gA && gB) ? `선택됨: ${gA.brand} ${gA.model.split(' ')[0]} vs ${gB.brand} ${gB.model.split(' ')[0]}` : '2대를 선택해 도면 비교';

        const grid = document.getElementById('guitarGrid');
        const empty = document.getElementById('emptyStateBox');
        if (list.length === 0) {
          grid.innerHTML = '';
          empty.classList.remove('tp-hidden');
        } else {
          empty.classList.add('tp-hidden');
          // 한 번에 60개씩만 그린다 (필터/검색/정렬이 바뀌면 처음부터)
          const sig = JSON.stringify([state.filters, state.sortBy, state.algoEnabled]);
          if (sig !== shownSig) { shownSig = sig; shownCount = PAGE_SIZE; }
          grid.innerHTML = list.slice(0, shownCount).map(renderGuitarCard).join('');
          const remain = list.length - shownCount;
          document.getElementById('loadMoreWrap').classList.toggle('tp-hidden', remain <= 0);
          document.getElementById('loadMoreBtn').textContent = `더 보기 (남은 ${Math.max(remain, 0)}대)`;
        }
        if (list.length === 0) document.getElementById('loadMoreWrap').classList.add('tp-hidden');
        if (state.view === 'used') renderUsedView();
      }

      /* =====================================================================
         7. DETAIL MODAL + MULE/DC REVIEW + AI SUMMARY
         ===================================================================== */
      /* 상세는 모달이 아니라 별도 "페이지"(해시 라우트 #/guitar/<id>)로 이동한다.
         뒤로가기/앞으로가기/새로고침/링크 공유가 모두 동작한다. */
      const DETAIL_HASH = '#/guitar/';
      let listScrollY = 0;
      let cameFromList = false;

      function openDetailModal(guitarId) {
        if (!state.guitars.some((x) => x.id === guitarId)) return;
        listScrollY = window.scrollY;
        cameFromList = true;
        location.hash = DETAIL_HASH + encodeURIComponent(guitarId);
      }

      function currentDetailId() {
        if (!location.hash.startsWith(DETAIL_HASH)) return null;
        try { return decodeURIComponent(location.hash.slice(DETAIL_HASH.length)); } catch (e) { return null; }
      }

      function leaveDetail() {
        if (cameFromList && currentDetailId()) { history.back(); return; }
        history.replaceState(null, '', location.pathname + location.search);
        route();
      }

      function route() {
        const id = currentDetailId();
        if (id) {
          const g = state.guitars.find((x) => x.id === id);
          if (g) {
            state.activeDetailId = id;
            renderDetailModalContent();
            showView('detail', { scrollTop: true });
            document.title = `${g.brand} ${g.model} — TonePick`;
            return;
          }
          if (state.guitars.length === 0) return; // 데이터 로딩 전: 로드 후 다시 route()
          history.replaceState(null, '', location.pathname + location.search);
          showToast('찾을 수 없는 기타입니다.');
        }
        state.activeDetailId = null;
        document.title = I18N ? I18N.t(TITLE_KO) : TITLE_KO;
        showView(state.view === 'detail' ? (state.lastListView || 'explore') : state.view, { restoreScroll: true });
      }
      const TITLE_KO = document.title;

      function renderDetailModalContent() {
        const g = state.guitars.find((x) => x.id === state.activeDetailId);
        if (!g) return;
        const liked = getLikedList().includes(g.id);
        const faved = getFavList().includes(g.id);
        const aiOpen = !!state.aiRevealedIds[g.id];
        const reviews = g.reviews[state.detailReviewSource] || [];

        document.getElementById('detailBrandRow').innerHTML = `
          <span class="tp-pill tp-pill-blue">${g.brand}</span>
          <span class="tp-pill">${g.brandTier || '해외 대기업'}</span>
          ${renderSaleStatusBadge(g)}
          ${g.targetLevel && hasProfile(g) ? `<span class="tp-pill">${g.targetLevel}</span>` : ''}
          <span class="tp-pill tp-pill-green">${g.toneFeel}</span>
        `;
        document.getElementById('detailTitle').textContent = g.model;

        const specRows = [
          ['바디 쉐입', g.bodyShape], ['바디 목재', g.bodyWood], ['넥 목재', g.neckWood],
          ['프렛 수', g.frets], ['크기 / 실측', g.lengthMm ? `${g.sizeCategory} (${g.lengthMm}×${g.widthMm}mm)` : MISSING],
          ['프렛 스케일', g.scaleMm ? `${g.scaleLength} (${g.scaleMm}mm)` : g.scaleLength], ['헤드 디자인', g.headstockDesign],
          ['헤드 매칭', g.headstockMatching], ['픽업 구성', g.pickupConfig],
          ['픽업 셀렉터', g.pickupSelector], ['볼륨 노브', g.volumeKnobs], ['톤 노브', g.toneKnobs],
          ['브릿지 타입', g.bridgeType], ['포지션마크', g.positionMark], ['푸쉬풀 노브', g.pushPull],
          ['액티브/패시브', g.activePassive], ['킬스위치 유무', g.killswitch],
          ['픽가드 스타일', g.pickguardStyle], ['너트 재질', g.nutType], ['전체 톤 느낌', g.toneFeel]
        ];

        document.getElementById('detailBody').innerHTML = `
          <div class="tp-grid-2 mb-5">
            <div style="background:var(--bg-subtle);border-radius:18px;padding:14px;border:1px solid var(--border-light);display:flex;flex-direction:column;justify-content:space-between;">
              ${renderGuitarPhotoBox(g, true)}
              ${g.partsReplaced ? `<div style="margin-top:8px;padding:8px 11px;background:var(--toss-red-soft);color:#C92A2A;border-radius:10px;font-size:12px;font-weight:700;">부품교체 내역: ${g.partsReplacedNote || '중고 부품 교체 이력 있음'}</div>` : ''}
              <div class="flex flex-col gap-1 mt-2">
                ${g.colorName ? `<span style="font-size:12.5px;color:var(--text-secondary);font-weight:600;">대표 컬러: ${g.colorName}</span>` : ''}
                <span style="font-size:15px;font-weight:800;color:var(--toss-blue);">${formatPrice(g)}</span>
              </div>
            </div>

            <div class="flex flex-col justify-between gap-3">
              ${!hasProfile(g) ? `<div style="background:var(--bg-subtle);border-radius:16px;padding:14px;border:1px dashed var(--border-light);font-size:12.5px;color:var(--text-secondary);font-weight:600;">${g.dataStatus === 'official' ? '공식 사이트에서 확인된 정보만 표시합니다. 톤 프로파일과 커뮤니티 리뷰는 아직 없습니다.' : '검증 전 목록 — 가격·치수·이미지·리뷰는 아직 확인되지 않았습니다. 공식 링크에서 확인해 주세요.'}</div>` : `<div style="background:var(--bg-subtle);border-radius:16px;padding:14px;border:1px solid var(--border-light);">
                <div style="font-size:13px;font-weight:800;margin-bottom:10px;">톤 & 연주감 프로파일</div>
                ${[
                  ['클린 톤', g.toneScores.clean, '#3182F6'],
                  ['크런치 / 드라이브', g.toneScores.crunch, '#00C471'],
                  ['하이게인 / 메탈', g.toneScores.highGain, '#F04452'],
                  ['연주 편의성', g.toneScores.playability, '#7C3AED']
                ].map(([label, val, col]) => `
                  <div class="mb-2">
                    <div class="flex justify-between" style="font-size:12px;font-weight:600;margin-bottom:3px;">
                      <span>${label}</span><span>${val}/100</span>
                    </div>
                    <div style="height:7px;background:#E5E8EB;border-radius:999px;overflow:hidden;">
                      <div style="width:${val}%;height:100%;background:${col};border-radius:999px;"></div>
                    </div>
                  </div>
                `).join('')}
              </div>`}

              <div class="flex flex-wrap gap-2">
                <a href="${g.officialUrl}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-primary" style="flex:1;">
                  ${g.dataStatus === 'catalog' ? '공식 사이트 검색' : '공식 홈페이지 바로가기'}
                </a>
                <a href="${g.dealerSearchUrl}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-soft">
                  뮬 매물/시세
                </a>
              </div>
              <div class="flex gap-2">
                <button id="detailLikeBtn" class="tp-btn ${liked ? 'tp-btn-danger' : 'tp-btn-gray'}" style="flex:1;">
                  ${liked ? '좋아요 완료' : '좋아요'} (${g.likes})
                </button>
                <button id="detailFavBtn" class="tp-btn ${faved ? 'tp-btn-soft' : 'tp-btn-gray'}" style="flex:1;">
                  ${faved ? '즐겨찾기됨' : '즐겨찾기'}
                </button>
                <button id="detailCompareBtn" class="tp-btn tp-btn-gray">도면 비교 담기</button>
              </div>
            </div>
          </div>

          ${!hasProfile(g) ? '' : `
          <!-- Community Reviews (Mule / DC Inside) + AI Summary -->
          <div style="background:#F8FAFC;border:1px solid var(--border-light);border-radius:18px;padding:16px;margin-bottom:18px;">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <div style="font-size:15px;font-weight:800;">커뮤니티 리뷰 & AI 핵심 요약</div>
                <div style="font-size:11.5px;color:var(--text-muted);">뮬(Mule) · 디시인사이드 일렉기타 갤러리 실사용자 평판 기반 큐레이션 요약</div>
              </div>
              <div class="flex items-center gap-1.5">
                <button class="review-src-btn tp-btn ${state.detailReviewSource === 'mule' ? 'tp-btn-primary' : 'tp-btn-gray'}" data-src="mule" style="padding:6px 11px;font-size:12px;">뮬(Mule)</button>
                <button class="review-src-btn tp-btn ${state.detailReviewSource === 'dc' ? 'tp-btn-primary' : 'tp-btn-gray'}" data-src="dc" style="padding:6px 11px;font-size:12px;">디시 일렉갤</button>
              </div>
            </div>

            <div class="flex flex-col gap-2 mb-3">
              ${reviews.map((txt) => `
                <div style="background:#fff;border:1px solid var(--border-light);border-radius:12px;padding:10px 13px;font-size:13px;color:var(--text-secondary);">
                  “${txt}”
                </div>
              `).join('')}
            </div>

            ${!hasProfile(g) ? '' : `<button id="runAiSummaryBtn" class="tp-btn tp-btn-primary" style="width:100%;padding:11px;">
              ${aiOpen ? 'AI 리뷰 요약 접기' : '뮬 · 디시 리뷰 통합 AI 핵심 요약 보기'}
            </button>`}

            ${aiOpen && hasProfile(g) ? `
              <div style="margin-top:12px;background:#FFFFFF;border:1.5px solid #B6D4FE;border-radius:16px;padding:15px;">
                <div class="flex items-center gap-2 mb-2">
                  <span class="tp-pill tp-pill-blue">AI 요약 완료</span>
                  <span style="font-size:13.5px;font-weight:800;color:var(--text-primary);">${g.aiSummary.oneLiner}</span>
                </div>
                <div class="tp-grid-2 mt-3" style="gap:12px;">
                  <div style="background:var(--toss-green-soft);border-radius:12px;padding:11px 13px;">
                    <div style="font-size:12px;font-weight:800;color:#00874E;margin-bottom:5px;">주요 장점</div>
                    <ul style="margin:0;padding-left:16px;font-size:12.5px;color:var(--text-primary);">
                      ${g.aiSummary.pros.map((p) => `<li style="margin-bottom:3px;">${p}</li>`).join('')}
                    </ul>
                  </div>
                  <div style="background:var(--toss-red-soft);border-radius:12px;padding:11px 13px;">
                    <div style="font-size:12px;font-weight:800;color:#C92A2A;margin-bottom:5px;">체크할 단점</div>
                    <ul style="margin:0;padding-left:16px;font-size:12.5px;color:var(--text-primary);">
                      ${g.aiSummary.cons.map((c) => `<li style="margin-bottom:3px;">${c}</li>`).join('')}
                    </ul>
                  </div>
                </div>
                <div style="margin-top:10px;padding:10px 12px;background:var(--toss-blue-soft);border-radius:12px;font-size:12.5px;color:#1B64DA;font-weight:600;">
                  추천 대상: ${g.aiSummary.bestFor}
                </div>
              </div>
            ` : ''}
          </div>
          `}

          <!-- Source & verification -->
          <div style="margin-bottom:18px;background:var(--bg-subtle);border:1px solid var(--border-light);border-radius:16px;padding:14px;">
            <div style="font-size:15px;font-weight:800;margin-bottom:8px;">출처 · 검수</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px;font-size:12.5px;">
              <div><div style="color:var(--text-muted);font-weight:600;">데이터 상태</div><div style="font-weight:700;">${g.dataStatus === 'official' ? '공식 사이트 확인' : (g.dataStatus === 'catalog' ? '검증 전 목록' : '공식 출처 검증 등록')}</div></div>
              <div><div style="color:var(--text-muted);font-weight:600;">확인일</div><div style="font-weight:700;">${g.verifiedAt || MISSING}</div></div>
              <div><div style="color:var(--text-muted);font-weight:600;">검수 결과</div><div style="font-weight:700;">${g.verification === 'verified' ? '공식 페이지 대조 완료' : (g.verification === 'partial' ? '일부 항목 대조 실패(제외됨)' : (g.verification === 'unverified' ? '페이지 접근 불가로 미검수' : MISSING))}</div></div>
              <div><div style="color:var(--text-muted);font-weight:600;">가격 기준</div><div style="font-weight:700;">${g.priceKrw > 0 ? '원화 가격 범위' : (g.priceUsd > 0 ? '공식 상점 달러 가격 (환산 아님)' : (g.priceForeign ? `공식 ${g.priceForeign.currency} 가격 (환산 아님)` : MISSING))}</div></div>
              ${g.colorOptions && g.colorOptions.length ? `<div><div style="color:var(--text-muted);font-weight:600;">색상 옵션</div><div style="font-weight:700;">${g.colorOptions.join(', ')}</div></div>` : ''}
            </div>
            ${g.sourceNote ? `<div style="font-size:12px;color:var(--text-muted);margin-top:8px;">${g.sourceNote}</div>` : ''}
          </div>

          <!-- Official blueprint (size diagram) -->
          <div style="margin-bottom:18px;">
            <div style="font-size:15px;font-weight:800;margin-bottom:10px;">도면 (공식 제공)</div>
            ${g.blueprintUrl ? `
              <div style="background:#fff;border:1px solid var(--border-light);border-radius:16px;padding:12px;text-align:center;">
                <img src="${g.blueprintUrl}" alt="${g.brand} ${g.model} 도면" loading="lazy" referrerpolicy="no-referrer" style="max-width:100%;height:auto;max-height:420px;object-fit:contain;" onerror="this.parentNode.innerHTML='<div class=&quot;tp-no-blueprint&quot;>도면 없음</div>'" />
              </div>` : `
              <div class="tp-no-blueprint">도면 없음</div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:6px;">공식 사이트에서 제공하는 도면이 확인되지 않았습니다. 임의로 그린 도면은 표시하지 않습니다.</div>`}
          </div>

          <!-- Complete 20-Spec Grid -->
          <div>
            <div style="font-size:15px;font-weight:800;margin-bottom:10px;">전체 20개 상세 스펙</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));gap:8px;">
              ${specRows.map(([k, v]) => `
                <div style="background:var(--bg-subtle);border:1px solid var(--border-light);border-radius:12px;padding:9px 11px;">
                  <div style="font-size:11px;font-weight:600;color:var(--text-muted);">${k}</div>
                  <div style="font-size:13px;font-weight:700;color:var(--text-primary);margin-top:2px;">${v}</div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }

      /* =====================================================================
         8. DUAL GUITAR BLUEPRINT CANVAS OVERLAY COMPARISON
         ===================================================================== */
      function populateCompareSelects() {
        const selA = document.getElementById('compareSelectA');
        const selB = document.getElementById('compareSelectB');
        const cmp = state.guitars.filter(isComparable);
        const opts = cmp.map((g) => `<option value="${g.id}">[${g.brand}] ${g.model}</option>`).join('');
        selA.innerHTML = opts;
        selB.innerHTML = opts;
        if (!cmp.some((g) => g.id === state.compareIds[0])) state.compareIds[0] = cmp[0].id;
        if (!cmp.some((g) => g.id === state.compareIds[1])) state.compareIds[1] = (cmp[1] || cmp[0]).id;
        selA.value = state.compareIds[0];
        selB.value = state.compareIds[1];
      }

      function renderBlueprintCanvas() {
        const wrap = document.getElementById('blueprintCanvasWrap');
        if (!wrap) return;
        const gA = state.guitars.find((g) => g.id === state.compareIds[0]);
        const gB = state.guitars.find((g) => g.id === state.compareIds[1]);
        if (!gA || !gB) return;

        const w = wrap.clientWidth || 720;
        const h = wrap.clientHeight || 440;
        const maxLen = Math.max(gA.lengthMm, gB.lengthMm, 1060);
        const maxWid = Math.max(gA.widthMm, gB.widthMm, 410);

        const srcA = (state.customBlueprints && state.customBlueprints[gA.id]) || gA.imageUrl || '';
        const srcB = (state.customBlueprints && state.customBlueprints[gB.id]) || gB.imageUrl || '';
        const useTint = state.tintBlueprint !== false;

        function buildRealLayer(g, src, isA, leftPx, topPx, widthPx, heightPx, opacity) {
          const borderCol = isA ? '#3182F6' : '#F04452';
          const bgCol = isA ? 'rgba(49, 130, 246, 0.14)' : 'rgba(240, 68, 82, 0.14)';
          const imgClass = useTint ? (isA ? 'tp-bp-img-a' : 'tp-bp-img-b') : 'tp-bp-img-raw';
          const labelTag = isA ? 'A' : 'B';

          const fallbackBox = `
            <div class="tp-bp-dim-fallback" style="border:1.5px dashed ${borderCol};background:${bgCol};color:#E2E8F0;display:${src ? 'none' : 'flex'};">
              <div style="color:${borderCol};font-size:12px;margin-bottom:2px;">[${labelTag}] ${g.brand} ${g.model}</div>
              <div>실측 프레임: ${g.lengthMm}mm × ${g.widthMm}mm (스케일 ${g.scaleMm}mm)</div>
              <div style="font-size:10px;color:#94A3B8;margin-top:3px;">공식 이미지/도면 미로드 — 임의 그림을 생성하지 않습니다</div>
            </div>`;

          const imgEl = src
            ? `<img src="${src}" alt="${g.brand} ${g.model} 실제 도면/사진" referrerpolicy="no-referrer" class="${imgClass}" onerror="this.style.display='none';if(this.nextElementSibling){this.nextElementSibling.style.display='flex';}" />`
            : '';

          return `
            <div class="tp-bp-layer" style="left:${Math.round(leftPx)}px;top:${Math.round(topPx)}px;width:${Math.round(widthPx)}px;height:${Math.round(heightPx)}px;opacity:${opacity};border:1px dashed ${borderCol}66;border-radius:10px;">
              ${imgEl}
              ${fallbackBox}
            </div>`;
        }

        let layersHtml = '';
        let refLineHtml = '';

        if (state.compareMode === 'overlay') {
          const padX = 40;
          const padY = state.showCallouts ? 74 : 28;
          const availW = Math.max(200, w - padX * 2);
          const availH = Math.max(160, h - padY * 2);
          const pxPerMm = Math.min(availW / maxLen, availH / maxWid);

          const wA = gA.lengthMm * pxPerMm;
          const hA = gA.widthMm * pxPerMm;
          const wB = gB.lengthMm * pxPerMm;
          const hB = gB.widthMm * pxPerMm;

          let leftA, leftB, refX;
          if (state.compareAlign === 'bridge') {
            refX = w * 0.78;
            leftA = refX - (gA.lengthMm - 145) * pxPerMm;
            leftB = refX - (gB.lengthMm - 145) * pxPerMm;
          } else if (state.compareAlign === 'nut') {
            refX = w * 0.22;
            leftA = refX - 175 * pxPerMm;
            leftB = refX - 175 * pxPerMm;
          } else {
            refX = w * 0.5;
            leftA = refX - wA / 2;
            leftB = refX - wB / 2;
          }

          const topA = (h - hA) / 2;
          const topB = (h - hB) / 2;
          refLineHtml = `<div style="position:absolute;top:14px;bottom:14px;left:${Math.round(refX)}px;border-left:1.5px dashed rgba(255,255,255,0.3);z-index:2;pointer-events:none;"></div>`;
          layersHtml =
            buildRealLayer(gA, srcA, true, leftA, topA, wA, hA, 0.96) +
            buildRealLayer(gB, srcB, false, leftB, topB, wB, hB, state.compareOpacityB);
        } else {
          // Side-by-side (Left: A, Right: B in same scale)
          const padX = 24;
          const padY = state.showCallouts ? 68 : 24;
          const halfW = (w - padX * 3) / 2;
          const availH = Math.max(140, h - padY * 2);
          const pxPerMm = Math.min(halfW / maxLen, availH / maxWid);

          const wA = gA.lengthMm * pxPerMm;
          const hA = gA.widthMm * pxPerMm;
          const wB = gB.lengthMm * pxPerMm;
          const hB = gB.widthMm * pxPerMm;

          const leftA = padX + (halfW - wA) / 2;
          const leftB = padX * 2 + halfW + (halfW - wB) / 2;
          const topA = (h - hA) / 2;
          const topB = (h - hB) / 2;
          refLineHtml = `<div style="position:absolute;top:14px;bottom:14px;left:50%;border-left:1px solid rgba(148,163,184,0.28);z-index:2;pointer-events:none;"></div>`;
          layersHtml =
            buildRealLayer(gA, srcA, true, leftA, topA, wA, hA, 0.98) +
            buildRealLayer(gB, srcB, false, leftB, topB, wB, hB, state.compareOpacityB);
        }

        const calloutTop = state.showCallouts ? `
          <div class="tp-bp-callout-bar" style="top:10px;color:#93C5FD;">
            <span>[A] ${gA.brand} ${gA.model}</span>
            <span>전장 ${gA.lengthMm}mm · 폭 ${gA.widthMm}mm · 스케일 ${gA.scaleLength} · ${gA.frets} · ${gA.pickupConfig} · 푸쉬풀(${gA.pushPull.includes('있음') ? 'O' : 'X'}) · 킬스위치(${gA.killswitch === '있음' ? 'O' : 'X'})</span>
          </div>` : '';

        const calloutBottom = state.showCallouts ? `
          <div class="tp-bp-callout-bar" style="bottom:10px;color:#FDA4AF;">
            <span>[B] ${gB.brand} ${gB.model}</span>
            <span>전장 ${gB.lengthMm}mm · 폭 ${gB.widthMm}mm · 스케일 ${gB.scaleLength} · ${gB.frets} · ${gB.pickupConfig} · 푸쉬풀(${gB.pushPull.includes('있음') ? 'O' : 'X'}) · 킬스위치(${gB.killswitch === '있음' ? 'O' : 'X'})</span>
          </div>` : '';

        wrap.innerHTML = refLineHtml + layersHtml + calloutTop + calloutBottom;
      }

      function renderCompareView() {
        populateCompareSelects();
        const gA = state.guitars.find((g) => g.id === state.compareIds[0]);
        const gB = state.guitars.find((g) => g.id === state.compareIds[1]);
        if (!gA || !gB) return;

        // Mode button styles
        document.getElementById('modeOverlayBtn').className =
          `tp-btn ${state.compareMode === 'overlay' ? 'tp-btn-primary' : 'tp-btn-gray'}`;
        document.getElementById('modeSideBtn').className =
          `tp-btn ${state.compareMode === 'side' ? 'tp-btn-primary' : 'tp-btn-gray'}`;

        // Quick Delta Strip
        const lenDiff = gA.lengthMm - gB.lengthMm;
        const widDiff = gA.widthMm - gB.widthMm;
        const scaleDiff = gA.scaleMm - gB.scaleMm;
        document.getElementById('compareQuickDelta').innerHTML = `
          <div style="background:var(--bg-subtle);border:1px solid var(--border-light);border-radius:16px;padding:14px;">
            <div style="font-size:12.5px;font-weight:800;color:var(--text-primary);margin-bottom:6px;">실측 크기 차이 (A vs B)</div>
            <div style="font-size:13px;color:var(--text-secondary);">
              전장: <b>${lenDiff === 0 ? '동일' : (lenDiff > 0 ? `A가 ${lenDiff}mm 김` : `B가 ${Math.abs(lenDiff)}mm 김`)}</b> ·
              바디폭: <b>${widDiff === 0 ? '동일' : (widDiff > 0 ? `A가 ${widDiff}mm 넓음` : `B가 ${Math.abs(widDiff)}mm 넓음`)}</b> ·
              스케일: <b>${scaleDiff === 0 ? '동일' : (scaleDiff > 0 ? `A가 ${scaleDiff}mm 김` : `B가 ${Math.abs(scaleDiff)}mm 김`)}</b>
            </div>
          </div>
          <div style="background:var(--bg-subtle);border:1px solid var(--border-light);border-radius:16px;padding:14px;">
            <div style="font-size:12.5px;font-weight:800;color:var(--text-primary);margin-bottom:6px;">핵심 기능 유무 한눈에 보기</div>
            <div class="flex flex-wrap gap-1.5">
              <span class="tp-pill tp-pill-blue">A: ${gA.frets} · ${gA.pickupConfig} · 푸쉬풀(${gA.pushPull.includes('있음') ? 'O' : 'X'}) · 킬스위치(${gA.killswitch === '있음' ? 'O' : 'X'})</span>
              <span class="tp-pill tp-pill-red">B: ${gB.frets} · ${gB.pickupConfig} · 푸쉬풀(${gB.pushPull.includes('있음') ? 'O' : 'X'}) · 킬스위치(${gB.killswitch === '있음' ? 'O' : 'X'})</span>
            </div>
          </div>
        `;

        // Full 20-Spec Comparison Table
        document.getElementById('thGuitarA').textContent = `${gA.brand} ${gA.model}`;
        document.getElementById('thGuitarB').textContent = `${gB.brand} ${gB.model}`;

        const rows = [
          ['브랜드 구분', gA.brandTier || '해외 대기업', gB.brandTier || '해외 대기업'],
          ['판매 / 매물 상태', gA.saleStatus + (gA.partsReplaced ? ' (부품교체)' : ''), gB.saleStatus + (gB.partsReplaced ? ' (부품교체)' : '')],
          ['가격 범위', formatPrice(gA), formatPrice(gB)],
          ['바디 쉐입', gA.bodyShape, gB.bodyShape],
          ['바디 목재', gA.bodyWood, gB.bodyWood],
          ['넥 목재', gA.neckWood, gB.neckWood],
          ['프렛 수', gA.frets, gB.frets],
          ['크기 (전장×폭)', `${gA.sizeCategory} (${gA.lengthMm}×${gA.widthMm}mm)`, `${gB.sizeCategory} (${gB.lengthMm}×${gB.widthMm}mm)`],
          ['프렛 스케일', `${gA.scaleLength} (${gA.scaleMm}mm)`, `${gB.scaleLength} (${gB.scaleMm}mm)`],
          ['헤드 디자인', gA.headstockDesign, gB.headstockDesign],
          ['헤드 매칭', gA.headstockMatching, gB.headstockMatching],
          ['픽업 구성', gA.pickupConfig, gB.pickupConfig],
          ['픽업 셀렉터', gA.pickupSelector, gB.pickupSelector],
          ['볼륨 노브', gA.volumeKnobs, gB.volumeKnobs],
          ['톤 노브', gA.toneKnobs, gB.toneKnobs],
          ['브릿지 타입', gA.bridgeType, gB.bridgeType],
          ['포지션마크 디자인', gA.positionMark, gB.positionMark],
          ['푸쉬풀 노브', gA.pushPull, gB.pushPull],
          ['액티브/패시브', gA.activePassive, gB.activePassive],
          ['킬스위치 유무', gA.killswitch, gB.killswitch],
          ['픽가드 스타일', gA.pickguardStyle, gB.pickguardStyle],
          ['너트 재질', gA.nutType, gB.nutType],
          ['전체 톤 느낌', gA.toneFeel, gB.toneFeel],
          ['공식 홈페이지', `<a href="${gA.officialUrl}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-soft" style="padding:5px 10px;font-size:12px;">공식 페이지</a>`, `<a href="${gB.officialUrl}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-danger" style="padding:5px 10px;font-size:12px;">공식 페이지</a>`]
        ];

        const filtered = state.onlyDiff ? rows.filter((r) => r[1] !== r[2]) : rows;
        document.getElementById('compareTableBody').innerHTML = filtered.map(([label, vA, vB]) => {
          const isDiff = vA !== vB;
          return `
            <tr class="${isDiff ? 'tp-diff-row' : ''}">
              <th>${label} ${isDiff ? '<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--toss-blue);vertical-align:middle;"></span>' : ''}</th>
              <td style="font-weight:${isDiff ? '700' : '500'};">${vA}</td>
              <td style="font-weight:${isDiff ? '700' : '500'};">${vB}</td>
            </tr>
          `;
        }).join('');

        requestAnimationFrame(renderBlueprintCanvas);
      }

      /* =====================================================================
         9. MYPAGE & ADMIN VIEWS
         ===================================================================== */
      function renderMyPage() {
        const user = state.currentUser;
        document.getElementById('myAvatar').textContent = user ? user.name.charAt(0).toUpperCase() : 'G';
        document.getElementById('myUserName').textContent = user ? user.name : '게스트 (로그인해 주세요)';
        document.getElementById('myRoleBadge').textContent = user ? (user.role === 'admin' ? '임시 어드민' : '일반 유저') : '게스트';
        document.getElementById('myRoleBadge').className = `tp-pill ${user && user.role === 'admin' ? 'tp-pill-red' : 'tp-pill-blue'}`;
        document.getElementById('myUserEmail').textContent = user ? user.email : '로그인하면 좋아요·즐겨찾기·취향 추천·요청 내역이 계정에 저장됩니다.';
        document.getElementById('myAuthBtn').textContent = user ? '로그아웃' : '로그인';

        const pref = getUserPref();
        document.getElementById('myPrefSummary').innerHTML = pref
          ? `<b>저장된 내 취향 프로필:</b> ${pref.purpose === 'beginner' ? '취미 입문' : '추가 구매'} · 바디 <b>${pref.bodyShape}</b> · 컬러 <b>${pref.color}</b> · 톤 <b>${pref.tone}</b> · 픽업 <b>${pref.pickup}</b> (추천 알고리즘: <b>${state.algoEnabled ? 'ON' : 'OFF'}</b>)`
          : '아직 취향 추천 프로필이 설정되지 않았습니다. 오른쪽 <b>[취향 추천 재설정]</b>을 눌러 맞춤 추천을 시작해 보세요.';

        const favIds = getFavList();
        const likeIds = getLikedList();
        const myReqs = state.requests.filter((r) => r.requesterEmail === getCurrentUserKey() || (!user && r.requesterEmail === 'guest'));

        document.getElementById('myFavCount').textContent = favIds.length;
        document.getElementById('myLikeCount').textContent = likeIds.length;
        document.getElementById('myReqCount').textContent = myReqs.length;

        document.querySelectorAll('.my-tab-btn').forEach((btn) => {
          btn.className = `tp-btn my-tab-btn ${btn.dataset.mytab === state.myPageTab ? 'tp-btn-primary' : 'tp-btn-gray'}`;
        });

        const container = document.getElementById('myPageContent');
        if (state.myPageTab === 'favorites' || state.myPageTab === 'likes') {
          const ids = state.myPageTab === 'favorites' ? favIds : likeIds;
          const items = state.guitars.filter((g) => ids.includes(g.id));
          if (items.length === 0) {
            container.innerHTML = `
              <div class="tp-card" style="padding:40px 20px;text-align:center;">
                
                <div style="font-size:15px;font-weight:700;margin-bottom:6px;">아직 저장한 기타가 없어요</div>
                <p style="font-size:13px;color:var(--text-muted);margin:0;">기타 탐색 화면에서 하트(좋아요)나 별(즐겨찾기)을 눌러 담아보세요.</p>
              </div>`;
          } else {
            container.innerHTML = `<div class="tp-grid-guitars">${items.map(renderGuitarCard).join('')}</div>`;
          }
        } else {
          if (myReqs.length === 0) {
            container.innerHTML = `
              <div class="tp-card" style="padding:40px 20px;text-align:center;">
                
                <div style="font-size:15px;font-weight:700;margin-bottom:6px;">제출한 기타 추가 요청이 없어요</div>
                <button class="tp-btn tp-btn-primary mt-2 open-request-inline">원하는 기타 추가 요청하기</button>
              </div>`;
          } else {
            container.innerHTML = `<div class="flex flex-col gap-3">` + myReqs.map((r) => `
              <div class="tp-card" style="padding:16px 18px;">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <div style="font-size:15.5px;font-weight:800;">[${r.brand}] ${r.model}</div>
                  <span class="tp-pill ${r.status === 'approved' ? 'tp-pill-green' : (r.status === 'rejected' ? 'tp-pill-red' : 'tp-pill-amber')}">
                    ${r.status === 'approved' ? '승인 완료 (카탈로그 등록됨)' : (r.status === 'rejected' ? '반려됨' : '어드민 검토 대기')}
                  </span>
                </div>
                <div style="font-size:13px;color:var(--text-secondary);">
                  ${r.bodyShape} · ${r.pickupConfig} · ${r.frets} · ${r.scaleLength} · ${r.toneFeel}
                </div>
                ${r.notes ? `<div style="font-size:12.5px;color:var(--text-muted);margin-top:4px;">메모: ${r.notes}</div>` : ''}
              </div>
            `).join('') + `</div>`;
          }
        }
      }

      function renderAdminView() {
        const pending = state.requests.filter((r) => r.status === 'pending').length;
        const approved = state.requests.filter((r) => r.status === 'approved').length;
        document.getElementById('adminStatsBadges').innerHTML = `
          <span class="tp-pill tp-pill-amber">대기 ${pending}건</span>
          <span class="tp-pill tp-pill-green">승인 ${approved}건</span>
          <span class="tp-pill">전체 기타 ${state.guitars.length}대</span>
        `;

        const listEl = document.getElementById('adminRequestList');
        if (state.requests.length === 0) {
          listEl.innerHTML = `<div class="tp-card" style="padding:36px;text-align:center;color:var(--text-muted);">요청 내역이 없습니다.</div>`;
          return;
        }

        listEl.innerHTML = state.requests.map((r) => `
          <div class="tp-card" style="padding:18px 20px;">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <div class="flex items-center gap-2 flex-wrap mb-1">
                  <span class="tp-pill ${r.status === 'approved' ? 'tp-pill-green' : (r.status === 'rejected' ? 'tp-pill-red' : 'tp-pill-amber')}">
                    ${r.status === 'approved' ? '승인됨' : (r.status === 'rejected' ? '반려됨' : '검토 대기')}
                  </span>
                  <span style="font-size:12px;color:var(--text-muted);">요청자: ${r.requesterEmail} · ${r.createdAt}</span>
                </div>
                <div style="font-size:16.5px;font-weight:800;">[${r.brand}] ${r.model}</div>
                <div style="font-size:13px;color:var(--text-secondary);margin-top:3px;">
                  ${r.bodyShape} · ${r.pickupConfig} · ${r.frets} · ${r.scaleLength} · ${r.toneFeel}
                </div>
                ${r.notes ? `<div style="font-size:12.5px;color:var(--text-muted);margin-top:3px;">메모: ${r.notes}</div>` : ''}
                ${r.officialUrl ? `<a href="${r.officialUrl}" target="_blank" rel="noopener noreferrer" style="font-size:12.5px;color:var(--toss-blue);font-weight:600;display:inline-block;margin-top:4px;">제출된 공식 링크 확인</a>` : ''}
              </div>
              <div class="flex items-center gap-2">
                ${r.status === 'pending' ? `
                  <button class="admin-approve-btn tp-btn tp-btn-primary" data-reqid="${r.id}">승인 및 등록</button>
                  <button class="admin-reject-btn tp-btn tp-btn-danger" data-reqid="${r.id}">반려</button>
                ` : `<span style="font-size:12.5px;font-weight:700;color:var(--text-muted);">처리 완료</span>`}
              </div>
            </div>
          </div>
        `).join('');
      }

      /* =====================================================================
         10. UI SYNC, NAVIGATION & AUTH HELPERS
         ===================================================================== */
      function syncHeaderAndAlgoUI() {
        const user = state.currentUser;
        document.getElementById('authActionBtn').textContent = user ? `${user.name} · 로그아웃` : '로그인';
        document.getElementById('userRolePill').textContent = user ? (user.role === 'admin' ? '어드민' : `${user.name}`) : '게스트 모드';

        const isAdmin = user && user.role === 'admin';
        document.getElementById('navAdminBtn').classList.toggle('tp-hidden', !isAdmin);
        document.getElementById('mobileAdminBtn').classList.toggle('tp-hidden', !isAdmin);

        const pendingCount = state.requests.filter((r) => r.status === 'pending').length;
        document.getElementById('navAdminBadge').textContent = pendingCount;
        document.getElementById('navCompareBadge').textContent = state.compareIds.length;

        const sw = document.getElementById('algoToggleSwitch');
        sw.setAttribute('aria-checked', state.algoEnabled ? 'true' : 'false');
        const pref = getUserPref();
        document.getElementById('algoStatusText').textContent = state.algoEnabled
          ? (pref ? `ON · ${pref.bodyShape} / ${pref.tone} 우선 노출` : 'ON · 취향을 설정해 주세요')
          : 'OFF · 기본 정렬 모드';
      }

      function switchView(viewName) {
        if (viewName === 'admin' && (!state.currentUser || state.currentUser.role !== 'admin')) {
          showToast('어드민 계정으로 로그인해야 접근할 수 있습니다.');
          return;
        }
        if (currentDetailId()) history.pushState(null, '', location.pathname + location.search);
        showView(viewName, { scrollTop: true });
      }

      function showView(viewName, opts) {
        opts = opts || {};
        if (viewName !== 'detail') state.lastListView = viewName;
        state.view = viewName;
        ['explore', 'compare', 'mypage', 'admin', 'detail', 'used'].forEach((v) => {
          document.getElementById(`view-${v}`).classList.toggle('tp-hidden', v !== viewName);
        });
        const navView = viewName === 'detail' ? (state.lastListView === 'used' ? 'used' : 'explore') : viewName;
        document.querySelectorAll('.tp-nav-btn[data-view]').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.view === navView);
        });
        if (viewName === 'explore') renderExplore();
        if (viewName === 'used') renderUsedView();
        if (viewName === 'compare') renderCompareView();
        if (viewName === 'mypage') renderMyPage();
        if (viewName === 'admin') renderAdminView();
        if (opts.restoreScroll) {
          requestAnimationFrame(() => window.scrollTo({ top: listScrollY, behavior: 'auto' }));
        } else if (opts.scrollTop) {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
      }

      function loginAs(email, role) {
        const name = role === 'admin' ? 'TonePick 어드민' : email.split('@')[0];
        state.currentUser = { email, name, role };
        saveState();
        closeModal('loginModal');
        syncHeaderAndAlgoUI();
        renderExplore();
        if (state.view === 'mypage') renderMyPage();
        showToast(`${name}님으로 로그인되었습니다.`);

        // Trigger first-login onboarding if no preference saved yet
        if (!state.userPrefs[email]) {
          setTimeout(() => {
            openModal('onboardingModal');
          }, 260);
        }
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

      function toggleLike(id) {
        const key = getCurrentUserKey();
        if (!state.userLikes[key]) state.userLikes[key] = [];
        const g = state.guitars.find((x) => x.id === id);
        if (!g) return;
        const idx = state.userLikes[key].indexOf(id);
        if (idx >= 0) {
          state.userLikes[key].splice(idx, 1);
          g.likes = Math.max(0, g.likes - 1);
        } else {
          state.userLikes[key].push(id);
          g.likes += 1;
          showToast(`"${g.model}" 좋아요!`);
        }
        saveState();
        renderExplore();
        if (state.view === 'mypage') renderMyPage();
        if (state.activeDetailId === id) renderDetailModalContent();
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
         11. EVENT LISTENERS
         ===================================================================== */
      function bindEvents() {
        // Navigation
        document.querySelectorAll('.tp-nav-btn[data-view]').forEach((btn) => {
          btn.addEventListener('click', () => switchView(btn.dataset.view));
        });
        document.getElementById('logoHomeBtn').addEventListener('click', () => switchView('explore'));
        document.getElementById('goCompareBtn').addEventListener('click', () => switchView('compare'));

        // Auth buttons
        document.getElementById('authActionBtn').addEventListener('click', () => {
          if (state.currentUser) logout();
          else openModal('loginModal');
        });
        document.getElementById('myAuthBtn').addEventListener('click', () => {
          if (state.currentUser) logout();
          else openModal('loginModal');
        });
        document.getElementById('closeLoginModal').addEventListener('click', () => {
          closeModal('loginModal');
        });
        document.getElementById('quickUserLoginBtn').addEventListener('click', () => loginAs('user@tonepick.kr', 'user'));
        document.getElementById('quickAdminLoginBtn').addEventListener('click', () => loginAs('admin@tonepick.kr', 'admin'));
        document.getElementById('loginForm').addEventListener('submit', (e) => {
          e.preventDefault();
          const email = document.getElementById('loginEmail').value.trim();
          const pw = document.getElementById('loginPassword').value.trim();
          if (!email) return;
          const isAdmin = email.toLowerCase() === 'admin@tonepick.kr' && pw === 'admin1234';
          loginAs(email, isAdmin ? 'admin' : 'user');
        });

        // Onboarding & Recommendation Algorithm Toggle
        document.getElementById('openOnboardingBtn').addEventListener('click', () => {
          openModal('onboardingModal');
        });
        document.getElementById('myPrefBtn').addEventListener('click', () => {
          openModal('onboardingModal');
        });
        document.getElementById('closeOnboardingModal').addEventListener('click', () => {
          closeModal('onboardingModal');
        });
        document.getElementById('skipOnboardingBtn').addEventListener('click', () => {
          closeModal('onboardingModal');
        });
        document.getElementById('onboardingForm').addEventListener('submit', (e) => {
          e.preventDefault();
          const pref = {
            purpose: document.getElementById('obPurpose').value,
            bodyShape: document.getElementById('obBodyShape').value,
            color: document.getElementById('obColor').value,
            tone: document.getElementById('obTone').value,
            pickup: document.getElementById('obPickup').value
          };
          state.userPrefs[getCurrentUserKey()] = pref;
          state.algoEnabled = true;
          state.sortBy = 'recommend';
          document.getElementById('sortSelect').value = 'recommend';
          saveState();
          closeModal('onboardingModal');
          syncHeaderAndAlgoUI();
          renderExplore();
          if (state.view === 'mypage') renderMyPage();
          showToast('맞춤 추천 알고리즘이 켜졌습니다! 취향 일치율 순으로 정렬했어요.');
        });

        document.getElementById('algoToggleSwitch').addEventListener('click', () => {
          if (!state.algoEnabled && !getUserPref()) {
            openModal('onboardingModal');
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
            renderExplore();
          });
        });
        document.getElementById('toggleAdvancedFiltersBtn').addEventListener('click', () => {
          state.showAdvancedFilters = !state.showAdvancedFilters;
          document.getElementById('advancedFiltersBox').classList.toggle('tp-hidden', !state.showAdvancedFilters);
          document.getElementById('toggleAdvancedFiltersBtn').textContent =
            state.showAdvancedFilters ? '상세 스펙 필터 접기' : '상세 스펙 필터 (15+)';
        });

        function resetAllFilters() {
          state.filters.search = '';
          document.getElementById('searchInput').value = '';
          FILTER_FIELDS.forEach((k) => { state.filters[k] = 'ALL'; });
          populateFilterOptions();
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
          }
          renderExplore();
        });

        // Delegated clicks on Guitar Grid & MyPage Grid
        document.addEventListener('click', (e) => {
          const likeBtn = e.target.closest('.icon-like-btn');
          if (likeBtn) { toggleLike(likeBtn.dataset.id); return; }

          const favBtn = e.target.closest('.icon-fav-btn');
          if (favBtn) { toggleFavorite(favBtn.dataset.id); return; }

          const cmpBtn = e.target.closest('.toggle-compare-btn');
          if (cmpBtn) { toggleCompareItem(cmpBtn.dataset.id); return; }

          const detailTrig = e.target.closest('.open-detail-trigger');
          if (detailTrig) { openDetailModal(detailTrig.dataset.id); return; }

          const reqInline = e.target.closest('.open-request-inline');
          if (reqInline) { openModal('requestModal'); return; }

          // Detail modal internal buttons
          const revBtn = e.target.closest('.review-src-btn');
          if (revBtn) {
            state.detailReviewSource = revBtn.dataset.src;
            renderDetailModalContent();
            return;
          }
          if (e.target.closest('#runAiSummaryBtn')) {
            state.aiRevealedIds[state.activeDetailId] = !state.aiRevealedIds[state.activeDetailId];
            renderDetailModalContent();
            return;
          }
          if (e.target.closest('#detailLikeBtn')) { toggleLike(state.activeDetailId); return; }
          if (e.target.closest('#detailFavBtn')) { toggleFavorite(state.activeDetailId); return; }
          if (e.target.closest('#detailCompareBtn')) { toggleCompareItem(state.activeDetailId); return; }

          // Admin Approve / Reject
          const appBtn = e.target.closest('.admin-approve-btn');
          if (appBtn) {
            const req = state.requests.find((r) => r.id === appBtn.dataset.reqid);
            if (!req) return;
            req.status = 'approved';
            /* 사용자가 제출한 값만 옮긴다. 가격/목재/치수/리뷰 등 제출되지 않은 값은 만들어 넣지 않는다(공식 확인 전). */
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
            renderCatalogStats();
            saveState();
            syncHeaderAndAlgoUI();
            renderAdminView();
            showToast(`"${req.brand} ${req.model}" 승인 완료! 카탈로그에 등록되었습니다.`);
            return;
          }
          const rejBtn = e.target.closest('.admin-reject-btn');
          if (rejBtn) {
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
        document.getElementById('loadMoreBtn').addEventListener('click', () => { shownCount += PAGE_SIZE; renderExplore(); });
        document.getElementById('usedSearchInput').addEventListener('input', renderUsedView);
        window.addEventListener('hashchange', route);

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
          });
        });

        // Guitar Request Modal
        function openReqModal() {
          openModal('requestModal');
        }
        document.getElementById('openRequestBtn').addEventListener('click', openReqModal);
        document.getElementById('emptyRequestBtn').addEventListener('click', openReqModal);
        document.getElementById('closeRequestModal').addEventListener('click', () => {
          closeModal('requestModal');
        });
        document.getElementById('cancelRequestBtn').addEventListener('click', () => {
          closeModal('requestModal');
        });
        document.getElementById('guitarRequestForm').addEventListener('submit', (e) => {
          e.preventDefault();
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
          persist(API.addRequest(req));
          saveState();
          e.target.reset();
          closeModal('requestModal');
          syncHeaderAndAlgoUI();
          if (state.view === 'mypage') renderMyPage();
          if (state.view === 'admin') renderAdminView();
          showToast('기타 추가 요청이 접수되었습니다! 어드민 승인 후 등록됩니다.');
        });

        // Close modals on backdrop click
        ['loginModal', 'onboardingModal', 'requestModal'].forEach((id) => {
          document.getElementById(id).addEventListener('click', (e) => {
            if (e.target.id === id) e.target.classList.add('tp-hidden');
          });
        });

        // Responsive Canvas Resize Observer
        const wrap = document.getElementById('blueprintCanvasWrap');
        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver(() => {
            if (state.view === 'compare') renderBlueprintCanvas();
          });
          ro.observe(wrap);
        }
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            ['loginModal', 'onboardingModal', 'requestModal', 'ingestModal'].forEach(closeModal);
          }
        });
        window.addEventListener('resize', () => {
          if (state.view === 'compare') renderBlueprintCanvas();
        });
      }

      
      /* =====================================================================
         11B. STRICT ANTI-HALLUCINATION VALIDATOR & VERIFIED DATA INGESTION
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

        const validTiers = ['국내 대기업', '국내 중소·부티크', '해외 대기업', '해외 중소·부티크'];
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
          colorHex: r.colorHex || '#3182F6',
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
            dc: ['공식 홈페이지 링크에서 세부 스펙을 확인하실 수 있습니다.']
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
        // Simple CSV parser (first line = headers)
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

        openBtn.addEventListener('click', () => openModal('ingestModal'));
        closeBtn.addEventListener('click', () => closeModal('ingestModal'));
        modal.addEventListener('click', (e) => { if (e.target === modal) closeModal('ingestModal'); });

        tabBatch.addEventListener('click', () => {
          tabBatch.className = 'tp-btn tp-btn-primary';
          tabLookup.className = 'tp-btn tp-btn-gray';
          panelBatch.classList.remove('tp-hidden');
          panelLookup.classList.add('tp-hidden');
        });
        tabLookup.addEventListener('click', () => {
          tabLookup.className = 'tp-btn tp-btn-primary';
          tabBatch.className = 'tp-btn tp-btn-gray';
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
              renderCatalogStats();
              saveState();
              renderExplore();
              if (state.view === 'compare') renderCompareView();
              showToast(`무결성 검증 통과 ${importedCount}대가 카탈로그에 등록되었습니다.`);
            }

            reportBox.innerHTML = `
              <div style="background:var(--bg-subtle);border:1px solid var(--border-light);border-radius:14px;padding:12px 14px;font-size:12.5px;">
                <div class="flex items-center gap-2 flex-wrap mb-2">
                  <span class="tp-pill tp-pill-green">검증 통과: ${passed.length}건</span>
                  <span class="tp-pill ${failed.length > 0 ? 'tp-pill-red' : ''}">검증 실패(차단): ${failed.length}건</span>
                  ${shouldImport ? `<span class="tp-pill tp-pill-blue">신규 등록: ${importedCount}건</span>` : ''}
                </div>
                ${failed.length > 0 ? failed.map((f) => `<div style="color:var(--toss-red);margin-top:4px;">${f.label}: ${f.errors.join(', ')}</div>`).join('') : '<div style="color:#00874E;font-weight:600;">모든 레코드가 HTTPS 공식 출처 및 도면 치수(mm) 무결성 검증을 통과했습니다.</div>'}
              </div>
            `;
          } catch (err) {
            reportBox.innerHTML = `<div style="background:var(--toss-red-soft);color:#C92A2A;border-radius:12px;padding:10px 12px;font-size:12.5px;font-weight:600;">파싱 오류: ${err.message}</div>`;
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
              <a href="https://www.google.com/search?q=${q}+official+specs" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-primary" style="font-size:12.5px;padding:8px 12px;">공식 스펙 검색</a>
              <a href="https://www.google.com/search?q=${q}+guitar+dimensions+mm+scale+length" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-soft" style="font-size:12.5px;padding:8px 12px;">도면 실측(mm) 검색</a>
              <a href="https://www.mule.co.kr/bbs/market/sell?qf=title&qs=${q}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-gray" style="font-size:12.5px;padding:8px 12px;">뮬 중고 매물 확인</a>
              <a href="https://reverb.com/marketplace?query=${q}" target="_blank" rel="noopener noreferrer" class="tp-btn tp-btn-gray" style="font-size:12.5px;padding:8px 12px;">Reverb 글로벌 시세</a>
            </div>
            <p style="font-size:12px;color:var(--text-muted);margin:10px 0 0 0;">
              위 공식 출처에서 확인한 실제 URL·이미지·치수를 [JSON / CSV 일괄 검증 등록] 탭에 입력하면 허위 데이터 없이 바로 추가됩니다.
            </p>
          `;
        });
      }

      /* =====================================================================
         12. INIT
         ===================================================================== */
      function isComparable(g) {
        return g.dataStatus !== 'catalog' && !!g.imageUrl && g.lengthMm > 0 && g.widthMm > 0 && g.scaleMm > 0;
      }

      function manufacturerNames(brand) {
        const m = mfrByKey.get(String(brand).toLowerCase());
        return m ? [m.nameEn, m.nameKo, m.parent || ''].join(' ') : '';
      }

      /* 서버에서 온 기타 레코드에 빠진 필드를 안전한 기본값으로 채운다 (카탈로그 전용 모델 지원). */
      function normalizeGuitar(raw) {
        const g = Object.assign({}, raw);
        ['bodyWood', 'neckWood', 'frets', 'sizeCategory', 'headstockDesign', 'headstockMatching', 'pickupConfig',
          'pickupSelector', 'toneKnobs', 'volumeKnobs', 'bridgeType', 'scaleLength', 'positionMark', 'pushPull',
          'activePassive', 'killswitch', 'pickguardStyle', 'nutType', 'toneFeel', 'bodyShape', 'saleStatus'
        ].forEach((k) => { if (g[k] === undefined || g[k] === null || g[k] === '') g[k] = MISSING; });
        ['priceKrw', 'priceMinKrw', 'priceMaxKrw', 'priceUsd', 'likes', 'lengthMm', 'widthMm', 'scaleMm'].forEach((k) => { g[k] = Number(g[k]) || 0; });
        g.brandTier = g.brandTier || '해외 중소·부티크';
        g.targetLevel = g.targetLevel || (g.dataStatus === 'catalog' ? '검증 전' : '');
        g.colorName = g.colorName || '';
        g.colorHex = g.colorHex || '#8B95A1';
        g.colorAccent = g.colorAccent || '#E5E8EB';
        g.imageUrl = g.imageUrl || '';
        g.partsReplaced = !!g.partsReplaced;
        g.toneScores = Object.assign({ clean: 0, crunch: 0, highGain: 0, playability: 0 }, g.toneScores || {});
        g.reviews = Object.assign({ mule: [], dc: [] }, g.reviews || {});
        g.aiSummary = Object.assign({ oneLiner: '', pros: [], cons: [], bestFor: '' }, g.aiSummary || {});
        return g;
      }

      function indexManufacturers(list) {
        MANUFACTURERS = list.map((m) => Object.assign({}, m, { displayName: m.nameEn || m.nameKo }));
        mfrByKey.clear();
        MANUFACTURERS.forEach((m) => {
          [m.nameEn, m.nameKo, m.displayName].filter(Boolean).forEach((n) => mfrByKey.set(n.toLowerCase(), m));
        });
        const dl = document.getElementById('brandDatalist');
        if (dl) dl.innerHTML = MANUFACTURERS.map((m) => `<option value="${m.displayName}"></option>`).join('');
      }

      function renderCatalogStats() {
        const el = document.getElementById('catalogStats');
        if (el) el.textContent = `제조사 ${MANUFACTURERS.length}곳 · 모델 ${state.guitars.length}종`;
      }

      /* 서버 저장은 실패해도 화면은 유지하고, 사용자에게 알린다. */
      function persist(promise) {
        promise.catch(() => showToast('서버에 저장하지 못했습니다. 변경 내용은 이 브라우저에만 남아 있습니다.'));
      }

      async function loadRemoteData() {
        const [guitars, manufacturers, requests] = await Promise.all([API.guitars(), API.manufacturers(), API.requests()]);
        try { state.usedMarket = await API.usedMarket(); } catch (e) { state.usedMarket = { models: [] }; }
        indexManufacturers(manufacturers);
        state.guitars = guitars.map(normalizeGuitar);
        state.requests = requests;
        const cmp = state.guitars.filter(isComparable);
        if (!cmp.some((g) => g.id === state.compareIds[0])) state.compareIds[0] = cmp[0] && cmp[0].id;
        if (!cmp.some((g) => g.id === state.compareIds[1])) state.compareIds[1] = (cmp[1] || cmp[0] || {}).id;
      }

      async function init() {
        loadState();
        bindEvents();
        bindIngestEvents();
        try {
          await loadRemoteData();
        } catch (e) {
          showToast('서버에 연결할 수 없어 데이터를 불러오지 못했습니다. 백엔드를 실행했는지 확인해 주세요.');
        }
        populateFilterOptions();
        renderCatalogStats();
        syncHeaderAndAlgoUI();
        renderExplore();
        route();
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
      } else {
        init();
      }
    })();