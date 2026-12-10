<script>
  import { quiz, summaryChips, retry } from './quizState.svelte.js';
  import { app } from './bridge.js';

  const A = app();
  const chips = summaryChips();
  const items = quiz.results;

  function specsOf(g) {
    return [g.pickupConfig, g.bodyShape, g.toneFeel].filter((v) => v && v !== '정보 없음');
  }

  function explore() {
    A.applyRecommendedSort();
    A.go('explore');
  }
</script>

<div class="tq-result">
  <p class="tq-kicker">맞춤 추천 완료</p>
  <h1 id="quizHeading" tabindex="-1" class="tq-title tq-title-xl">내 취향에 딱 맞는 기타 TOP 3</h1>
  <ul class="tq-chips" aria-label="내가 고른 답변">
    {#each chips as label}<li class="tq-chip">{label}</li>{/each}
  </ul>
  {#if items.length}
    <ol class="tq-results">
      {#each items as r, idx}
        {@const g = r.guitar}
        {@const specs = specsOf(g)}
        <li class="tq-result-card">
          <div class="tq-rank tp-tabular" aria-hidden="true">{idx + 1}</div>
          <div class="tq-result-main">
            <div class="tq-result-brand">{g.brand}</div>
            <h2 class="tq-result-name"><a class="tq-result-link" href="#/guitar/{encodeURIComponent(g.id)}">{g.model}</a></h2>
            <div class="tq-result-price tp-tabular">{A.formatPrice(g)}</div>
            {#if specs.length}<div class="tq-result-specs">{specs.join(' · ')}</div>{/if}
            <ul class="tq-tags" aria-label="추천 이유">
              {#each r.reasons as x}<li class="tq-tag tq-tag-ok">{x}</li>{/each}
              {#each r.cautions as x}<li class="tq-tag tq-tag-warn">{x}</li>{/each}
            </ul>
          </div>
          <div class="tq-match" style="--pct:{r.score}" role="img" aria-label="취향 일치율 {r.score}퍼센트">
            <span class="tq-match-num tp-tabular">{r.score}%</span><span class="tq-match-cap">일치</span>
          </div>
        </li>
      {/each}
    </ol>
  {:else}
    <div class="tq-empty"><p>조건에 맞는 기타를 찾지 못했어요. 일부 답변을 '상관없어요'로 바꿔 다시 해 보세요.</p></div>
  {/if}
  <p class="tq-note">일치율은 공식 스펙이 확인된 항목만으로 계산해요. 가격은 원 통화 그대로 보여 드려요.</p>
  <div class="tq-actions">
    <button type="button" class="tq-cta" id="quizExploreBtn" onclick={explore}>내 취향순으로 전체 기타 보기</button>
    <button type="button" class="tq-ghost" id="quizRetryBtn" onclick={retry}>다시 하기</button>
  </div>
  {#if !quiz.signedIn && !quiz.isStatic}
    <div class="tq-save">
      <div><strong class="tq-save-title">결과를 계정에 저장해 둘까요?</strong>
        <p class="tq-save-desc">가입하면 좋아요·즐겨찾기와 함께 추천 결과가 남아요.</p></div>
      <a class="tq-ghost tq-save-btn" href="#/signup">회원가입</a>
    </div>
  {/if}
</div>
