<script>
  import { quiz, begin, openSavedResult } from './quizState.svelte.js';
  import { app, rec } from './bridge.js';

  const T = rec().TYPE_QUESTION;
  const prev = quiz.prev;
  let error = $state('');
  let radios = [];

  function onPick(value) {
    quiz.answers.type = value;
    error = '';
    const A = app();
    if (A && A.setGuitarType) A.setGuitarType(value, { silent: true });
  }

  function start() {
    const t = quiz.answers.type;
    if (!t) {
      error = '기타 종류를 하나 선택해 주세요.';
      if (radios[0]) radios[0].focus();
      return;
    }
    begin(t);
  }
</script>

<div class="tq-intro">
  <p class="tq-kicker">30초 맞춤 기타 추천</p>
  <h1 id="quizHeading" tabindex="-1" class="tq-title tq-title-xl">나에게 딱 맞는 기타,<br />먼저 종류부터 골라 볼까요?</h1>
  <p class="tq-sub" id="quizHint">고른 종류에 맞춰 질문과 추천 기준이 달라져요. 정답은 없어요.</p>
  <div class="tq-types" role="radiogroup" aria-labelledby="quizHeading" aria-describedby="quizHint">
    {#each T.options as o, idx}
      <label class="tq-type tq-type-{o.value}" for="tq-type-{idx}">
        <input type="radio" class="tq-radio tq-type-radio" name="type" id="tq-type-{idx}" value={o.value}
          checked={quiz.answers.type === o.value} bind:this={radios[idx]} onchange={() => onPick(o.value)} />
        <span class="tq-type-art" aria-hidden="true"></span>
        <span class="tq-type-body">
          <span class="tq-type-label">{o.label}</span>
          <span class="tq-type-desc">{o.desc}</span>
        </span>
        <span class="tq-check" aria-hidden="true"></span>
      </label>
    {/each}
  </div>
  <p class="tq-error" id="quizError" role="alert">{error}</p>
  <ul class="tq-points" aria-label="추천 방식 안내">
    <li>공식 출처로 확인된 스펙만 사용해요</li>
    <li>원화 가격은 환율 환산 없이 그대로 비교해요</li>
    <li>결과는 이 브라우저에 저장돼요</li>
  </ul>
  <div class="tq-actions">
    <button type="button" class="tq-cta" id="quizStartBtn" aria-disabled={quiz.answers.type ? 'false' : 'true'} onclick={start}>시작하기</button>
    {#if prev}
      <button type="button" class="tq-ghost" id="quizPrevResultBtn" onclick={openSavedResult}>이전 추천 결과 보기</button>
    {/if}
  </div>
</div>
