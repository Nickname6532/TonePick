<script>
  import Field from './Field.svelte';
  import { app } from './bridge.js';
  import { loadUsers, hashPassword, validate } from './auth.js';

  const values = $state({ liEmail: '', liPw: '' });
  const errors = $state({ liEmail: '', liPw: '' });
  const KEYS = { liEmail: 'email', liPw: 'password' };
  let formError = $state('');

  function check(id) {
    const msg = validate(KEYS[id], values[id], 'login');
    errors[id] = msg;
    return msg;
  }

  const onInput = (id) => (v) => { values[id] = v; if (errors[id]) check(id); formError = ''; };
  const onBlur = (id) => (v) => { values[id] = v; if (v || errors[id]) check(id); };
  const focusId = (id) => { const el = document.getElementById(id); if (el) el.focus(); };

  function submit(e) {
    e.preventDefault();
    formError = '';
    let bad = null;
    if (check('liEmail')) bad = 'liEmail';
    if (check('liPw') && !bad) bad = 'liPw';
    if (bad) { focusId(bad); return; }

    const email = values.liEmail.trim().toLowerCase();
    const fail = () => {
      formError = '이메일 또는 비밀번호가 일치하지 않아요. 다시 확인해 주세요.';
      focusId('liPw');
    };
    const u = loadUsers()[email];
    if (!u) { fail(); return; }
    hashPassword(values.liPw, u.salt).then((hash) => {
      if (hash === u.hash) app().loginAs(email, 'user', u.name);
      else fail();
    }).catch(fail);
  }
</script>

<div class="ta-card">
  <p class="tq-kicker">다시 만나서 반가워요</p>
  <h1 id="loginHeading" tabindex="-1" class="tq-title">로그인</h1>
  <p class="tq-sub">로그인하면 저장해 둔 취향 추천과 즐겨찾기를 이어서 볼 수 있어요.</p>
  <form id="loginFormV" class="ta-form" novalidate onsubmit={submit}>
    <p class="ta-banner" class:ta-banner-on={!!formError} id="loginFormError" role="alert">{formError}</p>
    <Field id="liEmail" name="email" type="email" auto="email" inputmode="email" label="이메일" placeholder="name@email.com"
      value={values.liEmail} error={errors.liEmail} oninput={onInput('liEmail')} onblur={onBlur('liEmail')} />
    <Field id="liPw" name="password" type="password" auto="current-password" label="비밀번호" toggle enter="go"
      value={values.liPw} error={errors.liPw} oninput={onInput('liPw')} onblur={onBlur('liPw')} />
    <button type="submit" class="tq-cta" id="loginSubmit">로그인</button>
  </form>
  <p class="ta-switch"><a class="ta-link" href="#/signup">아직 계정이 없나요? 회원가입 하러가기</a></p>
</div>
