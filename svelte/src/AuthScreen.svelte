<script>
  import { authView } from './quizState.svelte.js';
  import Signup from './Signup.svelte';
  import Login from './Login.svelte';

  let { kind } = $props();
</script>

<!-- 화면이 보일 때마다 authView[kind] 가 증가해 폼이 새로 만들어진다(입력·오류 초기화). 처음 보이기 전에는 비어 있다. -->
{#if authView[kind] > 0}
  {#key authView[kind]}
    {#if kind === 'signup'}<Signup />{:else}<Login />{/if}
  {/key}
{/if}
