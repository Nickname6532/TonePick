/* TonePick 첫 페이지: 토스풍 한 화면 한 질문 취향 퀴즈 + 추천 결과, 그리고 회원가입/로그인 화면.
   - 질문/채점은 recommend.js(window.TPRec). 앱 상태는 app.js 가 노출한 window.TPApp 브리지로만 접근한다.
   - 인증은 서버가 없는 mock: 계정은 이 브라우저의 localStorage 에만 저장되고 어디로도 전송되지 않는다.
   - 모든 사용자 문구는 한국어 원문이며 i18n-dict.js 의 번역 사전이 MutationObserver 로 치환한다.
     보간이 필요한 값(숫자·모델명)은 번역되는 문구와 별도 노드로 분리해 그린다. */
(function () {
  'use strict';

  var Rec = window.TPRec;
  var ANY = Rec.ANY;
  /* 질문 세트는 첫 단계(기타 종류)의 답에 따라 달라진다. */
  function curType() { return quiz.answers.type === 'acoustic' ? 'acoustic' : 'electric'; }
  function qs() { return Rec.questionsFor(curType()); }
  function total() { return qs().length; }
  function typeWord(t) { return (t || curType()) === 'acoustic' ? '어쿠스틱 기타' : '일렉기타'; }
  var USERS_KEY = 'tonepick.users.v1';

  function app() { return window.TPApp; }
  function esc(v) { return app() ? app().escapeHtml(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function $(id) { return document.getElementById(id); }
  function reducedMotion() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

  /* =====================================================================
     1. QUIZ
     ===================================================================== */
  var quiz = { step: -1, answers: {}, dir: 'fwd', showingResult: false };

  function savedAnswers() {
    var pref = app() && app().getPref();
    return pref && pref.quiz ? pref.quiz : null;
  }

  function optionLabel(qid, value) {
    var q = (qid === 'type' ? [Rec.TYPE_QUESTION] : qs()).filter(function (x) { return x.id === qid; })[0];
    var o = q && q.options.filter(function (x) { return x.value === value; })[0];
    return o ? o.label : '';
  }

  function stage(html, cls, quiet) {
    var root = $('quizRoot');
    root.innerHTML = '<div class="tq-stage ' + (cls || '') + '" data-dir="' + quiz.dir + '">' + html + '</div>';
    if (quiet) return;
    var h = $('quizHeading');
    if (h) h.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function renderIntro(quiet) {
    quiz.step = -1;
    quiz.showingResult = false;
    var prev = savedAnswers();
    var A = app();
    var picked = quiz.answers.type || (A && A.getGuitarType && A.getGuitarType()) || '';
    var T = Rec.TYPE_QUESTION;
    var cards = T.options.map(function (o, idx) {
      var id = 'tq-type-' + idx;
      return '<label class="tq-type tq-type-' + esc(o.value) + '" for="' + id + '">' +
        '<input type="radio" class="tq-radio tq-type-radio" name="type" id="' + id + '" value="' + esc(o.value) + '"' + (picked === o.value ? ' checked' : '') + ' />' +
        '<span class="tq-type-art" aria-hidden="true"></span>' +
        '<span class="tq-type-body">' +
          '<span class="tq-type-label">' + esc(o.label) + '</span>' +
          '<span class="tq-type-desc">' + esc(o.desc) + '</span>' +
        '</span>' +
        '<span class="tq-check" aria-hidden="true"></span>' +
      '</label>';
    }).join('');
    stage(
      '<div class="tq-intro">' +
        '<p class="tq-kicker">30초 맞춤 기타 추천</p>' +
        '<h1 id="quizHeading" tabindex="-1" class="tq-title tq-title-xl">나에게 딱 맞는 기타,<br />먼저 종류부터 골라 볼까요?</h1>' +
        '<p class="tq-sub" id="quizHint">고른 종류에 맞춰 질문과 추천 기준이 달라져요. 정답은 없어요.</p>' +
        '<div class="tq-types" role="radiogroup" aria-labelledby="quizHeading" aria-describedby="quizHint">' + cards + '</div>' +
        '<p class="tq-error" id="quizError" role="alert"></p>' +
        '<ul class="tq-points" aria-label="추천 방식 안내">' +
          '<li>공식 출처로 확인된 스펙만 사용해요</li>' +
          '<li>원화 가격은 환율 환산 없이 그대로 비교해요</li>' +
          '<li>결과는 이 브라우저에 저장돼요</li>' +
        '</ul>' +
        '<div class="tq-actions">' +
          '<button type="button" class="tq-cta" id="quizStartBtn">시작하기</button>' +
          (prev ? '<button type="button" class="tq-ghost" id="quizPrevResultBtn">이전 추천 결과 보기</button>' : '') +
        '</div>' +
      '</div>', 'tq-fade', quiet);
    function begin(t) {
      quiz.answers = { type: t };
      if (A && A.setGuitarType) A.setGuitarType(t);
      goStep(0, 'fwd');
    }
    document.querySelectorAll('.tq-type-radio').forEach(function (r) {
      r.addEventListener('change', function () {
        quiz.answers.type = r.value;
        $('quizError').textContent = '';
        if (A && A.setGuitarType) A.setGuitarType(r.value, { silent: true });
      });
      // 마우스/터치로 고르면 바로 시작. 키보드는 '시작하기'를 눌러 이동한다.
      r.addEventListener('click', function (e) {
        if (e.detail > 0) setTimeout(function () { begin(r.value); }, reducedMotion() ? 0 : 200);
      });
    });
    $('quizStartBtn').addEventListener('click', function () {
      var t = quiz.answers.type;
      if (!t) {
        $('quizError').textContent = '기타 종류를 하나 선택해 주세요.';
        var first = document.querySelector('.tq-type-radio');
        if (first) first.focus();
        return;
      }
      begin(t);
    });
    var pr = $('quizPrevResultBtn');
    if (pr) pr.addEventListener('click', function () {
      quiz.answers = Object.assign({}, prev);
      if (A && A.setGuitarType) A.setGuitarType(curType());
      renderResult();
    });
  }

  function goStep(i, dir) {
    quiz.dir = dir;
    quiz.step = i;
    var TOTAL = total();
    var q = qs()[i];
    var cur = quiz.answers[q.id];
    var pct = Math.round((i / TOTAL) * 100);
    var opts = q.options.map(function (o, idx) {
      var id = 'tq-' + q.id + '-' + idx;
      return '<label class="tq-opt" for="' + id + '">' +
        '<input type="radio" class="tq-radio" name="' + esc(q.id) + '" id="' + id + '" value="' + esc(o.value) + '"' + (cur === o.value ? ' checked' : '') + ' />' +
        '<span class="tq-opt-body">' +
          '<span class="tq-opt-label">' + esc(o.label) + '</span>' +
          (o.desc ? '<span class="tq-opt-desc">' + esc(o.desc) + '</span>' : '') +
        '</span>' +
        '<span class="tq-check" aria-hidden="true"></span>' +
      '</label>';
    }).join('');
    var last = i === TOTAL - 1;
    stage(
      '<div class="tq-top">' +
        '<button type="button" class="tq-back" id="quizBackBtn" aria-label="이전 질문으로"><span aria-hidden="true">←</span></button>' +
        '<div class="tq-progress" role="progressbar" aria-label="질문 진행률" aria-valuemin="1" aria-valuemax="' + TOTAL + '" aria-valuenow="' + (i + 1) + '" aria-valuetext="' + TOTAL + '개 중 ' + (i + 1) + '번째">' +
          '<span class="tq-progress-fill" style="transform:scaleX(' + (Math.max(pct, 4) / 100) + ')"></span>' +
        '</div>' +
        '<span class="tq-count tp-tabular" aria-hidden="true">' + (i + 1) + ' / ' + TOTAL + '</span>' +
      '</div>' +
      '<h1 id="quizHeading" tabindex="-1" class="tq-title">' + esc(q.title) + '</h1>' +
      '<p class="tq-sub" id="quizHint">' + esc(q.hint) + '</p>' +
      '<div class="tq-opts" role="radiogroup" aria-labelledby="quizHeading" aria-describedby="quizHint">' + opts + '</div>' +
      '<div class="tq-footer">' +
        '<p class="tq-error" id="quizError" role="alert"></p>' +
        '<button type="button" class="tq-cta" id="quizNextBtn" aria-disabled="' + (cur ? 'false' : 'true') + '">' + (last ? '결과 보기' : '다음') + '</button>' +
      '</div>',
      dir === 'back' ? 'tq-slide-back' : 'tq-slide-fwd'
    );

    $('quizBackBtn').addEventListener('click', function () {
      if (i === 0) renderIntro(); else goStep(i - 1, 'back');
    });
    var next = function () {
      if (!quiz.answers[q.id]) {
        $('quizError').textContent = '하나를 선택해 주세요.';
        var first = document.querySelector('.tq-radio');
        if (first) first.focus();
        return;
      }
      if (last) renderResult(true); else goStep(i + 1, 'fwd');
    };
    $('quizNextBtn').addEventListener('click', next);
    document.querySelectorAll('.tq-radio').forEach(function (r) {
      r.addEventListener('change', function () {
        quiz.answers[q.id] = r.value;
        $('quizError').textContent = '';
        $('quizNextBtn').setAttribute('aria-disabled', 'false');
      });
      // 마우스/터치로 고르면 자동으로 다음 질문(토스 방식). 키보드는 직접 '다음'을 눌러 이동한다.
      r.addEventListener('click', function (e) {
        if (e.detail > 0 && !last) {
          quiz.answers[q.id] = r.value;
          setTimeout(function () { if (quiz.step === i) goStep(i + 1, 'fwd'); }, reducedMotion() ? 0 : 260);
        }
      });
    });
  }

  function summaryChips() {
    return [Rec.TYPE_QUESTION].concat(qs()).map(function (q) {
      var v = quiz.answers[q.id];
      if (!v || v === ANY) return '';
      return '<li class="tq-chip">' + esc(optionLabel(q.id, v)) + '</li>';
    }).join('');
  }

  function resultCard(r, idx) {
    var g = r.guitar;
    var A = app();
    var href = '#/guitar/' + encodeURIComponent(g.id);
    var reasons = r.reasons.map(function (x) { return '<li class="tq-tag tq-tag-ok">' + esc(x) + '</li>'; }).join('');
    var cautions = r.cautions.map(function (x) { return '<li class="tq-tag tq-tag-warn">' + esc(x) + '</li>'; }).join('');
    var specs = [g.pickupConfig, g.bodyShape, g.toneFeel].filter(function (v) { return v && v !== '정보 없음'; });
    return '<li class="tq-result-card">' +
      '<div class="tq-rank tp-tabular" aria-hidden="true">' + (idx + 1) + '</div>' +
      '<div class="tq-result-main">' +
        '<div class="tq-result-brand">' + esc(g.brand) + '</div>' +
        '<h2 class="tq-result-name"><a class="tq-result-link" href="' + href + '">' + esc(g.model) + '</a></h2>' +
        '<div class="tq-result-price tp-tabular">' + esc(A.formatPrice(g)) + '</div>' +
        (specs.length ? '<div class="tq-result-specs">' + specs.map(esc).join(' · ') + '</div>' : '') +
        '<ul class="tq-tags" aria-label="추천 이유">' + reasons + cautions + '</ul>' +
      '</div>' +
      '<div class="tq-match" style="--pct:' + r.score + '" role="img" aria-label="취향 일치율 ' + r.score + '퍼센트">' +
        '<span class="tq-match-num tp-tabular">' + r.score + '%</span><span class="tq-match-cap">일치</span>' +
      '</div>' +
    '</li>';
  }

  function renderResult(fresh) {
    quiz.showingResult = true;
    quiz.dir = 'fwd';
    var A = app();
    if (fresh) A.savePref(Rec.toLegacyPref(quiz.answers));
    var results = Rec.recommend(A.getGuitars(), quiz.answers, { limit: 3 });
    var signedIn = !!A.getState().currentUser;
    var body = results.length
      ? '<ol class="tq-results">' + results.map(resultCard).join('') + '</ol>'
      : '<div class="tq-empty"><p>조건에 맞는 기타를 찾지 못했어요. 일부 답변을 \'상관없어요\'로 바꿔 다시 해 보세요.</p></div>';
    stage(
      '<div class="tq-result">' +
        '<p class="tq-kicker">맞춤 추천 완료</p>' +
        '<h1 id="quizHeading" tabindex="-1" class="tq-title tq-title-xl">내 취향에 딱 맞는 기타 TOP 3</h1>' +
        '<ul class="tq-chips" aria-label="내가 고른 답변">' + summaryChips() + '</ul>' +
        body +
        '<p class="tq-note">일치율은 공식 스펙이 확인된 항목만으로 계산해요. 가격은 원 통화 그대로 보여 드려요.</p>' +
        '<div class="tq-actions">' +
          '<button type="button" class="tq-cta" id="quizExploreBtn">내 취향순으로 전체 기타 보기</button>' +
          '<button type="button" class="tq-ghost" id="quizRetryBtn">다시 하기</button>' +
        '</div>' +
        (signedIn || (A.isStatic && A.isStatic()) ? '' :
          '<div class="tq-save"><div><strong class="tq-save-title">결과를 계정에 저장해 둘까요?</strong>' +
          '<p class="tq-save-desc">가입하면 좋아요·즐겨찾기와 함께 추천 결과가 남아요.</p></div>' +
          '<a class="tq-ghost tq-save-btn" href="#/signup">회원가입</a></div>') +
      '</div>', 'tq-fade');
    $('quizExploreBtn').addEventListener('click', function () { A.applyRecommendedSort(); A.go('explore'); });
    $('quizRetryBtn').addEventListener('click', function () { quiz.answers = {}; renderIntro(); });
  }

  /* =====================================================================
     2. MOCK AUTH (localStorage)
     ===================================================================== */
  function loadUsers() {
    try { return JSON.parse(localStorage.getItem(USERS_KEY)) || {}; } catch (e) { return {}; }
  }
  function saveUsers(u) {
    try { localStorage.setItem(USERS_KEY, JSON.stringify(u)); return true; } catch (e) { return false; }
  }

  function toHex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function randomSalt() {
    var a = new Uint8Array(16);
    (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(a) : a.forEach(function (_, i) { a[i] = Math.floor(Math.random() * 256); });
    return toHex(a);
  }
  /* PBKDF2(SHA-256). crypto.subtle 이 없는 비보안 컨텍스트에서는 약한 대체 해시(데모 한정). */
  function hashPassword(pw, salt) {
    var subtle = window.crypto && window.crypto.subtle;
    if (!subtle || !window.TextEncoder) {
      var h = 5381, s = salt + pw;
      for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
      return Promise.resolve('weak:' + (h >>> 0).toString(16));
    }
    var enc = new TextEncoder();
    return subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']).then(function (key) {
      return subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 }, key, 256);
    }).then(toHex);
  }

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  /* 필드 하나의 검증 메시지(없으면 ''). */
  function validate(field, value, form) {
    switch (field) {
      case 'name':
        if (!value.trim()) return '이름을 입력해 주세요.';
        if (value.trim().length < 2 || value.trim().length > 20) return '이름은 2자 이상 20자 이하로 입력해 주세요.';
        return '';
      case 'email':
        if (!value.trim()) return '이메일을 입력해 주세요.';
        if (!EMAIL_RE.test(value.trim())) return '올바른 이메일 형식이 아니에요. 예) name@email.com';
        return '';
      case 'password':
        if (!value) return '비밀번호를 입력해 주세요.';
        if (form === 'login') return '';
        if (value.length < 8) return '비밀번호는 8자 이상이어야 해요.';
        if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return '영문과 숫자를 모두 포함해 주세요.';
        return '';
      case 'confirm':
        return '';
      default:
        return '';
    }
  }

  function fieldHtml(o) {
    var errId = o.id + 'Err';
    var hintId = o.id + 'Hint';
    var desc = (o.hint ? hintId + ' ' : '') + errId;
    var input = '<input id="' + o.id + '" name="' + o.name + '" type="' + o.type + '" class="tp-input ta-input" autocomplete="' + o.auto + '"' +
      (o.inputmode ? ' inputmode="' + o.inputmode + '"' : '') +
      ' enterkeyhint="' + (o.enter || 'next') + '" placeholder="' + esc(o.placeholder || '') + '" aria-describedby="' + desc.trim() + '" aria-required="true" autocapitalize="none" spellcheck="false" />';
    if (o.toggle) {
      input = '<div class="ta-pw">' + input +
        '<button type="button" class="ta-pw-toggle" data-target="' + o.id + '" aria-pressed="false" aria-label="비밀번호 표시">표시</button></div>';
    }
    return '<div class="ta-field">' +
      '<label for="' + o.id + '" class="ta-label">' + o.label + '</label>' + input +
      (o.hint ? '<p class="ta-hint" id="' + hintId + '">' + o.hint + '</p>' : '') +
      '<p class="ta-error" id="' + errId + '"></p>' +
    '</div>';
  }

  function setError(id, msg) {
    var input = $(id), err = $(id + 'Err');
    if (!input || !err) return;
    err.textContent = msg || '';
    err.classList.toggle('ta-error-on', !!msg);
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }

  function setFormError(boxId, msg) {
    var box = $(boxId);
    if (!box) return;
    box.textContent = msg || '';
    box.classList.toggle('ta-banner-on', !!msg);
  }

  function bindPasswordToggles(root) {
    root.querySelectorAll('.ta-pw-toggle').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var input = $(btn.dataset.target);
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? '숨김' : '표시';
        btn.setAttribute('aria-pressed', show ? 'true' : 'false');
        btn.setAttribute('aria-label', show ? '비밀번호 숨김' : '비밀번호 표시');
      });
    });
  }

  function renderSignup() {
    var root = $('signupRoot');
    root.innerHTML =
      '<div class="ta-card">' +
        '<p class="tq-kicker">TonePick 시작하기</p>' +
        '<h1 id="signupHeading" tabindex="-1" class="tq-title">회원가입</h1>' +
        '<p class="tq-sub">가입하면 취향 추천 결과와 좋아요·즐겨찾기가 계정에 저장돼요.</p>' +
        '<form id="signupForm" class="ta-form" novalidate>' +
          '<p class="ta-banner" id="signupFormError" role="alert"></p>' +
          fieldHtml({ id: 'suName', name: 'name', type: 'text', auto: 'nickname', label: '이름 (닉네임)', placeholder: '예) 기타하는 곰' }) +
          fieldHtml({ id: 'suEmail', name: 'email', type: 'email', auto: 'email', inputmode: 'email', label: '이메일', placeholder: 'name@email.com' }) +
          fieldHtml({ id: 'suPw', name: 'password', type: 'password', auto: 'new-password', label: '비밀번호', hint: '8자 이상, 영문과 숫자를 함께 써 주세요.', toggle: true }) +
          fieldHtml({ id: 'suPw2', name: 'confirm', type: 'password', auto: 'new-password', label: '비밀번호 확인', enter: 'done' }) +
          '<div class="ta-field">' +
            '<label class="ta-check" for="suTerms"><input type="checkbox" id="suTerms" class="ta-checkbox" aria-describedby="suTermsErr" aria-required="true" />' +
            '<span>서비스 이용약관과 개인정보 처리방침에 동의해요 (필수)</span></label>' +
            '<p class="ta-error" id="suTermsErr"></p>' +
          '</div>' +
          '<button type="submit" class="tq-cta" id="signupSubmit">가입하고 시작하기</button>' +
        '</form>' +
        '<p class="ta-switch"><a class="ta-link" id="goLoginLink" href="#/login">이미 계정이 있다면? 로그인 하러가기</a></p>' +
        '<p class="ta-demo-note">데모 환경이에요. 계정 정보는 이 브라우저에만 저장되고 서버로 전송되지 않아요.</p>' +
      '</div>';
    bindPasswordToggles(root);

    var form = $('signupForm');
    function checkField(id, key) {
      var v = $(id).value;
      var msg = validate(key, v, 'signup');
      if (key === 'confirm') {
        if (!v) msg = '비밀번호를 한 번 더 입력해 주세요.';
        else if (v !== $('suPw').value) msg = '비밀번호가 일치하지 않아요.';
      }
      setError(id, msg);
      return msg;
    }
    var map = [['suName', 'name'], ['suEmail', 'email'], ['suPw', 'password'], ['suPw2', 'confirm']];
    map.forEach(function (m) {
      $(m[0]).addEventListener('blur', function () { if ($(m[0]).value || $(m[0]).getAttribute('aria-invalid')) checkField(m[0], m[1]); });
      $(m[0]).addEventListener('input', function () { if ($(m[0]).getAttribute('aria-invalid')) checkField(m[0], m[1]); });
    });
    $('suTerms').addEventListener('change', function () { $('suTermsErr').textContent = ''; $('suTermsErr').classList.remove('ta-error-on'); });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      setFormError('signupFormError', '');
      var firstBad = null;
      map.forEach(function (m) {
        if (checkField(m[0], m[1]) && !firstBad) firstBad = $(m[0]);
      });
      if (!$('suTerms').checked) {
        $('suTermsErr').textContent = '이용약관 동의가 필요해요.';
        $('suTermsErr').classList.add('ta-error-on');
        if (!firstBad) firstBad = $('suTerms');
      }
      if (firstBad) { firstBad.focus(); return; }

      var email = $('suEmail').value.trim().toLowerCase();
      var users = loadUsers();
      if (users[email]) {
        setError('suEmail', '이미 가입된 이메일이에요. 아래 링크로 로그인해 주세요.');
        $('suEmail').focus();
        return;
      }
      var salt = randomSalt();
      var btn = $('signupSubmit');
      btn.disabled = true;
      hashPassword($('suPw').value, salt).then(function (hash) {
        users[email] = { name: $('suName').value.trim(), salt: salt, hash: hash, createdAt: new Date().toISOString() };
        if (!saveUsers(users)) {
          setFormError('signupFormError', '이 브라우저에서는 계정을 저장할 수 없어요. 시크릿 모드나 저장소 차단 설정을 확인해 주세요.');
          btn.disabled = false;
          return;
        }
        app().toast('가입이 완료됐어요. 환영해요!');
        app().loginAs(email, 'user', users[email].name);
      }).catch(function () {
        setFormError('signupFormError', '가입 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.');
        btn.disabled = false;
      });
    });
  }

  function renderLogin() {
    var root = $('loginRoot');
    root.innerHTML =
      '<div class="ta-card">' +
        '<p class="tq-kicker">다시 만나서 반가워요</p>' +
        '<h1 id="loginHeading" tabindex="-1" class="tq-title">로그인</h1>' +
        '<p class="tq-sub">로그인하면 저장해 둔 취향 추천과 즐겨찾기를 이어서 볼 수 있어요.</p>' +
        '<form id="loginFormV" class="ta-form" novalidate>' +
          '<p class="ta-banner" id="loginFormError" role="alert"></p>' +
          fieldHtml({ id: 'liEmail', name: 'email', type: 'email', auto: 'email', inputmode: 'email', label: '이메일', placeholder: 'name@email.com' }) +
          fieldHtml({ id: 'liPw', name: 'password', type: 'password', auto: 'current-password', label: '비밀번호', toggle: true, enter: 'go' }) +
          '<button type="submit" class="tq-cta" id="loginSubmit">로그인</button>' +
        '</form>' +
        '<p class="ta-switch"><a class="ta-link" href="#/signup">아직 계정이 없나요? 회원가입 하러가기</a></p>' +
      '</div>';
    bindPasswordToggles(root);

    function check(id, key) {
      var msg = validate(key, $(id).value, 'login');
      setError(id, msg);
      return msg;
    }
    [['liEmail', 'email'], ['liPw', 'password']].forEach(function (m) {
      $(m[0]).addEventListener('blur', function () { if ($(m[0]).value || $(m[0]).getAttribute('aria-invalid')) check(m[0], m[1]); });
      $(m[0]).addEventListener('input', function () { if ($(m[0]).getAttribute('aria-invalid')) check(m[0], m[1]); setFormError('loginFormError', ''); });
    });

    $('loginFormV').addEventListener('submit', function (e) {
      e.preventDefault();
      setFormError('loginFormError', '');
      var bad = null;
      if (check('liEmail', 'email')) bad = $('liEmail');
      if (check('liPw', 'password') && !bad) bad = $('liPw');
      if (bad) { bad.focus(); return; }

      var email = $('liEmail').value.trim().toLowerCase();
      var pw = $('liPw').value;
      var fail = function () {
        setFormError('loginFormError', '이메일 또는 비밀번호가 일치하지 않아요. 다시 확인해 주세요.');
        $('liPw').focus();
      };
      var u = loadUsers()[email];
      if (!u) { fail(); return; }
      hashPassword(pw, u.salt).then(function (hash) {
        if (hash === u.hash) app().loginAs(email, 'user', u.name); else fail();
      }).catch(fail);
    });
  }

  /* =====================================================================
     3. VIEW HOOK (app.js showView 가 호출)
     ===================================================================== */
  function onShow(view) {
    if (view === 'quiz') {
      // 이미 푼 적 있고 다른 화면에서 돌아온 경우 진행 중이던 단계를 유지한다.
      if (quiz.showingResult) renderResult(false);
      else if (quiz.step >= 0) goStep(quiz.step, 'fwd');
      else renderIntro();
    } else if (view === 'signup') {
      renderSignup();
    } else if (view === 'login') {
      renderLogin();
    }
  }

  window.TPQuiz = { onShow: onShow };

  // 데이터 로딩 전에도 첫 화면이 비어 보이지 않도록 인트로를 먼저 그린다.
  function firstPaint() {
    if ($('quizRoot') && !$('quizRoot').firstChild && !location.hash) renderIntro(true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', firstPaint);
  else firstPaint();
})();
