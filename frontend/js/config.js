/* 프론트엔드 설정.
   apiBase : 백엔드 주소. ''(빈 값)이면 이 페이지를 내려준 서버의 /api 를 사용한다.
             프론트엔드를 따로(예: python3 -m http.server 5173) 띄울 때는 'http://localhost:8080' 으로 지정.
   adminToken : 백엔드에 TONEPICK_ADMIN_TOKEN 을 설정했을 때만 필요. */
window.TP_CONFIG = {
  apiBase: location.protocol === 'file:' ? 'http://localhost:8080' : '',
  adminToken: ''
};
