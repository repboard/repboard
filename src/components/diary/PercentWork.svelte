<script>
  import { onMount } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { LtApi } from '../../lib/api.js';
  import { suggestStrengthWeights, weightStep } from '../../lib/suggest-weights.js';
  import { weightStepSetting, weightUnit } from '../../stores/settings.js';

  export let embed = false;
  // The rail and the sheet can both be on the page.
  const inputId = embed ? 'pw-line-rail' : 'pw-line';

  let text = '';
  let exerciseId = null;
  let records = [];
  let exercises = [];
  let loaded = false;
  let loadFailed = false;
  let result = null;

  // Again on each focus: the desktop rail stays open while sets are logged.
  async function load() {
    try {
      const [loadedRecords, loadedExercises] = await Promise.all([
        LtApi.getRecords(),
        LtApi.getExercises(),
      ]);
      records = Array.isArray(loadedRecords) ? loadedRecords : [];
      exercises = Array.isArray(loadedExercises) ? loadedExercises : [];
      loaded = true;
      loadFailed = false;
    } catch {
      loadFailed = !loaded;
    }
  }
  onMount(load);

  function onTextInput(event) {
    const value = event.target.value;
    if (value !== text) exerciseId = null;
    text = value;
  }

  // Neighbouring sets that are identical go on one row.
  function groupSets(sets) {
    const groups = [];
    for (const [index, set] of sets.entries()) {
      const last = groups[groups.length - 1];
      if (last && last.reps === set.reps && last.percent === set.percent && last.weight === set.weight) {
        last.count += 1;
        last.end = index + 1;
        continue;
      }
      groups.push({
        start: index + 1,
        end: index + 1,
        count: 1,
        reps: set.reps,
        percent: set.percent,
        weight: set.weight,
      });
    }
    return groups.map((group) => ({
      ...group,
      indexLabel: group.count > 1 ? `${group.start}–${group.end}` : `${group.start}.`,
      repsLabel: group.reps === null
        ? (group.count > 1 ? `${group.count} ×` : '')
        : (group.count > 1 ? `${group.count} × ${group.reps} @` : `${group.reps} @`),
      weightLabel: group.weight === 0 ? '–' : `${group.weight}`,
      showUnit: group.weight !== 0,
    }));
  }

  $: if (loaded) {
    result = suggestStrengthWeights(text, { records, exercises, step: weightStep($weightStepSetting, $weightUnit), exerciseId });
  } else {
    result = null;
  }
  $: groups = result?.ok ? groupSets(result.sets) : [];
  $: resultName = result?.match?.name ?? result?.exercise ?? '';
</script>

