/* TonePick Svelte 섬: 맞춤 추천 퀴즈 + 회원가입/로그인 화면.
   기존 app.js 는 그대로 두고 window.TPQuiz.onShow(view) 계약만 유지한다. */
import { mount, flushSync } from 'svelte';
import Quiz from './Quiz.svelte';
import AuthScreen from './AuthScreen.svelte';
import { quiz, authView, showQuiz, showIntro } from './quizState.svelte.js';

function mountInto(id, Component, props) {
  const target = document.getElementById(id);
  if (target) mount(Component, { target, props });
}

mountInto('quizRoot', Quiz);
mountInto('signupRoot', AuthScreen, { kind: 'signup' });
mountInto('loginRoot', AuthScreen, { kind: 'login' });

/* app.js showView 가 화면을 보일 때 호출. app.js 가 곧바로 제목에 포커스를 주므로 DOM 을 동기 반영한다. */
window.TPQuiz = {
  onShow(view) {
    if (view === 'quiz') showQuiz();
    else if (view === 'signup') authView.signup += 1;
    else if (view === 'login') authView.login += 1;
    flushSync();
  }
};

/* 데이터 로딩 전에도 첫 화면이 비어 보이지 않도록 인트로를 먼저 그린다. */
function firstPaint() {
  if (!quiz.shown && !location.hash) {
    showIntro(true);
    flushSync();
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', firstPaint);
else firstPaint();
