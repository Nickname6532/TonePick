/* 퀴즈 진행 상태(Svelte 5 runes). 기존 quiz.js 의 quiz 객체와 renderIntro/goStep/renderResult 흐름을 그대로 옮겼다. */
import { app, rec } from './bridge.js';

class QuizState {
  shown = $state(false);        // 퀴즈 화면이 한 번이라도 그려졌는가(원본: quizRoot 가 비어 있다가 채워짐)
  stage = $state(0);            // 화면 단계가 바뀔 때마다 증가 → {#key} 로 단계 DOM 을 새로 만든다
  quiet = $state(false);        // true 면 단계 전환 시 제목 포커스·스크롤 이동을 하지 않는다(첫 그리기)
  step = $state(-1);            // -1: 인트로
  answers = $state({});
  dir = $state('fwd');
  showingResult = $state(false);
  prev = $state.raw(null);      // 저장된 이전 추천 답변
  results = $state.raw([]);
  signedIn = $state(false);
  isStatic = $state(false);
}

export const quiz = new QuizState();

export function curType() {
  return quiz.answers.type === 'acoustic' ? 'acoustic' : 'electric';
}

export function questions() {
  return rec().questionsFor(curType());
}

export function savedAnswers() {
  const A = app();
  const pref = A && A.getPref();
  return pref && pref.quiz ? pref.quiz : null;
}

export function optionLabel(qid, value) {
  const list = qid === 'type' ? [rec().TYPE_QUESTION] : questions();
  const q = list.filter((x) => x.id === qid)[0];
  const o = q && q.options.filter((x) => x.value === value)[0];
  return o ? o.label : '';
}

export function summaryChips() {
  const ANY = rec().ANY;
  return [rec().TYPE_QUESTION].concat(questions()).map((q) => {
    const v = quiz.answers[q.id];
    if (!v || v === ANY) return '';
    return optionLabel(q.id, v);
  }).filter(Boolean);
}

function bump(quiet) {
  quiz.quiet = !!quiet;
  quiz.stage += 1;
  quiz.shown = true;
}

export function showIntro(quiet) {
  quiz.step = -1;
  quiz.showingResult = false;
  const prev = savedAnswers();
  quiz.prev = prev;
  // 기본값을 미리 체크하지 않는다: 일렉/어쿠스틱을 직접 고른 뒤에만 시작할 수 있다.
  // (이미 이 퀴즈에서 고른 값이나 저장된 이전 결과의 종류만 복원한다.)
  const picked = quiz.answers.type || (prev && prev.type) || '';
  if (picked) quiz.answers.type = picked;
  bump(quiet);
}

export function begin(type) {
  quiz.answers = { type };
  const A = app();
  if (A && A.setGuitarType) A.setGuitarType(type);
  goStep(0, 'fwd');
}

export function goStep(i, dir) {
  quiz.dir = dir;
  quiz.step = i;
  quiz.showingResult = false;
  bump(false);
}

export function showResult(fresh) {
  const A = app();
  const R = rec();
  quiz.showingResult = true;
  quiz.dir = 'fwd';
  const answers = $state.snapshot(quiz.answers);
  if (fresh) A.savePref(R.toLegacyPref(answers));
  quiz.results = R.recommend(A.getGuitars(), answers, { limit: 3 });
  quiz.signedIn = !!A.getState().currentUser;
  quiz.isStatic = !!(A.isStatic && A.isStatic());
  bump(false);
}

export function openSavedResult() {
  const A = app();
  quiz.answers = Object.assign({}, quiz.prev);
  if (A && A.setGuitarType) A.setGuitarType(curType());
  showResult(false);
}

export function retry() {
  quiz.answers = {};
  showIntro(false);
}

/* app.js showView 가 퀴즈 화면을 보일 때마다 호출. 진행 중이던 단계를 유지한다. */
export function showQuiz() {
  if (quiz.showingResult) showResult(false);
  else if (quiz.step >= 0) goStep(quiz.step, 'fwd');
  else showIntro(false);
}

/* 가입/로그인 화면은 보일 때마다 폼을 새로 만든다(원본: root.innerHTML 재생성). */
export const authView = $state({ signup: 0, login: 0 });
