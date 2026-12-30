<script>
  // Choose the exercise this one is merged into. The likely ones show first;
  // searching looks through the whole library.
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import Sheet from '../ui/Sheet.svelte';
  import { LtApi } from '../../lib/api.js';
  import { findExercises } from '../../lib/exercise-aliases.js';
  import { mergeSuggestions, moveSetting } from '../../lib/merge-exercise.js';
  import { confirmDialog } from '../../stores/confirmDialog.js';
  import { showError, showSuccess } from '../../stores/toast.js';
  import { exerciseLoadTypes, exerciseSetTypes, exerciseDistanceUnits, favoriteExercises } from '../../stores/settings.js';

  export let open = false;
  export let exercise = null;
  export let workouts = 0;

  const dispatch = createEventDispatcher();
  let library = [];
  let usage = {};
  let search = '';
  let loading = false;
  let busy = false;

  $: if (open) start();
  async function start() {
    search = '';
    loading = true;
    try { [library, usage] = await Promise.all([LtApi.getExercises(), LtApi.getExerciseUsage().catch(() => ({}))]); }
    catch (e) { showError(e.message); }
    loading = false;
  }

  $: shown = !exercise ? [] : search.trim()
    ? findExercises(library.filter(e => e.id !== exercise.id), search).slice(0, 50)
    : mergeSuggestions(exercise, library);

  async function choose(into) {
    if (busy) return;
    if (!await confirmDialog({
      title: $_('merge_exercise.confirm_title', { values: { name: into.name } }),
      message: $_(exercise.is_global ? 'merge_exercise.confirm_msg' : 'merge_exercise.confirm_msg_own',
        { values: { from: exercise.name, into: into.name, n: workouts } }),
      confirmText: $_('merge_exercise.merge'), dangerous: true,
    })) return;
    busy = true;
    try {
      const done = await LtApi.mergeExercise(exercise.id, into.id);
      for (const store of [exerciseLoadTypes, exerciseSetTypes, exerciseDistanceUnits, favoriteExercises]) {
        store.update(v => moveSetting(v, exercise.id, into.id));
      }
      showSuccess($_('merge_exercise.done', { values: { n: done.workouts, into: into.name } }));
      open = false;
      dispatch('merged', into);
    } catch (e) { showError(e.message); }
    busy = false;
  }
</script>

<Sheet bind:open title={$_('merge_exercise.title')} height="full">
  <div class="merge">
    <p class="hint">{$_('merge_exercise.hint', { values: { name: exercise?.name || '' } })}</p>
    <input class="search-input" type="search" placeholder={$_('merge_exercise.search')} aria-label={$_('merge_exercise.search')} bind:value={search} />
    {#if loading}
      <p class="none">{$_('common.loading')}</p>
    {:else}
      {#if !search.trim() && shown.length}<h3>{$_('merge_exercise.likely')}</h3>{/if}
      {#each shown as e (e.id)}
        <button class="row" disabled={busy} on:click={() => choose(e)}>
          <span class="name">{e.name}</span>
          {#if usage[e.id]?.count}
            <span class="count">{$_('merge_exercise.logged', { values: { n: usage[e.id].count } })}</span>
          {/if}
        </button>
      {:else}
        <p class="none">{$_(search.trim() ? 'merge_exercise.no_match' : 'merge_exercise.no_likely')}</p>
      {/each}
    {/if}
  </div>
</Sheet>

<style>
  .merge { display: flex; flex-direction: column; gap: 8px; }
  .search-input {
    width: 100%; box-sizing: border-box; margin: 4px 0; padding: 10px 12px;
    background: var(--surface-2); color: var(--text-1);
    border: 1px solid var(--border); border-radius: var(--radius-md);
    font-family: inherit; font-size: 16px;
  }
  .search-input:focus { border-color: var(--accent); outline: none; }
  .hint, .none { color: var(--text-2); font-size: 0.9rem; margin: 0; line-height: 1.45; }
  .none { padding: 12px 0; }
  h3 { font-size: 0.8rem; color: var(--text-2); margin: 8px 0 0; }
  .row {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    width: 100%; min-height: 48px; padding: 10px 14px; text-align: left;
    background: var(--surface-1); border: 1px solid var(--border); border-radius: 12px; color: var(--text-1);
  }
  .row:hover { background: var(--surface-2); }
  .name { font-weight: 600; }
  .count { color: var(--text-2); font-size: 0.8rem; white-space: nowrap; }
</style>
