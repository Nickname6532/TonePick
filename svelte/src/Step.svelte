<script>
  import { quiz, questions, goStep, showIntro, showResult } from './quizState.svelte.js';

  const i = quiz.step;
  const list = questions();
  const TOTAL = list.length;
  const q = list[i];
  const last = i === TOTAL - 1;
  const pct = Math.round((i / TOTAL) * 100);
  const cur = $derived(quiz.answers[q.id]);
  let error = $state('');
  let radios = [];

  /* 답을 고르는 것만으로는 다음 문항으로 넘어가지 않는다. '다음'(마지막은 '결과 보기')을 눌러야 이동한다. */
  function pick(value) {
    quiz.answers[q.id] = value;
    error = '';
  }

  function next() {
    if (!quiz.answers[q.id]) {
      error = '하나를 선택해 주세요.';
      if (radios[0]) radios[0].focus();
      return;
    }
    if (last) showResult(true);
    else goStep(i + 1, 'fwd');
  }

  function back() {
    if (i === 0) showIntro(false);
    else goStep(i - 1, 'back');
  }
</script>

<div class="tq-top">
  <button type="button" class="tq-back" id="quizBackBtn" aria-label="이전 질문으로" onclick={back}><span aria-hidden="true">←</span></button>
  <div class="tq-progress" role="progressbar" aria-label="질문 진행률" aria-valuemin="1" aria-valuemax={TOTAL}
    aria-valuenow={i + 1} aria-valuetext="{TOTAL}개 중 {i + 1}번째">
    <span class="tq-progress-fill" style="transform:scaleX({Math.max(pct, 4) / 100})"></span>
  </div>
  <span class="tq-count tp-tabular" aria-hidden="true">{i + 1} / {TOTAL}</span>
</div>
<h1 id="quizHeading" tabindex="-1" class="tq-title">{q.title}</h1>
<p class="tq-sub" id="quizHint">{q.hint}</p>
<div class="tq-opts" role="radiogroup" aria-labelledby="quizHeading" aria-describedby="quizHint">
  {#each q.options as o, idx}
    <label class="tq-opt" for="tq-{q.id}-{idx}">
      <input type="radio" class="tq-radio" name={q.id} id="tq-{q.id}-{idx}" value={o.value}
        checked={cur === o.value} bind:this={radios[idx]} onchange={() => pick(o.value)} />
      <span class="tq-opt-body">
        <span class="tq-opt-label">{o.label}</span>
        {#if o.desc}<span class="tq-opt-desc">{o.desc}</span>{/if}
      </span>
      <span class="tq-check" aria-hidden="true"></span>
    </label>
  {/each}
</div>
<div class="tq-footer">
  <p class="tq-error" id="quizError" role="alert">{error}</p>
  <button type="button" class="tq-cta" id="quizNextBtn" aria-disabled={cur ? 'false' : 'true'} onclick={next}>{last ? '결과 보기' : '다음'}</button>
</div>
