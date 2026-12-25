/* =========================================================================
   TonePick i18n
   1) 언어 선택: 한국어 / English / 日本語 / 中文  (헤더의 선택기 + 한/EN 토글)
   2) 한영 자판 변환: 검색어를 한글<->영문 자판 상태로 서로 바꿔 검색  (rkxk -> 기타, 기타 -> rkxk)

   번역 방식: 화면에 그려진 한글 원문을 사전(DICT)에서 찾아 바꾼다. 앱 코드는 한글 원문을 그대로 쓰고,
   MutationObserver 가 동적으로 그려지는 화면도 번역한다. 사전에 없는 문장(커뮤니티 리뷰 등)은 원문 유지.
   사전 데이터는 js/i18n-dict.js (window.TP_I18N_DICT) 에 있다.
   ========================================================================= */
(function () {
  'use strict';

  var LANGS = [
    { code: 'ko', label: '한국어' },
    { code: 'en', label: 'English' },
    { code: 'ja', label: '日本語' },
    { code: 'zh', label: '中文' }
  ];
  var STORAGE_KEY = 'tonepick_lang';
  var IDX = { en: 1, ja: 2, zh: 3 };

  var RAW = window.TP_I18N_DICT || [];
  var DICT = Object.create(null);
  var SUBS = [];
  RAW.forEach(function (line) {
    var p = line.split(' || ');
    if (p.length !== 4) return;
    DICT[p[0].trim()] = p.map(function (s) { return s.trim(); });
    if (/[가-힣]/.test(p[0]) && p[0].trim().length >= 3) SUBS.push(p[0].trim());
  });
  SUBS.sort(function (a, b) { return b.length - a.length; });

  /* 값이 끼어드는 동적 문장: [정규식, {en, ja, zh}] — $1.. 는 캡처 그룹 */
  var PATTERNS = [
    [/^실측 (\d+)mm × (\d+)mm · 스케일 (.+)$/, { en: 'Measured $1mm × $2mm · scale $3', ja: '実測 $1mm × $2mm · スケール $3', zh: '实测 $1mm × $2mm · 品位 $3' }],
    [/^([\d,]+)원 ~ ([\d,]+)원$/, { en: 'KRW $1 ~ $2', ja: '$1ウォン ~ $2ウォン', zh: '$1 ~ $2 韩元' }],
    [/^공식 ([A-Z]{3}) 가격 \(환산 아님\)$/, { en: 'Official $1 price (not converted)', ja: '公式$1価格(換算なし)', zh: '官方$1价格(未换算)' }],
    [/^더 보기 \(남은 (\d+)대\)$/, { en: 'Show more ($1 left)', ja: 'もっと見る(残り$1本)', zh: '查看更多(还剩$1把)' }],
    [/^(\d+)개 모델$/, { en: '$1 models', ja: '$1モデル', zh: '$1 款' }],
    [/^(\d+)대$/, { en: '$1 guitars', ja: '$1本', zh: '$1把' }],
    [/^(\d+)% 일치$/, { en: '$1% match', ja: '$1% 一致', zh: '匹配 $1%' }],
    [/^도면 ([AB])$/, { en: 'Blueprint $1', ja: '図面$1', zh: '图纸$1' }],
    [/^"(.+)" 좋아요$/, { en: 'Liked "$1"', ja: '"$1" にいいねしました', zh: '已点赞 "$1"' }],
    [/^"(.+)" 즐겨찾기에 저장되었습니다\.$/, { en: '"$1" saved to favorites.', ja: '"$1" をお気に入りに保存しました。', zh: '"$1" 已收藏。' }],
    [/^(.+)님으로 로그인되었습니다\.$/, { en: 'Logged in as $1.', ja: '$1 さんとしてログインしました。', zh: '已以 $1 登录。' }],
    [/^(.+) · 로그아웃$/, { en: '$1 · Log out', ja: '$1 · ログアウト', zh: '$1 · 退出登录' }],
    [/^검색: "(.*)"$/, { en: 'Search: "$1"', ja: '検索: "$1"', zh: '搜索: "$1"' }],
    [/^선택됨: (.+)$/, { en: 'Selected: $1', ja: '選択中: $1', zh: '已选择: $1' }],
    [/^"(.+)" 모델이 도면 비교 B 슬롯에 담겼습니다\.$/, { en: '"$1" was added to blueprint compare slot B.', ja: '"$1" を図面比較のBスロットに追加しました。', zh: '"$1" 已加入图纸对比B位。' }],
    [/^"(.+)" 승인 완료\. 카탈로그에 등록되었습니다\.$/, { en: '"$1" approved and added to the catalog.', ja: '"$1" を承認し、カタログに登録しました。', zh: '"$1" 已批准并加入目录。' }],
    [/^무결성 검증 통과 (\d+)대가 카탈로그에 등록되었습니다\.$/, { en: '$1 guitars passed integrity checks and were added.', ja: '整合性検証を通過した$1本をカタログに登録しました。', zh: '$1 把通过完整性验证的吉他已加入目录。' }],
    [/^신규 등록: (\d+)건$/, { en: 'Newly added: $1', ja: '新規登録: $1件', zh: '新增: $1 条' }],
    [/^"(.+)" 파일을 불러왔습니다\. 무결성 검증을 실행하세요\.$/, { en: 'Loaded "$1". Run the integrity check.', ja: '"$1" を読み込みました。整合性検証を実行してください。', zh: '已加载 "$1",请运行完整性验证。' }],
    [/^현재 (\d+)대 검증 카탈로그 JSON을 내보냈습니다\.$/, { en: 'Exported the verified catalog JSON ($1 guitars).', ja: '検証済みカタログJSON($1本)をエクスポートしました。', zh: '已导出验证目录JSON($1 把)。' }],
    [/^A가 (-?\d+)mm 김$/, { en: 'A is $1mm longer', ja: 'Aが$1mm長い', zh: 'A 长 $1mm' }],
    [/^B가 (-?\d+)mm 김$/, { en: 'B is $1mm longer', ja: 'Bが$1mm長い', zh: 'B 长 $1mm' }],
    [/^A가 (-?\d+)mm 넓음$/, { en: 'A is $1mm wider', ja: 'Aが$1mm広い', zh: 'A 宽 $1mm' }],
    [/^B가 (-?\d+)mm 넓음$/, { en: 'B is $1mm wider', ja: 'Bが$1mm広い', zh: 'B 宽 $1mm' }],
    [/^(.+) \(등록 기타 없음\)$/, { en: '$1 (no guitars listed)', ja: '$1(登録ギターなし)', zh: '$1(暂无登记吉他)' }],
    [/^(.+) \((\d+)개 모델\)$/, { en: '$1 ($2 models)', ja: '$1($2モデル)', zh: '$1($2 款)' }],
    [/^제조사 (\d+)곳 · 모델 (\d+)종$/, { en: '$1 manufacturers · $2 models', ja: 'メーカー$1社・$2モデル', zh: '$1 家制造商 · $2 款型号' }],
    [/^리뷰 (\d+)건$/, { en: '$1 reviews', ja: 'レビュー$1件', zh: '$1 条评论' }],
    [/^· 리뷰 (\d+)건$/, { en: '· $1 reviews', ja: '・レビュー$1件', zh: '· $1 条评论' }],
    [/^총 (\d+)건 리뷰 기반$/, { en: 'Based on $1 reviews', ja: '全$1件のレビューに基づく', zh: '基于 $1 条评论' }],
    [/^총 (\d+)건 리뷰 기반 · 확인일 (.+)$/, { en: 'Based on $1 reviews · Verified $2', ja: '全$1件のレビューに基づく・確認日 $2', zh: '基于 $1 条评论 · 确认日期 $2' }],
    [/^공개 출처 기반 요약 · 확인일 (.+)$/, { en: 'Summary from public sources · Verified $1', ja: '公開出典に基づく要約・確認日 $1', zh: '基于公开来源的摘要 · 确认日期 $1' }],
    [/^가격 (\d+)$/, { en: 'Priced $1', ja: '価格 $1', zh: '有价 $1' }],
    [/^리뷰 (\d+)$/, { en: 'Reviews $1', ja: 'レビュー $1', zh: '评论 $1' }],
    [/^(.+) 상세 보기$/, { en: 'View details for $1', ja: '$1 の詳細を見る', zh: '查看 $1 详情' }],
    [/^(.+) 좋아요$/, { en: 'Like $1', ja: '$1 にいいね', zh: '点赞 $1' }],
    [/^(.+) 즐겨찾기$/, { en: 'Save $1', ja: '$1 をお気に入り', zh: '收藏 $1' }],
    [/^(.+) 필터 제거$/, { en: 'Remove $1 filter', ja: '$1 フィルターを解除', zh: '移除 $1 筛选' }],
    [/^평점 ([\d.]+)점(.*)$/, { en: 'Rating $1$2', ja: '評価 $1点$2', zh: '评分 $1$2' }],
    [/^평균 평점 ([\d.]+)점 \((\d+)점 만점\)$/, { en: 'Average rating $1 out of $2', ja: '平均評価 $1 / $2点', zh: '平均评分 $1 / $2' }],
    [/^(\d+) 페이지$/, { en: 'Page $1', ja: '$1ページ', zh: '第 $1 页' }],
    [/^(\d+) \/ (\d+) 페이지 · ([\d,]+)–([\d,]+) \/ ([\d,]+)대$/, { en: 'Page $1 of $2 · $3–$4 of $5', ja: '$1 / $2 ページ · $3–$4 / $5本', zh: '第 $1 / $2 页 · 第 $3–$4 / 共 $5 把' }],
    [/^(\d+) \/ (\d+) 페이지로 이동했습니다\. 전체 ([\d,]+)대 중 ([\d,]+)–([\d,]+)번째 모델을 표시합니다\.$/, { en: 'Moved to page $1 of $2. Showing models $4–$5 of $3.', ja: '$1 / $2 ページへ移動しました。全$3本中 $4–$5本目を表示しています。', zh: '已切换到第 $1 / $2 页，当前显示共 $3 把中的第 $4–$5 把。' }],
    [/^전장 ([\d.]+)mm$/, { en: 'Length $1mm', ja: '全長 $1mm', zh: '全长 $1mm' }],
    [/^바디폭 ([\d.]+)mm$/, { en: 'Width $1mm', ja: 'ボディ幅 $1mm', zh: '琴体宽 $1mm' }],
    [/^두께 ([\d.]+)mm$/, { en: 'Thickness $1mm', ja: '厚さ $1mm', zh: '厚度 $1mm' }],
    [/^스케일 ([\d.]+)mm$/, { en: 'Scale $1mm', ja: 'スケール $1mm', zh: '弦长 $1mm' }],
    [/^(공식 실측 도면|공식 이미지 실측 추정|표준 쉐입 템플릿 참고) \((\d+)%\)$/, { en: '$1 ($2%)', ja: '$1 ($2%)', zh: '$1 ($2%)' }]
  ];

  var lang = 'ko';
  var textRec = new WeakMap();
  var attrRec = new WeakMap();
  var observer = null;
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  var titleKo = document.title;
  var metaDescEl = document.querySelector('meta[name="description"]');
  var metaDescKo = metaDescEl ? metaDescEl.getAttribute('content') || '' : '';
  var LANG_TOGGLE_LABELS = {
    ko: { text: 'EN', aria: 'EN — 영어로 빠르게 전환' },
    en: { text: '한', aria: '한 — Switch to Korean' },
    ja: { text: '한', aria: '한 — 韓国語に切替' },
    zh: { text: '한', aria: '한 — 切换为韩语' }
  };

  function translate(str, code) {
    if (code === 'ko' || !str || !/[가-힣]/.test(str)) return str;
    var lead = str.match(/^\s*/)[0];
    var trail = str.match(/\s*$/)[0];
    var core = str.trim();
    if (!core) return str;
    var hit = DICT[core];
    if (hit) return lead + hit[IDX[code]] + trail;
    // 제조사 드롭다운 라벨: '이름 (N개 모델 · 근거 약함 · 폐업)' — 이름은 그대로, 괄호 안만 번역
    var lm = core.match(/^(.+) \(((?:등록 기타 없음|\d+개 모델)(?: · (?:근거 약함|폐업))*)\)$/);
    if (lm) return lead + lm[1] + ' (' + lm[2].split(' · ').map(function (p) { return translate(p, code); }).join(' · ') + ')' + trail;
    for (var i = 0; i < PATTERNS.length; i++) {
      var m = core.match(PATTERNS[i][0]);
      if (m) {
        var tpl = PATTERNS[i][1][code];
        var out = tpl.replace(/\$(\d)/g, function (_, n) { return translate(m[+n], code); });
        return lead + out + trail;
      }
    }
    if (core.length <= 80) {
      var res = core;
      for (var k = 0; k < SUBS.length; k++) {
        if (res.indexOf(SUBS[k]) !== -1) res = res.split(SUBS[k]).join(DICT[SUBS[k]][IDX[code]]);
      }
      if (!/[가-힣]/.test(res)) return lead + res + trail; // 한글이 남으면 뒤섞이지 않게 원문 유지
    }
    return str;
  }

  function shouldSkip(node) {
    var p = node.parentNode;
    return !p || p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE' || p.nodeName === 'TEXTAREA' ||
      (p.closest && p.closest('[data-no-i18n]'));
  }

  function applyText(node) {
    if (shouldSkip(node)) return;
    var cur = node.nodeValue;
    var rec = textRec.get(node);
    var orig = rec && cur === rec.shown ? rec.orig : cur;
    var shown = translate(orig, lang);
    if (shown !== cur) node.nodeValue = shown;
    textRec.set(node, { orig: orig, shown: shown });
  }

  function applyAttrs(el) {
    if (el.closest && el.closest('[data-no-i18n]')) return;
    var rec = attrRec.get(el) || {};
    ATTRS.forEach(function (a) {
      if (!el.hasAttribute(a)) return;
      var cur = el.getAttribute(a);
      var r = rec[a];
      var orig = r && cur === r.shown ? r.orig : cur;
      var shown = translate(orig, lang);
      if (shown !== cur) el.setAttribute(a, shown);
      rec[a] = { orig: orig, shown: shown };
    });
    attrRec.set(el, rec);
  }

  function walk(root) {
    if (root.nodeType === 3) { applyText(root); return; }
    if (root.nodeType !== 1) return;
    applyAttrs(root);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = w.nextNode())) {
      if (n.nodeType === 3) applyText(n); else applyAttrs(n);
    }
  }

  function run(fn) {
    if (observer) observer.disconnect();
    try { fn(); } finally {
      if (observer) observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    }
  }

  function onMutations(list) {
    run(function () {
      list.forEach(function (m) {
        if (m.type === 'characterData') applyText(m.target);
        else if (m.type === 'attributes') applyAttrs(m.target);
        else m.addedNodes.forEach(walk);
      });
    });
  }

  function syncControls() {
    var sel = document.getElementById('langSelect');
    if (sel) sel.value = lang;
    var btn = document.getElementById('langToggleBtn');
    if (btn) {
      var info = LANG_TOGGLE_LABELS[lang] || LANG_TOGGLE_LABELS.ko;
      btn.textContent = info.text;
      btn.setAttribute('aria-label', info.aria);
    }
  }

  function setLang(code) {
    if (!IDX[code] && code !== 'ko') code = 'ko';
    lang = code;
    try { localStorage.setItem(STORAGE_KEY, code); } catch (e) { /* ignore */ }
    document.documentElement.lang = code;
    run(function () {
      walk(document.body);
      document.title = translate(titleKo, code);
      if (metaDescEl && metaDescKo) {
        metaDescEl.setAttribute('content', translate(metaDescKo, code));
      }
    });
    syncControls();
    document.dispatchEvent(new CustomEvent('tp-lang-change', { detail: { lang: code } }));
  }

  /* ---------------------------------------------------------------- 한영 자판 변환 */
  var LEAD = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'.split('');
  var VOWEL = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'.split('');
  var TAIL = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
  var KEY2JAMO = {
    r: 'ㄱ', R: 'ㄲ', s: 'ㄴ', e: 'ㄷ', E: 'ㄸ', f: 'ㄹ', a: 'ㅁ', q: 'ㅂ', Q: 'ㅃ', t: 'ㅅ', T: 'ㅆ', d: 'ㅇ',
    w: 'ㅈ', W: 'ㅉ', c: 'ㅊ', z: 'ㅋ', x: 'ㅌ', v: 'ㅍ', g: 'ㅎ',
    k: 'ㅏ', o: 'ㅐ', i: 'ㅑ', O: 'ㅒ', j: 'ㅓ', p: 'ㅔ', u: 'ㅕ', P: 'ㅖ', h: 'ㅗ', y: 'ㅛ', n: 'ㅜ', b: 'ㅠ', m: 'ㅡ', l: 'ㅣ'
  };
  var JAMO2KEY = {};
  Object.keys(KEY2JAMO).forEach(function (k) { JAMO2KEY[KEY2JAMO[k]] = k; });
  var VCOMP = { 'ㅗㅏ': 'ㅘ', 'ㅗㅐ': 'ㅙ', 'ㅗㅣ': 'ㅚ', 'ㅜㅓ': 'ㅝ', 'ㅜㅔ': 'ㅞ', 'ㅜㅣ': 'ㅟ', 'ㅡㅣ': 'ㅢ' };
  var TCOMP = { 'ㄱㅅ': 'ㄳ', 'ㄴㅈ': 'ㄵ', 'ㄴㅎ': 'ㄶ', 'ㄹㄱ': 'ㄺ', 'ㄹㅁ': 'ㄻ', 'ㄹㅂ': 'ㄼ', 'ㄹㅅ': 'ㄽ', 'ㄹㅌ': 'ㄾ', 'ㄹㅍ': 'ㄿ', 'ㄹㅎ': 'ㅀ', 'ㅂㅅ': 'ㅄ' };
  var VSPLIT = {}, TSPLIT = {};
  Object.keys(VCOMP).forEach(function (k) { VSPLIT[VCOMP[k]] = k; });
  Object.keys(TCOMP).forEach(function (k) { TSPLIT[TCOMP[k]] = k; });

  function isVowel(j) { return VOWEL.indexOf(j) !== -1; }

  /** 영문 자판 입력 -> 한글 (rkxk -> 기타) */
  function engToHangul(input) {
    var out = '';
    var L = null, V = null, T = null;
    function flush() {
      if (L && V) {
        out += String.fromCharCode(0xAC00 + (LEAD.indexOf(L) * 21 + VOWEL.indexOf(V)) * 28 + TAIL.indexOf(T || ''));
      } else if (L) out += L; else if (V) out += V;
      L = V = T = null;
    }
    for (var i = 0; i < input.length; i++) {
      var j = KEY2JAMO[input[i]];
      if (!j) { flush(); out += input[i]; continue; }
      if (isVowel(j)) {
        if (!L && !V) { V = j; flush(); continue; }
        if (L && !V) { V = j; continue; }
        if (L && V && !T) {
          var cv = VCOMP[V + j];
          if (cv) { V = cv; continue; }
          flush(); V = j; flush(); continue;
        }
        // 받침이 있는 상태에서 모음: 받침(복받침이면 뒷글자)이 다음 글자의 초성으로 넘어감
        var moved, keep;
        if (TSPLIT[T]) { keep = TSPLIT[T][0]; moved = TSPLIT[T][1]; } else { keep = ''; moved = T; }
        T = keep;
        flush();
        L = moved; V = j;
      } else {
        if (!L && !V) { L = j; continue; }
        if (L && !V) { flush(); L = j; continue; }
        if (!T) {
          if (TAIL.indexOf(j) > 0) { T = j; continue; }
          flush(); L = j; continue;
        }
        var c = TCOMP[T + j];
        if (c) { T = c; continue; }
        flush(); L = j;
      }
    }
    flush();
    return out;
  }

  function jamoKeys(j) {
    if (JAMO2KEY[j]) return JAMO2KEY[j];
    var s = VSPLIT[j] || TSPLIT[j];
    return s ? JAMO2KEY[s[0]] + JAMO2KEY[s[1]] : j;
  }

  /** 한글 -> 영문 자판 (기타 -> rkxk) */
  function hangulToEng(input) {
    var out = '';
    for (var i = 0; i < input.length; i++) {
      var code = input.charCodeAt(i);
      if (code >= 0xAC00 && code <= 0xD7A3) {
        var n = code - 0xAC00;
        var l = LEAD[Math.floor(n / 588)], v = VOWEL[Math.floor((n % 588) / 28)], t = TAIL[n % 28];
        out += JAMO2KEY[l] + jamoKeys(v) + (t ? jamoKeys(t) : '');
      } else {
        out += jamoKeys(input[i]);
      }
    }
    return out;
  }

  /** 검색어를 입력 그대로 + 자판 변환 결과로 확장 (소문자) */
  function queryVariants(q) {
    q = (q || '').trim();
    if (!q) return [];
    var set = [q.toLowerCase()];
    if (/[가-힣ㄱ-ㅣ]/.test(q)) set.push(hangulToEng(q).toLowerCase());
    if (/[A-Za-z]/.test(q)) set.push(engToHangul(q));
    return set.filter(function (v, i, a) { return v && a.indexOf(v) === i; });
  }

  /* ---------------------------------------------------------------- 초기화 */
  function detect() {
    var saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    if (saved && (saved === 'ko' || IDX[saved])) return saved;
    var nav = (navigator.language || 'ko').slice(0, 2).toLowerCase();
    return nav === 'ko' || IDX[nav] ? nav : 'en';
  }

  function init() {
    var sel = document.getElementById('langSelect');
    if (sel) {
      sel.innerHTML = LANGS.map(function (l) { return '<option value="' + l.code + '">' + l.label + '</option>'; }).join('');
      sel.addEventListener('change', function () { setLang(sel.value); });
    }
    var btn = document.getElementById('langToggleBtn');
    if (btn) btn.addEventListener('click', function () { setLang(lang === 'ko' ? 'en' : 'ko'); });
    observer = new MutationObserver(onMutations);
    setLang(detect());
  }

  window.TPI18n = {
    t: function (s) { return translate(s, lang); },
    getLang: function () { return lang; },
    setLang: setLang,
    engToHangul: engToHangul,
    hangulToEng: hangulToEng,
    queryVariants: queryVariants
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
