/* mock 인증(서버 없음): 계정은 이 브라우저의 localStorage 에만 저장되고 어디로도 전송되지 않는다. */
const USERS_KEY = 'tonepick.users.v1';

export function loadUsers() {
  try { return JSON.parse(localStorage.getItem(USERS_KEY)) || {}; } catch (e) { return {}; }
}

export function saveUsers(u) {
  try { localStorage.setItem(USERS_KEY, JSON.stringify(u)); return true; } catch (e) { return false; }
}

function toHex(buf) {
  return Array.prototype.map.call(new Uint8Array(buf), (b) => ('0' + b.toString(16)).slice(-2)).join('');
}

export function randomSalt() {
  const a = new Uint8Array(16);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
  else a.forEach((_, i) => { a[i] = Math.floor(Math.random() * 256); });
  return toHex(a);
}

/* PBKDF2(SHA-256). crypto.subtle 이 없는 비보안 컨텍스트에서는 약한 대체 해시(데모 한정). */
export function hashPassword(pw, salt) {
  const subtle = window.crypto && window.crypto.subtle;
  if (!subtle || !window.TextEncoder) {
    let h = 5381;
    const s = salt + pw;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return Promise.resolve('weak:' + (h >>> 0).toString(16));
  }
  const enc = new TextEncoder();
  return subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']).then((key) =>
    subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 }, key, 256)
  ).then(toHex);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* 필드 하나의 검증 메시지(없으면 ''). */
export function validate(field, value, form) {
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
    default:
      return '';
  }
}
