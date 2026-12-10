/* TonePick 기타 종류(일렉 / 어쿠스틱) 판별 모듈 — 종류 판별 로직은 이 파일 한 곳에만 둔다.
   - 데이터에 guitarType('electric'|'acoustic') / acousticSubtype('steel'|'classical'|'electro') 필드가 있으면 항상 그 값을 쓴다.
   - 필드가 없을 때만 모델명·바디·픽업 문구와 전용 브랜드로 추론한다. 근거가 없으면 'unknown' 으로 둔다(임의로 일렉 처리하지 않음).
   - 브라우저에서는 window.TPGuitarType, Node 에서는 module.exports 로 노출된다. DOM 의존 없음. */
(function (root) {
  'use strict';

  var ELECTRIC = 'electric';
  var ACOUSTIC = 'acoustic';
  var UNKNOWN = 'unknown';
  var SUBTYPES = ['steel', 'classical', 'electro'];

  /* 어쿠스틱 근거: 바디/모델/픽업 문구 */
  var ACOUSTIC_RE = new RegExp([
    'acoustic', 'dreadnought', '\\bjumbo\\b', 'classical', 'nylon', 'auditorium', 'parlou?r', '\\borchestra\\b',
    'grand concert', '\\bconcert\\b', 'folk', 'travel', '\\bj-?(45|160|185|200|30)\\b', '\\bsj-?(100|200)\\b', 'hummingbird',
    '\\bdove\\b', '\\bl-?00\\b', '\\blg-?2\\b', 'songwriter', 'gs mini', '\\bom\\b', '\\bd-?\\d{2}\\b', 'western',
    'silent guitar', '어쿠스틱', '통기타', '클래식'
  ].join('|'), 'i');
  var ACOUSTIC_BODY_STRICT = /acoustic|dreadnought|jumbo|classical|nylon|parlou?r|auditorium/i;

  /* 일렉 근거: 바디/모델 문구 */
  var ELECTRIC_RE = new RegExp([
    'stratocaster', 'telecaster', 'les paul', '\\bsg\\b', 'jazzmaster', 'jaguar', 'mustang', 'flying v', 'explorer', 'superstrat',
    'strat\\b', '\\btele\\b', 'offset', 'solid ?body', 'double[- ]?cut', 'single[- ]?cut', 'headless', 'semi-?hollow', 'hollow body',
    'es-3\\d\\d', 'firebird', 'rhoads', 'soloist', 'dinky', 'kelly', 'warrior', 'electric', '\\bs-style\\b', '\\bt-style\\b'
  ].join('|'), 'i');

  /* 일렉 전용 브랜드(어쿠스틱 라인이 사실상 없음) — 모델 문구 근거가 없을 때만 쓰는 약한 근거 */
  var ELECTRIC_BRANDS = {
    kiesel: 1, suhr: 1, jackson: 1, charvel: 1, evh: 1, strandberg: 1, esp: 1, ltd: 1, 'e-ii': 1, schecter: 1, 'schecter japan': 1,
    squier: 1, ibanez: 1, prs: 1, 'g&l': 1, killer: 1, 'tom anderson': 1, 'james tyler': 1, steinberger: 1, danelectro: 1,
    'b.c rich': 1, kramer: 1, edwards: 1, bacchus: 1, tokai: 1, eastwood: 1, hagstrom: 1, grassroots: 1, legator: 1,
    'strictly 7 guitars': 1, gretsch: 1, sire: 1, 'fgn (fujigen)': 1, fernandes: 1, 'music man': 1, hex: 1
  };
  /* 어쿠스틱 전용 브랜드 */
  var ACOUSTIC_BRANDS = {
    martin: 1, taylor: 1, lowden: 1, furch: 1, crafter: 1, sigma: 1, zamar: 1, gopherwood: 1, orangewood: 1, 'cole clark': 1,
    cordoba: 1, takamine: 1, ovation: 1, seagull: 1, guild: 1
  };

  function known(v) {
    return v !== undefined && v !== null && v !== '' && v !== '정보 없음';
  }

  var cache = typeof WeakMap === 'function' ? new WeakMap() : null;

  function inferSubtype(g) {
    var t = [g.bodyShape, g.model, g.pickupConfig, g.sizeCategory].filter(known).join(' ');
    if (/classical|nylon|silent|\bclassic\b/i.test(t) || /cordoba/i.test(g.brand || '')) return 'classical';
    if (known(g.pickupConfig) && /expression|under saddle|transducer|piezo|e-?1\b|es-b|ct\d|tp-\d|ctf|srt|electro|fishman|baggs/i.test(String(g.pickupConfig))) return 'electro';
    if (/electro|cutaway|\bce\b|\bace\b|\bgace\b/i.test(t)) return 'electro';
    return 'steel';
  }

  function infer(g) {
    var explicit = known(g.guitarType) ? String(g.guitarType).toLowerCase() : '';
    var sub = known(g.acousticSubtype) ? String(g.acousticSubtype).toLowerCase() : '';
    if (explicit === ELECTRIC || explicit === ACOUSTIC) {
      if (explicit === ACOUSTIC && SUBTYPES.indexOf(sub) === -1) sub = inferSubtype(g);
      return { type: explicit, sub: explicit === ACOUSTIC ? sub : '', source: 'field' };
    }
    var body = known(g.bodyShape) ? String(g.bodyShape) : '';
    var shape = body + ' ' + (g.model || '');
    var brand = String(g.brand || '').toLowerCase();
    var acBody = ACOUSTIC_RE.test(shape);
    var elBody = ELECTRIC_RE.test(shape);
    var acPickup = known(g.pickupConfig) && /^acoustic$|expression|under saddle|transducer|^martin e-?1|^es-b|cutaway/i.test(String(g.pickupConfig));
    /* 어쿠스틱 바디 문구가 뚜렷하면 어쿠스틱, 일렉 바디 문구와 겹치면(예: Thinline Acoustic·hollow) 강한 어쿠스틱 단어가 있을 때만 어쿠스틱 */
    /* 일렉 전용 브랜드의 'Jumbo'(점보 프렛) 같은 약한 단어는 어쿠스틱 근거로 쓰지 않는다 */
    var weakOnly = ELECTRIC_BRANDS[brand] && !/acoustic|dreadnought|classical|nylon/i.test(shape);
    if (acBody && !weakOnly && (!elBody || ACOUSTIC_BODY_STRICT.test(body))) return { type: ACOUSTIC, sub: inferSubtype(g), source: 'inferred' };
    if (acPickup && !elBody) return { type: ACOUSTIC, sub: inferSubtype(g), source: 'inferred' };
    if (elBody) return { type: ELECTRIC, sub: '', source: 'inferred' };
    if (known(g.pickupConfig) && /^(S{1,3}|H{1,3}|HS{1,2}|SS?H|HSH|P-?90)/i.test(String(g.pickupConfig).trim())) {
      return { type: ELECTRIC, sub: '', source: 'inferred' };
    }
    if (ACOUSTIC_BRANDS[brand]) return { type: ACOUSTIC, sub: inferSubtype(g), source: 'inferred-brand' };
    if (ELECTRIC_BRANDS[brand]) return { type: ELECTRIC, sub: '', source: 'inferred-brand' };
    return { type: UNKNOWN, sub: '', source: 'none' };
  }

  function info(g) {
    if (!g) return { type: UNKNOWN, sub: '', source: 'none' };
    var key = (g.guitarType || '') + '|' + (g.acousticSubtype || '');
    if (cache) {
      var c = cache.get(g);
      if (c && c.k === key) return c.v;
      var v = infer(g);
      cache.set(g, { k: key, v: v });
      return v;
    }
    return infer(g);
  }

  function typeOf(g) { return info(g).type; }
  function subtypeOf(g) { return info(g).sub; }

  /* 선택한 종류에 노출할지. unknown 은 어느 쪽 선택에서도 노출한다(별도 오표시 없음). */
  function matchesType(g, wanted) {
    if (wanted !== ELECTRIC && wanted !== ACOUSTIC) return true;
    var t = typeOf(g);
    return t === wanted || t === UNKNOWN;
  }

  /* 어쿠스틱 바디 계열(필터·퀴즈 공용) */
  var BODY_CLASSES = ['dreadnought', 'jumbo', 'auditorium', 'small', 'classical', 'other'];
  function bodyClass(g) {
    if (typeOf(g) !== ACOUSTIC) return '';
    var t = (known(g.bodyShape) ? g.bodyShape : '') + ' ' + (g.model || '');
    if (subtypeOf(g) === 'classical') return 'classical';
    if (/jumbo|\bsj-?\d|\bj-?(200|185|160)\b/i.test(t)) return 'jumbo';
    if (/grand concert|grand auditorium|auditorium|\bom\b|orchestra|songwriter|folk|\bj-?(45|30)\b/i.test(t) && !/dreadnought/i.test(t)) return 'auditorium';
    if (/parlou?r|\bl-?00\b|\blg-?2\b|\bl-?1\b|mini|travel|concert|small|7\/8|size 5/i.test(t)) return 'small';
    if (/dreadnought|\bd-?\d{2}\b|western|hummingbird|\bdove\b/i.test(t)) return 'dreadnought';
    return 'other';
  }

  var META = {
    electric: { id: ELECTRIC, label: '일렉기타', short: '일렉', desc: '밴드 사운드 · 앰프 연결 · 다양한 톤' },
    acoustic: { id: ACOUSTIC, label: '어쿠스틱 기타', short: '어쿠스틱', desc: '통기타 · 핑거스타일 · 클래식' }
  };

  function summarize(list) {
    var out = { electric: 0, acoustic: 0, unknown: 0, total: 0, byField: 0 };
    (list || []).forEach(function (g) {
      var i = info(g);
      out[i.type]++;
      out.total++;
      if (i.source === 'field') out.byField++;
    });
    return out;
  }

  var api = {
    ELECTRIC: ELECTRIC, ACOUSTIC: ACOUSTIC, UNKNOWN: UNKNOWN, META: META, BODY_CLASSES: BODY_CLASSES,
    info: info, typeOf: typeOf, subtypeOf: subtypeOf, matchesType: matchesType, bodyClass: bodyClass, summarize: summarize
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TPGuitarType = api;
})(typeof window !== 'undefined' ? window : globalThis);
