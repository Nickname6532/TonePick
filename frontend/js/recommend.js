/* TonePick 취향 퀴즈 질문 정의 + 추천 점수 계산 (순수 함수, DOM 의존 없음).
   브라우저에서는 window.TPRec, Node 테스트에서는 module.exports 로 노출된다.
   - 질문/선택지 문구(label/hint)는 한국어 원문이며 i18n-dict.js 에 4개 언어 번역이 있다.
   - 가격은 원 통화 그대로 보존한다: 예산 점수는 priceKrw 가 확인된 모델에만 적용하고 환율 환산은 하지 않는다. */
(function (root) {
  'use strict';

  var ANY = 'ANY';
  var MISSING = '정보 없음';

  /* 예산 구간(원). min/max 는 포함 범위. */
  var BUDGET_BANDS = {
    lt50: { min: 0, max: 500000 },
    b50_100: { min: 500000, max: 1000000 },
    b100_200: { min: 1000000, max: 2000000 },
    b200_400: { min: 2000000, max: 4000000 },
    gt400: { min: 4000000, max: Infinity }
  };

  /* 연주 스타일 → 어울리는 톤/바디/픽업 힌트 */
  var STYLE_HINTS = {
    rock: {
      tones: ['올라운드/밸런스', '따뜻함/서스테인', '하이게인/메탈'],
      shapes: ['Les Paul', 'SG', 'Stratocaster', 'Double Cut'],
      pickups: ['HH', 'HSS']
    },
    blues: {
      tones: ['따뜻함/서스테인', '올라운드/밸런스'],
      shapes: ['Les Paul', 'Semi-Hollow', 'ES-335', 'Stratocaster', 'Telecaster'],
      pickups: ['HH', 'SSS', 'P90']
    },
    metal: {
      tones: ['하이게인/메탈'],
      shapes: ['Superstrat', 'Double Cut', 'Headless', 'SG'],
      pickups: ['HH']
    },
    indie: {
      tones: ['인디/몽환', '브라이트/클린'],
      shapes: ['Offset', 'Telecaster', 'Stratocaster'],
      pickups: ['SS', 'SSS', 'P90']
    },
    funk: {
      tones: ['트왱/선명함', '브라이트/클린'],
      shapes: ['Stratocaster', 'Telecaster'],
      pickups: ['SSS', 'HSS']
    }
  };

  /* 퀴즈 8문항(전부 단일 선택). value 는 저장/채점 키, label 은 화면 문구. */
  var QUESTIONS = [
    {
      id: 'experience',
      title: '기타를 얼마나 쳐 보셨나요?',
      hint: '경력에 맞는 난이도와 구성을 골라 드려요.',
      options: [
        { value: 'beginner', label: '이제 막 시작했어요', desc: '첫 일렉기타를 찾고 있어요' },
        { value: 'hobby', label: '1~3년 정도 쳤어요', desc: '취미로 꾸준히 연주해요' },
        { value: 'intermediate', label: '3년 이상 쳤어요', desc: '합주나 공연 경험이 있어요' },
        { value: 'pro', label: '전문적으로 연주해요', desc: '레코딩·세션·강습을 해요' }
      ]
    },
    {
      id: 'style',
      title: '주로 어떤 음악을 연주하나요?',
      hint: '연주 스타일에 어울리는 톤과 바디를 우선 추천해요.',
      options: [
        { value: 'rock', label: '록 · 팝', desc: '밴드 합주, 코드 리듬과 솔로' },
        { value: 'blues', label: '블루스 · 재즈', desc: '따뜻한 톤, 부드러운 터치' },
        { value: 'metal', label: '메탈 · 하드록', desc: '빠른 리프와 강한 왜곡' },
        { value: 'indie', label: '인디 · 시티팝', desc: '맑고 몽환적인 사운드' },
        { value: 'funk', label: '펑크 · 컨트리 · R&B', desc: '찰랑이고 선명한 커팅' }
      ]
    },
    {
      id: 'sound',
      title: '원하는 사운드는 어떤 느낌인가요?',
      hint: '가장 끌리는 소리를 하나만 골라 주세요.',
      options: [
        { value: '브라이트/클린', label: '맑고 영롱한 클린', desc: '' },
        { value: '올라운드/밸런스', label: '장르 가리지 않는 밸런스', desc: '' },
        { value: '따뜻함/서스테인', label: '따뜻하고 묵직한 서스테인', desc: '' },
        { value: '트왱/선명함', label: '쨍하게 찰랑이는 트왱', desc: '' },
        { value: '하이게인/메탈', label: '강렬한 하이게인', desc: '' },
        { value: '인디/몽환', label: '몽환적인 앰비언스', desc: '' }
      ]
    },
    {
      id: 'pickup',
      title: '픽업 구성은 어떤 게 좋을까요?',
      hint: '잘 모르겠다면 건너뛰어도 괜찮아요.',
      options: [
        { value: 'SSS', label: 'SSS 싱글코일 3개', desc: '맑고 찰랑이는 클래식 사운드' },
        { value: 'HSS', label: 'HSS 험버커 + 싱글 2개', desc: '클린부터 드라이브까지 범용' },
        { value: 'HH', label: 'HH 험버커 2개', desc: '굵고 노이즈 적은 사운드' },
        { value: 'SS', label: 'SS 싱글코일 2개', desc: '가볍고 선명한 구성' },
        { value: 'P90', label: 'P-90', desc: '싱글과 험버커 사이의 거친 매력' },
        { value: ANY, label: '잘 모르겠어요', desc: '상관없어요' }
      ]
    },
    {
      id: 'body',
      title: '마음에 드는 바디 모양이 있나요?',
      hint: '실루엣은 연주감과 첫인상을 크게 좌우해요.',
      options: [
        { value: 'Stratocaster', label: '스트라토캐스터', desc: '곡선형 더블컷의 대표 모델' },
        { value: 'Telecaster', label: '텔레캐스터', desc: '단순하고 단단한 싱글컷' },
        { value: 'Les Paul', label: '레스폴 · 싱글컷', desc: '묵직하고 두꺼운 바디' },
        { value: 'SG', label: 'SG · 더블컷', desc: '가볍고 날렵한 뿔 모양' },
        { value: 'Superstrat', label: '슈퍼스트랫', desc: '빠른 연주에 맞춘 모던 쉐입' },
        { value: 'Offset', label: '오프셋 · 재즈마스터', desc: '빈티지 인디 감성' },
        { value: ANY, label: '상관없어요', desc: '소리와 가격이 먼저예요' }
      ]
    },
    {
      id: 'color',
      title: '어떤 색상이 끌리나요?',
      hint: '색상 정보가 확인된 모델에서 가점을 드려요.',
      options: [
        { value: 'Sunburst', label: '선버스트 · 빈티지', desc: '' },
        { value: 'Black', label: '블랙 · 다크', desc: '' },
        { value: 'Blue/Green', label: '블루 · 그린 · 민트', desc: '' },
        { value: 'White/Cream', label: '화이트 · 크림 · 골드', desc: '' },
        { value: 'Red/Purple', label: '레드 · 체리 · 퍼플', desc: '' },
        { value: ANY, label: '상관없어요', desc: '' }
      ]
    },
    {
      id: 'size',
      title: '기타 크기와 무게는 어떤 게 편한가요?',
      hint: '체형이나 연주 자세에 맞춰 골라요.',
      options: [
        { value: 'standard', label: '표준 크기', desc: '가장 흔한 풀사이즈 바디' },
        { value: 'compact', label: '작고 가벼운 쪽', desc: '컴팩트 · 슬림 바디' },
        { value: ANY, label: '상관없어요', desc: '' }
      ]
    },
    {
      id: 'budget',
      title: '생각해 둔 예산은 어느 정도예요?',
      hint: '원화 가격이 확인된 모델에만 예산을 적용해요. 환율 환산은 하지 않아요.',
      options: [
        { value: 'lt50', label: '50만원 이하', desc: '' },
        { value: 'b50_100', label: '50만원 ~ 100만원', desc: '' },
        { value: 'b100_200', label: '100만원 ~ 200만원', desc: '' },
        { value: 'b200_400', label: '200만원 ~ 400만원', desc: '' },
        { value: 'gt400', label: '400만원 이상', desc: '' },
        { value: ANY, label: '예산은 상관없어요', desc: '' }
      ]
    }
  ];
  var BUDGET_QUESTION = QUESTIONS[QUESTIONS.length - 1];

  /* 어쿠스틱 퀴즈(종류 선택 이후 7문항). 어쿠스틱은 바디 계열·줄 종류·전기 연결·상판 목재 중심이다. */
  var ACOUSTIC_STYLE_HINTS = {
    strum: { bodies: ['dreadnought', 'jumbo', 'auditorium'], subs: ['steel', 'electro'] },
    finger: { bodies: ['auditorium', 'small'], subs: ['steel', 'electro', 'classical'] },
    folk: { bodies: ['dreadnought', 'auditorium'], subs: ['steel', 'electro'] },
    classic: { bodies: ['classical'], subs: ['classical'] },
    stage: { bodies: ['dreadnought', 'jumbo', 'auditorium'], subs: ['electro'] }
  };

  var ACOUSTIC_QUESTIONS = [
    {
      id: 'experience',
      title: '기타를 얼마나 쳐 보셨나요?',
      hint: '경력에 맞는 난이도와 구성을 골라 드려요.',
      options: [
        { value: 'beginner', label: '이제 막 시작했어요', desc: '첫 통기타를 찾고 있어요' },
        { value: 'hobby', label: '1~3년 정도 쳤어요', desc: '취미로 꾸준히 연주해요' },
        { value: 'intermediate', label: '3년 이상 쳤어요', desc: '버스킹이나 공연 경험이 있어요' },
        { value: 'pro', label: '전문적으로 연주해요', desc: '레코딩·세션·강습을 해요' }
      ]
    },
    {
      id: 'style',
      title: '주로 어떻게 연주하나요?',
      hint: '연주 방식에 어울리는 바디와 구성을 우선 추천해요.',
      options: [
        { value: 'strum', label: '코드 반주 · 노래', desc: '스트러밍으로 노래를 부르며 연주' },
        { value: 'finger', label: '핑거스타일 · 솔로', desc: '섬세한 멜로디와 베이스를 함께' },
        { value: 'folk', label: '포크 · 컨트리 · 블루그래스', desc: '힘 있고 또렷한 플랫피킹' },
        { value: 'classic', label: '클래식 · 보사노바', desc: '나일론 줄의 부드러운 소리' },
        { value: 'stage', label: '버스킹 · 공연', desc: '앰프나 PA에 연결해서 연주' }
      ]
    },
    {
      id: 'strings',
      title: '어떤 줄을 쓰는 기타가 좋나요?',
      hint: '스틸 줄은 쨍하고 밝고, 나일론 줄은 부드럽고 손이 편해요.',
      options: [
        { value: 'steel', label: '스틸 줄 (통기타)', desc: '밝고 또렷한 대표적인 통기타 소리' },
        { value: 'classical', label: '나일론 줄 (클래식)', desc: '부드럽고 따뜻하며 손끝이 편해요' },
        { value: ANY, label: '잘 모르겠어요', desc: '상관없어요' }
      ]
    },
    {
      id: 'sound',
      title: '원하는 소리는 어떤 느낌인가요?',
      hint: '상판·바디 목재가 확인된 모델에서 가점을 드려요.',
      options: [
        { value: 'bright', label: '맑고 또렷한 소리', desc: '스프루스 상판 계열' },
        { value: 'warm', label: '따뜻하고 부드러운 소리', desc: '마호가니 · 시더 계열' },
        { value: ANY, label: '잘 모르겠어요', desc: '상관없어요' }
      ]
    },
    {
      id: 'body',
      title: '어떤 크기의 바디가 편한가요?',
      hint: '바디가 클수록 소리가 풍성하고, 작을수록 안고 치기 편해요.',
      options: [
        { value: 'dreadnought', label: '드레드노트', desc: '가장 흔한 크기, 힘 있는 저음' },
        { value: 'auditorium', label: '오디토리움 · OM', desc: '균형 잡힌 소리와 편한 연주감' },
        { value: 'jumbo', label: '점보', desc: '큰 몸집, 풍성한 울림' },
        { value: 'small', label: '파러 · 콘서트 · 미니', desc: '작고 가벼워 여행·연습에 좋아요' },
        { value: ANY, label: '상관없어요', desc: '소리와 가격이 먼저예요' }
      ]
    },
    {
      id: 'pickup',
      title: '앰프나 PA에 연결할 일이 있나요?',
      hint: '픽업이 내장된 모델은 공연·녹음에 편해요.',
      options: [
        { value: 'electro', label: '네, 픽업이 있으면 좋아요', desc: '버스킹 · 공연 · 녹음' },
        { value: 'plain', label: '아니요, 생소리로 칠 거예요', desc: '집이나 연습실에서 연주' },
        { value: ANY, label: '상관없어요', desc: '' }
      ]
    },
    BUDGET_QUESTION
  ];

  function isKnown(v) {
    return v !== undefined && v !== null && v !== '' && v !== MISSING;
  }

  /* 픽업 표기 정규화 (P-90 / P90 x2 → P90, HH (FilterTron) → HH) */
  function canonPickup(raw) {
    if (!isKnown(raw)) return '';
    var s = String(raw).toUpperCase().replace(/\s+/g, '');
    if (/^P-?90/.test(s)) return 'P90';
    var m = s.match(/^(HSS|HSH|SSS|HH|SS|HS|SH)(?![A-Z])/);
    if (m) return m[1];
    return '';
  }

  /* 첫 단계: 기타 종류. 이 답에 따라 이후 질문 세트가 달라진다. */
  var TYPE_QUESTION = {
    id: 'type',
    title: '어떤 기타를 찾으세요?',
    hint: '종류에 따라 이후 질문과 추천 기준이 달라져요.',
    options: [
      { value: 'electric', label: '일렉기타', desc: '밴드 사운드 · 앰프 연결 · 다양한 톤' },
      { value: 'acoustic', label: '어쿠스틱 기타', desc: '통기타 · 핑거스타일 · 클래식' }
    ]
  };

  function questionsFor(type) {
    return type === 'acoustic' ? ACOUSTIC_QUESTIONS : QUESTIONS;
  }

  function GT() { return root.TPGuitarType || null; }

  /* 추천 대상: 선택한 종류(판별불가는 양쪽에 포함)이면서 스펙 단서가 있는 모델. 종류 판별은 guitar-type.js 한 곳에서만 한다. */
  function isEligible(g, type) {
    if (!g || g.dataStatus === 'catalog') return false;
    if (g.partsReplaced) return false;
    type = type === 'acoustic' ? 'acoustic' : 'electric';
    var gt = GT();
    var t = gt ? gt.typeOf(g) : 'unknown';
    if (t !== 'unknown' && t !== type) return false;
    var body = isKnown(g.bodyShape) ? String(g.bodyShape) : '';
    var pu = isKnown(g.pickupConfig) ? String(g.pickupConfig) : '';
    return !!(body || pu || (type === 'acoustic' && t === 'acoustic'));
  }

  function scoreAcoustic(g, a) {
    var gt = GT();
    var earned = 0;
    var possible = 0;
    var reasons = [];
    var cautions = [];
    var cls = gt ? gt.bodyClass(g) : '';
    var sub = gt ? gt.subtypeOf(g) : '';
    var wood = isKnown(g.bodyWood) ? String(g.bodyWood) : '';

    function add(weight, hit, reason) {
      possible += weight;
      if (hit) {
        earned += weight;
        if (reason) reasons.push(reason);
      }
    }

    if (isKnown(a.body) && a.body !== ANY) add(20, cls === a.body, '바디 크기');
    if (isKnown(a.strings) && a.strings !== ANY) add(18, (a.strings === 'classical') === (sub === 'classical'), '줄 종류');
    if (isKnown(a.pickup) && a.pickup !== ANY) add(12, (a.pickup === 'electro') === (sub === 'electro'), '픽업 구성');
    if (isKnown(a.sound) && a.sound !== ANY && wood) {
      var bright = /spruce|스프루스/i.test(wood);
      var warm = /mahogany|cedar|마호가니|시더/i.test(wood);
      if (bright || warm) add(8, a.sound === 'bright' ? bright : warm, '소리 느낌');
    }
    var hint = ACOUSTIC_STYLE_HINTS[a.style];
    if (hint) {
      possible += 10;
      var hit = 0;
      if (hint.bodies.indexOf(cls) !== -1) hit += 6;
      if (hint.subs.indexOf(sub) !== -1) hit += 4;
      earned += hit;
      if (hit >= 6) reasons.push('연주 스타일');
    }
    return finishScore(g, a, earned, possible, reasons, cautions);
  }

  function finishScore(g, a, earned, possible, reasons, cautions) {
    var band = BUDGET_BANDS[a.budget];
    if (band) {
      var krw = Number(g.priceKrw) || 0;
      if (krw > 0) {
        possible += 10;
        if (krw >= band.min && krw <= band.max) {
          earned += 10;
          reasons.push('예산 범위');
        } else if (krw > band.max * 1.25) {
          earned = Math.max(0, earned - 8);
          cautions.push('예산 초과');
        } else if (krw > band.max) {
          cautions.push('예산 약간 초과');
        } else if (krw >= band.min * 0.75) {
          earned += 4;
        }
      }
    }
    var percent = possible > 0 ? Math.round(35 + (64 * earned) / possible) : 50;
    percent = Math.max(0, Math.min(99, percent));
    return { score: percent, reasons: reasons, cautions: cautions, earned: earned, possible: possible };
  }

  function isCompact(g) {
    return isKnown(g.sizeCategory) && /^(compact|slim)/i.test(String(g.sizeCategory));
  }

  function inList(list, v) {
    return isKnown(v) && list.indexOf(v) !== -1;
  }

  /* 한 모델의 취향 일치도. earned/possible 로 0~99% 환산, reasons 는 일치한 항목 이름. */
  function scoreGuitar(g, a) {
    a = a || {};
    if (a.type === 'acoustic') return scoreAcoustic(g, a);
    var earned = 0;
    var possible = 0;
    var reasons = [];
    var cautions = [];

    function add(weight, hit, reason) {
      possible += weight;
      if (hit) {
        earned += weight;
        if (reason) reasons.push(reason);
      }
    }

    if (isKnown(a.body) && a.body !== ANY) add(20, g.bodyShape === a.body, '바디 쉐입');
    if (isKnown(a.sound) && a.sound !== ANY) add(18, g.toneFeel === a.sound, '톤 느낌');
    if (isKnown(a.pickup) && a.pickup !== ANY) add(12, canonPickup(g.pickupConfig) === a.pickup, '픽업 구성');
    if (isKnown(a.color) && a.color !== ANY) add(6, g.colorFamily === a.color, '색상');
    if (isKnown(a.size) && a.size !== ANY) {
      if (isKnown(g.sizeCategory)) add(4, (a.size === 'compact') === isCompact(g), '크기');
      else possible += 4;
    }

    var hint = STYLE_HINTS[a.style];
    if (hint) {
      possible += 10;
      var styleHit = 0;
      if (inList(hint.tones, g.toneFeel)) styleHit += 4;
      if (inList(hint.shapes, g.bodyShape)) styleHit += 3;
      if (hint.pickups.indexOf(canonPickup(g.pickupConfig)) !== -1) styleHit += 3;
      earned += styleHit;
      if (styleHit >= 6) reasons.push('연주 스타일');
    }

    if (a.experience === 'beginner') {
      possible += 4;
      if (g.toneFeel === '올라운드/밸런스' || canonPickup(g.pickupConfig) === 'HSS') {
        earned += 4;
        reasons.push('입문 친화 구성');
      }
    }

    return finishScore(g, a, earned, possible, reasons, cautions);
  }

  /* 상위 N개 추천. 같은 브랜드는 limitPerBrand 개까지만 노출(다양성). 결정적 정렬. */
  function recommend(guitars, answers, opts) {
    opts = opts || {};
    var limit = opts.limit || 3;
    var perBrand = opts.limitPerBrand || 2;
    var ranked = (guitars || []).filter(function (g) { return isEligible(g, answers && answers.type); }).map(function (g) {
      var r = scoreGuitar(g, answers);
      return { guitar: g, score: r.score, reasons: r.reasons, cautions: r.cautions, earned: r.earned };
    });
    ranked.sort(function (x, y) {
      if (y.score !== x.score) return y.score - x.score;
      if (y.earned !== x.earned) return y.earned - x.earned;
      var lx = Number(x.guitar.likes) || 0;
      var ly = Number(y.guitar.likes) || 0;
      if (ly !== lx) return ly - lx;
      return String(x.guitar.id).localeCompare(String(y.guitar.id));
    });
    var picked = [];
    var brandCount = {};
    for (var i = 0; i < ranked.length && picked.length < limit; i++) {
      var b = ranked[i].guitar.brand || '';
      if ((brandCount[b] || 0) >= perBrand) continue;
      brandCount[b] = (brandCount[b] || 0) + 1;
      picked.push(ranked[i]);
    }
    return picked;
  }

  /* 기존 맞춤 알고리즘(탐색 화면 정렬)이 쓰는 레거시 pref 형태로 변환 */
  function toLegacyPref(a) {
    return {
      purpose: a.experience === 'beginner' || a.experience === 'hobby' ? 'beginner' : 'upgrade',
      type: a.type === 'acoustic' ? 'acoustic' : 'electric',
      bodyShape: a.type !== 'acoustic' && a.body && a.body !== ANY ? a.body : '',
      color: a.color && a.color !== ANY ? a.color : '',
      tone: a.type !== 'acoustic' && a.sound && a.sound !== ANY ? a.sound : '',
      pickup: a.type !== 'acoustic' && a.pickup && a.pickup !== ANY ? a.pickup : '',
      quiz: a
    };
  }

  var api = {
    ANY: ANY,
    QUESTIONS: QUESTIONS,
    ACOUSTIC_QUESTIONS: ACOUSTIC_QUESTIONS,
    TYPE_QUESTION: TYPE_QUESTION,
    questionsFor: questionsFor,
    BUDGET_BANDS: BUDGET_BANDS,
    canonPickup: canonPickup,
    isEligible: isEligible,
    scoreGuitar: scoreGuitar,
    recommend: recommend,
    toLegacyPref: toLegacyPref
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TPRec = api;
})(typeof window !== 'undefined' ? window : globalThis);
