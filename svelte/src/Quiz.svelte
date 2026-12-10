<script>
  import { quiz } from './quizState.svelte.js';
  import Intro from './Intro.svelte';
  import Step from './Step.svelte';
  import Result from './Result.svelte';

  const cls = $derived(
    quiz.showingResult || quiz.step < 0 ? 'tq-fade' : quiz.dir === 'back' ? 'tq-slide-back' : 'tq-slide-fwd'
  );

  /* 단계 DOM 이 새로 만들어질 때 제목으로 포커스를 옮기고 맨 위로 스크롤한다(첫 그리기는 제외). */
  function stageEnter(node) {
    if (quiz.quiet) return;
    const h = node.querySelector('#quizHeading');
    if (h) h.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
</script>

{#if quiz.shown}
  {#key quiz.stage}
    <div class="tq-stage {cls}" data-dir={quiz.dir} use:stageEnter>
      {#if quiz.showingResult}
        <Result />
      {:else if quiz.step < 0}
        <Intro />
      {:else}
        <Step />
      {/if}
    </div>
  {/key}
{/if}
