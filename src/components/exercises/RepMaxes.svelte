<script>
  import { _ } from 'svelte-i18n';
  import { REP_MAXES } from '../../lib/rep-max.js';

  export let repMax = {};
  /** The 1RM tile (oneRmOf): a real single, else an estimate marked as one. */
  export let one = null;
  export let unit = '';
</script>

<div class="rep-max-card">
  <h3 class="rep-max-title">{$_('exercise_detail.rep_maxes')}</h3>
  <div class="rep-max-row">
    {#each REP_MAXES as n}
      {@const entry = n === 1 ? one : repMax?.[n]}
      <div class="rep-max-tile">
        <span class="rep-max-label">{n}RM</span>
        {#if entry}
          <span class="rep-max-weight">{unit ? `${entry.weight} ${unit}` : entry.weight}</span>
          <span class="rep-max-date">{entry.date}</span>
          {#if entry.estimated}<span class="rep-max-date">{$_('statistics.estimate')}</span>{:else if entry.reps > n}<span class="rep-max-date">× {entry.reps}</span>{/if}
        {:else}
          <span class="rep-max-weight">–</span>
          <span class="rep-max-date"></span>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .rep-max-card {
    margin-top: 24px;
    padding: 14px 16px;
    background: var(--surface-1); border: 1px solid var(--border);
    border-radius: var(--radius-lg);
  }
  .rep-max-title { font-size: 14px; font-weight: 700; color: var(--text-1); margin: 0 0 10px; }
  .rep-max-row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
  }
  .rep-max-tile {
    display: flex; flex-direction: column; align-items: center; gap: 2px;
    min-width: 0;
    padding: 8px 0;
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--radius-md);
    text-align: center;
  }
  .rep-max-label {
    font-size: 11px; font-weight: 700; color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .rep-max-weight {
    font-size: 14px; font-weight: 700; color: var(--text-1);
    font-variant-numeric: tabular-nums;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    max-width: 100%;
  }
  .rep-max-date {
    font-size: 10px; letter-spacing: 0; color: var(--text-3);
    font-variant-numeric: tabular-nums;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    max-width: 100%;
  }
</style>
