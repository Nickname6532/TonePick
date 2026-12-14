/* 프론트엔드 설정.
   apiBase        : 백엔드 주소. ''(빈 값)이면 이 페이지를 내려준 서버의 /api 를 사용한다.
                    프론트엔드를 따로(예: python3 -m http.server 5173) 띄울 때는 'http://localhost:8080' 으로 지정.
   staticDataBase : 백엔드 없이 정적 호스팅(Cloudflare Pages 등)할 때 조회할 스냅샷 JSON 경로.
   staticFallback : /api 호출 실패 시 staticDataBase/*.json 으로 자동 폴백할지 여부.
   보안 원칙      : 관리자 토큰(TONEPICK_ADMIN_TOKEN)은 프론트엔드 공개 파일에 절대 포함하지 않는다. */
window.TP_CONFIG = {
  apiBase: location.protocol === 'file:' ? 'http://localhost:8080' : '',
  staticDataBase: './data',
  staticFallback: true
};
