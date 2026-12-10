/* 기존 무빌드 스크립트가 노출한 전역 브리지. 질문/채점은 recommend.js(window.TPRec),
   앱 상태는 app.js 가 노출한 window.TPApp 으로만 접근한다. */
export const app = () => window.TPApp;
export const rec = () => window.TPRec;