<div class="pw" class:pw-embed={embed}>
  <label class="pw-label" for={inputId}>{$_('gym_tools.percent_work.label')}</label>
  <input
    class="pw-input"
    id={inputId}
    type="text"
    value={text}
    on:input={onTextInput}
    on:focus={load}
    placeholder={$_('gym_tools.percent_work.placeholder')}
    autocomplete="off"
  />
  <div class="pw-result" aria-live="polite">
    {#if loadFailed}
      <p class="pw-message">{$_('gym_tools.percent_work.load_failed')}</p>
    {:else if loaded && text.trim()}
      {#if result?.ok}
        <h3 class="pw-lift">{result.match.name}</h3>
        <p class="pw-reference">{$_('gym_tools.percent_work.from_1rm', { values: { weight: result.reference.weight, unit: $weightUnit, step: result.step } })}</p>
        <ul class="pw-sets">
          {#each groups as group}
            <li class="pw-set">
              <span class="pw-set-index">{group.indexLabel}</span>
              <span class="pw-set-main">
                {#if group.repsLabel}<span class="pw-set-reps">{group.repsLabel}</span>{/if}
                <span class="pw-set-weight">{group.weightLabel}</span>
                {#if group.showUnit}<span class="pw-set-unit">{$weightUnit}</span>{/if}
                <span class="pw-set-percent">{group.percent}%</span>
              </span>
            </li>
          {/each}
        </ul>
      {:else if result?.reason === 'unclear'}
        <p class="pw-question">{$_('gym_tools.percent_work.which_lift')}</p>
        <div class="pw-candidates">
          {#each result.candidates as candidate}
            <button class="pw-candidate" type="button" on:click={() => exerciseId = candidate.id}>{candidate.name}</button>
          {/each}
        </div>
      {:else if result?.reason === 'no_records'}
        <p class="pw-message">{$_('gym_tools.percent_work.no_records', { values: { name: resultName } })}</p>
      {:else if result?.reason === 'no_match'}
        <p class="pw-message">{$_('gym_tools.percent_work.no_match', { values: { name: resultName } })}</p>
      {:else if result?.reason === 'not_understood'}
        <p class="pw-message">{$_('gym_tools.percent_work.not_understood')}</p>
      {/if}
    {/if}
  </div>
</div>

<style>
  .pw { box-sizing: border-box; width: 100%; max-width: 100%; min-width: 0; }
  .pw-label {
    font-size: 13px; font-weight: 600; color: var(--text-2);
    margin-bottom: 6px; display: block;
  }
  .pw-input {
    box-sizing: border-box; width: 100%; max-width: 100%; min-width: 0;
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--radius-md); padding: 10px 14px;
    color: var(--text-1); font-size: 16px; font-family: inherit; outline: none;
  }
  .pw-input:focus { border-color: var(--accent); }
  .pw-input::placeholder { color: var(--text-3); }
  .pw-result { margin-top: 12px; min-width: 0; }
  .pw-lift {
    margin: 0 0 4px; font-size: 16px; font-weight: 700; color: var(--text-1);
    overflow-wrap: anywhere;
  }
  .pw-reference, .pw-message, .pw-question {
    margin: 0; font-size: 13px; line-height: 1.5; color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .pw-question { font-weight: 700; color: var(--text-1); margin-bottom: 8px; }
  .pw-sets {
    list-style: none; margin: 12px 0 0; padding: 0;
    display: flex; flex-direction: column; gap: 6px; min-width: 0;
  }
  .pw-set {
    box-sizing: border-box; max-width: 100%; min-width: 0;
    display: flex; align-items: baseline; gap: 10px;
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--radius-md); padding: 10px 12px;
  }
  .pw-set-index {
    flex-shrink: 0; min-width: 2.2em; text-align: right;
    font-size: 12px; font-weight: 600; color: var(--text-3);
  }
  .pw-set-main {
    flex: 1; min-width: 0;
    display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px;
  }
  .pw-set-reps, .pw-set-weight {
    font-size: 20px; font-weight: 800; color: var(--text-1);
    overflow-wrap: anywhere;
  }
  .pw-set-unit { font-size: 20px; font-weight: 600; color: var(--text-2); }
  .pw-set-percent { font-size: 13px; font-weight: 600; color: var(--text-3); }
  .pw-candidates { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .pw-candidate {
    box-sizing: border-box; width: 100%; min-width: 0; min-height: 40px;
    padding: 10px 12px;
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--text-1); font-family: inherit; font-size: 14px; font-weight: 600;
    text-align: left; cursor: pointer; overflow-wrap: anywhere;
    transition: border-color var(--dur-fast), background var(--dur-fast), color var(--dur-fast);
  }
  .pw-candidate:hover { border-color: var(--accent); background: var(--accent-dim); color: var(--text-1); }
  .pw-embed .pw-label {
    font-size: 11px; color: var(--text-3);
    text-transform: uppercase; letter-spacing: 0.04em;
  }
  .pw-embed .pw-input { padding: 6px 8px; font-size: 13px; }
  .pw-embed .pw-lift { font-size: 14px; }
  .pw-embed .pw-set-reps, .pw-embed .pw-set-weight, .pw-embed .pw-set-unit { font-size: 17px; }
  .pw-embed .pw-candidate { min-height: 40px; font-size: 13px; }
</style>
