<script>
  import Field from './Field.svelte';
  import { app } from './bridge.js';
  import { loadUsers, saveUsers, randomSalt, hashPassword, validate } from './auth.js';

  const values = $state({ suName: '', suEmail: '', suPw: '', suPw2: '' });
  const errors = $state({ suName: '', suEmail: '', suPw: '', suPw2: '' });
  const KEYS = { suName: 'name', suEmail: 'email', suPw: 'password', suPw2: 'confirm' };
  let terms = $state(false);
  let termsError = $state('');
  let formError = $state('');
  let busy = $state(false);

  function check(id) {
    const key = KEYS[id];
    const v = values[id];
    let msg = validate(key, v, 'signup');
    if (key === 'confirm') {
      if (!v) msg = '비밀번호를 한 번 더 입력해 주세요.';
      else if (v !== values.suPw) msg = '비밀번호가 일치하지 않아요.';
    }
    errors[id] = msg;
    return msg;
  }

  const onInput = (id) => (v) => { values[id] = v; if (errors[id]) check(id); };
  const onBlur = (id) => (v) => { values[id] = v; if (v || errors[id]) check(id); };
  const focusId = (id) => { const el = document.getElementById(id); if (el) el.focus(); };

  function submit(e) {
    e.preventDefault();
    formError = '';
    let firstBad = null;
    Object.keys(KEYS).forEach((id) => { if (check(id) && !firstBad) firstBad = id; });
    if (!terms) {
      termsError = '이용약관 동의가 필요해요.';
      if (!firstBad) firstBad = 'suTerms';
    }
    if (firstBad) { focusId(firstBad); return; }

    const email = values.suEmail.trim().toLowerCase();
    const users = loadUsers();
    if (users[email]) {
      errors.suEmail = '이미 가입된 이메일이에요. 아래 링크로 로그인해 주세요.';
      focusId('suEmail');
      return;
    }
    const salt = randomSalt();
    busy = true;
    hashPassword(values.suPw, salt).then((hash) => {
      users[email] = { name: values.suName.trim(), salt, hash, createdAt: new Date().toISOString() };
      if (!saveUsers(users)) {
        formError = '이 브라우저에서는 계정을 저장할 수 없어요. 시크릿 모드나 저장소 차단 설정을 확인해 주세요.';
        busy = false;
        return;
      }
      app().toast('가입이 완료됐어요. 환영해요!');
      app().loginAs(email, 'user', users[email].name);
    }).catch(() => {
      formError = '가입 처리 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
      busy = false;
    });
  }
</script>

<div class="ta-card">
  <p class="tq-kicker">TonePick 시작하기</p>
  <h1 id="signupHeading" tabindex="-1" class="tq-title">회원가입</h1>
  <p class="tq-sub">가입하면 취향 추천 결과와 좋아요·즐겨찾기가 계정에 저장돼요.</p>
  <form id="signupForm" class="ta-form" novalidate onsubmit={submit}>
    <p class="ta-banner" class:ta-banner-on={!!formError} id="signupFormError" role="alert">{formError}</p>
    <Field id="suName" name="name" type="text" auto="nickname" label="이름 (닉네임)" placeholder="예) 기타하는 곰"
      value={values.suName} error={errors.suName} oninput={onInput('suName')} onblur={onBlur('suName')} />
    <Field id="suEmail" name="email" type="email" auto="email" inputmode="email" label="이메일" placeholder="name@email.com"
      value={values.suEmail} error={errors.suEmail} oninput={onInput('suEmail')} onblur={onBlur('suEmail')} />
    <Field id="suPw" name="password" type="password" auto="new-password" label="비밀번호" hint="8자 이상, 영문과 숫자를 함께 써 주세요." toggle
      value={values.suPw} error={errors.suPw} oninput={onInput('suPw')} onblur={onBlur('suPw')} />
    <Field id="suPw2" name="confirm" type="password" auto="new-password" label="비밀번호 확인" enter="done"
      value={values.suPw2} error={errors.suPw2} oninput={onInput('suPw2')} onblur={onBlur('suPw2')} />
    <div class="ta-field">
      <label class="ta-check" for="suTerms"><input type="checkbox" id="suTerms" class="ta-checkbox" aria-describedby="suTermsErr"
        aria-required="true" checked={terms} onchange={(e) => { terms = e.currentTarget.checked; termsError = ''; }} />
        <span>서비스 이용약관과 개인정보 처리방침에 동의해요 (필수)</span></label>
      <p class="ta-error" class:ta-error-on={!!termsError} id="suTermsErr">{termsError}</p>
    </div>
    <button type="submit" class="tq-cta" id="signupSubmit" disabled={busy}>가입하고 시작하기</button>
  </form>
  <p class="ta-switch"><a class="ta-link" id="goLoginLink" href="#/login">이미 계정이 있다면? 로그인 하러가기</a></p>
  <p class="ta-demo-note">데모 환경이에요. 계정 정보는 이 브라우저에만 저장되고 서버로 전송되지 않아요.</p>
</div>
