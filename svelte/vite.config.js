import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/* 퀴즈·로그인·가입 화면을 하나의 IIFE 스크립트로 묶어 ../frontend/js/tp-svelte.js 로 내보낸다.
   frontend/ 는 무빌드 정적 배포이므로 결과물을 커밋한다. 스타일은 기존 css/quiz.css 를 그대로 쓴다. */
export default defineConfig({
  plugins: [svelte()],
  build: {
    outDir: '../frontend/js',
    emptyOutDir: false,
    minify: true,
    sourcemap: false,
    lib: {
      entry: 'src/main.js',
      name: 'TonePickSvelte',
      formats: ['iife'],
      fileName: () => 'tp-svelte.js'
    }
  }
});
