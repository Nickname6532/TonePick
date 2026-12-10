<script>
  /* 가입/로그인 공용 입력 필드. 값은 부모가 소유하고, 오류 문구(error)가 있으면 aria-invalid 를 켠다. */
  let {
    id, name, type, auto, label,
    inputmode = '', placeholder = '', hint = '', toggle = false, enter = 'next',
    value = '', error = '', oninput = () => {}, onblur = () => {}
  } = $props();

  let revealed = $state(false);
  const describedBy = $derived((hint ? id + 'Hint ' : '') + id + 'Err');
</script>

<div class="ta-field">
  <label for={id} class="ta-label">{label}</label>
  {#if toggle}
    <div class="ta-pw">
      <input {id} {name} type={revealed ? 'text' : type} class="tp-input ta-input" autocomplete={auto}
        inputmode={inputmode || undefined} enterkeyhint={enter} {placeholder} aria-describedby={describedBy}
        aria-required="true" aria-invalid={error ? 'true' : undefined} autocapitalize="none" spellcheck="false"
        {value} oninput={(e) => oninput(e.currentTarget.value)} onblur={(e) => onblur(e.currentTarget.value)} />
      <button type="button" class="ta-pw-toggle" aria-pressed={revealed ? 'true' : 'false'}
        aria-label={revealed ? '비밀번호 숨김' : '비밀번호 표시'} onclick={() => (revealed = !revealed)}>{revealed ? '숨김' : '표시'}</button>
    </div>
  {:else}
    <input {id} {name} {type} class="tp-input ta-input" autocomplete={auto}
      inputmode={inputmode || undefined} enterkeyhint={enter} {placeholder} aria-describedby={describedBy}
      aria-required="true" aria-invalid={error ? 'true' : undefined} autocapitalize="none" spellcheck="false"
      {value} oninput={(e) => oninput(e.currentTarget.value)} onblur={(e) => onblur(e.currentTarget.value)} />
  {/if}
  {#if hint}<p class="ta-hint" id={id + 'Hint'}>{hint}</p>{/if}
  <p class="ta-error" class:ta-error-on={!!error} id={id + 'Err'}>{error}</p>
</div>
