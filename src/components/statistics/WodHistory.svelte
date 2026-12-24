<script>
  import { _ } from 'svelte-i18n';
  import { fmtScore } from '../../lib/wod.js';

  export let wods = [];

  const FORMAT_LABEL_KEYS = {
    for_time: 'wod_history.formats.for_time',
    amrap: 'wod_history.formats.amrap',
    emom: 'wod_history.formats.emom',
    ladder: 'wod_history.formats.ladder',
  };
  const SCALING_LABEL_KEYS = {
    rx: 'wod_history.rx',
    scaled: 'wod_history.scaled',
  };

  let expandedKeys = new Set();

  function _key(wod) {
    return wod.name + '\n' + wod.format;
  }
  function _toggle(wod) {
    const next = new Set(expandedKeys);
    const key = _key(wod);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    expandedKeys = next;
  }
  function _isBest(wod, attempt) {
    return (wod.best?.rx && attempt.workout_id === wod.best.rx.workout_id)
      || (wod.best?.scaled && attempt.workout_id === wod.best.scaled.workout_id);
  }
</script>

{#if !wods.length}
  <div class="empty-state">
    <span class="material-symbols-rounded">timer</span>
    <p>{$_('wod_history.empty')}</p>
  </div>
{:else}
  <div class="wod-list">
    {#each wods as wod (wod.name + '\n' + wod.format)}
      <div class="wod-card">
        <button
          type="button"
          class="wod-header"
          aria-expanded={expandedKeys.has(_key(wod))}
          on:click={() => _toggle(wod)}
        >
          <span class="wod-title">
            <span class="wod-name">{wod.name}</span>
            <span class="wod-meta">
              {#if FORMAT_LABEL_KEYS[wod.format]}{$_(FORMAT_LABEL_KEYS[wod.format])}{:else}{wod.format}{/if}
              · {$_('wod_history.attempts', { values: { n: wod.attempts.length } })}
            </span>
            {#if wod.best?.rx || wod.best?.scaled}
              <span class="wod-bests">
                {#if wod.best?.rx}
                  <span class="wod-best">{$_('wod_history.rx')} {fmtScore(wod.format, wod.best.rx.score)}</span>
                {/if}
                {#if wod.best?.scaled}
                  <span class="wod-best">{$_('wod_history.scaled')} {fmtScore(wod.format, wod.best.scaled.score)}</span>
                {/if}
              </span>
            {/if}
          </span>
          <span class="material-symbols-rounded wod-chev" aria-hidden="true">
            {expandedKeys.has(_key(wod)) ? 'expand_more' : 'chevron_right'}
          </span>
        </button>
        {#if expandedKeys.has(_key(wod))}
          <ul class="wod-attempts">
            {#each wod.attempts as attempt (attempt.workout_id)}
              <li class="wod-attempt">
                <span class="wod-attempt-date">{attempt.date}</span>
                {#if SCALING_LABEL_KEYS[attempt.scaling]}
                  <span class="wod-attempt-scaling">{$_(SCALING_LABEL_KEYS[attempt.scaling])}</span>
                {/if}
                <span class="wod-attempt-score">{fmtScore(wod.format, attempt.score)}</span>
                {#if _isBest(wod, attempt)}
                  <span class="material-symbols-rounded wod-best-icon" aria-hidden="true">emoji_events</span>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .empty-state {
    display: flex; flex-direction: column; align-items: center; gap: 12px;
    padding: 48px 24px; text-align: center;
    background: var(--surface-1); border: 1px solid var(--border);
    border-radius: var(--radius-lg);
  }
  .empty-state .material-symbols-rounded { font-size: 40px; color: var(--text-3); }
  .empty-state p { font-size: 13px; color: var(--text-2); margin: 0; line-height: 1.5; max-width: 32em; }

  .wod-list { display: flex; flex-direction: column; gap: 6px; }
  .wod-card { display: flex; flex-direction: column; gap: 6px; min-width: 0; }

  .wod-header {
    display: flex; align-items: flex-start; justify-content: space-between;
    padding: 12px 14px; gap: 8px; width: 100%;
    background: var(--surface-1); border: 1px solid var(--border);
    border-radius: var(--radius-md);
    font-family: inherit; text-align: left; color: var(--text-1);
    cursor: pointer;
    transition: background var(--dur-fast), border-color var(--dur-fast);
  }
  .wod-header:hover { background: var(--surface-2); border-color: var(--accent); }
  .wod-header:active { transform: scale(0.995); }

  .wod-title { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
  .wod-name {
    font-size: 14px; font-weight: 600; color: var(--text-1);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .wod-meta { font-size: 11px; color: var(--text-3); }
  .wod-bests { display: flex; flex-wrap: wrap; gap: 2px 10px; margin-top: 2px; }
  .wod-best { font-size: 13px; font-weight: 700; color: var(--accent); }
  .wod-chev { font-size: 18px; color: var(--text-3); flex-shrink: 0; }

  .wod-attempts {
    list-style: none; margin: 0; padding: 4px 14px;
    background: var(--surface-1); border: 1px solid var(--border);
    border-radius: var(--radius-md);
    display: flex; flex-direction: column;
  }
  .wod-attempt {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    padding: 8px 0; border-bottom: 1px solid var(--border);
  }
  .wod-attempt:last-child { border-bottom: none; }
  .wod-attempt-date { font-size: 12px; color: var(--text-3); }
  .wod-attempt-scaling {
    font-size: 11px; font-weight: 600; color: var(--text-2);
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--radius-full); padding: 2px 7px;
  }
  .wod-attempt-score { font-size: 13px; font-weight: 700; color: var(--text-1); margin-left: auto; }
  .wod-best-icon { font-size: 16px; color: var(--accent); flex-shrink: 0; }
</style>
