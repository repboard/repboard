<script>
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { LtApi } from '../../lib/api.js';
  import { currentUser } from '../../stores/auth.js';
  import { benchmarkList, ownWorkouts, plannedCopy } from '../../lib/load-list.js';
  import { includesFolded } from '../../lib/search-text.js';
  import { formatDay } from '../../lib/format-day.js';
  import Sheet from '../ui/Sheet.svelte';

  export let open = false;

  const dispatch = createEventDispatcher();

  const TABS = [
    { id: 'yours', key: 'load_workout.tab_yours' },
    { id: 'girls', key: 'load_workout.tab_girls' },
    { id: 'heroes', key: 'load_workout.tab_heroes' },
    { id: 'hyrox', key: 'load_workout.tab_hyrox' },
  ];
  const FORMAT_LABEL_KEYS = {
    for_time: 'wod.format.for_time',
    amrap: 'wod.format.amrap',
    emom: 'wod.format.emom',
    ladder: 'wod.format.ladder',
  };

  let search = '';
  let tab = 'girls';
  let userPickedTab = false;
  let expandedKey = null;
  let history = null;
  let recentRows = [];
  let wasOpen = false;
  let loadSeq = 0;

  function handleClose() {
    open = false;
    dispatch('close');
  }

  function pickTab(id) {
    userPickedTab = true;
    tab = id;
    search = '';
  }

  // Each opening loads both sides at once, and each may fail on its own:
  // the benchmark lists show straight away from the written benchmarks,
  // filling in scores when the history arrives.
  async function loadLists() {
    const seq = ++loadSeq;
    const [historyResult, recentResult] = await Promise.allSettled([
      LtApi.getWodHistory(),
      LtApi.getRecentWorkouts(365),
    ]);
    if (seq !== loadSeq) return;
    history = historyResult.status === 'fulfilled' ? (historyResult.value ?? null) : null;
    recentRows = recentResult.status === 'fulfilled' && Array.isArray(recentResult.value) ? recentResult.value : [];
  }

  $: if (open && !wasOpen) {
    wasOpen = true;
    loadLists();
  } else if (!open && wasOpen) {
    wasOpen = false;
    expandedKey = null;
    search = '';
  }

  $: yours = ownWorkouts(recentRows);
  $: girls = benchmarkList(history, 'girls', $currentUser?.gender);
  $: heroes = benchmarkList(history, 'heroes', $currentUser?.gender);
  $: hyrox = benchmarkList(history, 'hyrox', $currentUser?.gender);

  // Until the user picks a tab, open on Yours when there is any, else Girls.
  $: if (!userPickedTab) tab = yours.length ? 'yours' : 'girls';

  $: searching = search.trim() !== '';

  function tabLabel(id) {
    const t = TABS.find((x) => x.id === id);
    return t ? $_(t.key) : id;
  }

  function formatLabel(format) {
    const key = FORMAT_LABEL_KEYS[format];
    return key ? $_(key) : format;
  }

  // Muted lines are built here, not in the template: a space inside an
  // {#if} next to text outside it would be dropped by Svelte.
  function benchmarkMeta(b) {
    let meta = formatLabel(b.format);
    const best = b.best?.rx
      ? $_('load_workout.best', { values: { score: b.best.rx, scaling: $_('load_workout.rx') } })
      : b.best?.scaled
        ? $_('load_workout.best', { values: { score: b.best.scaled, scaling: $_('load_workout.scaled') } })
        : '';
    if (best) meta += ` · ${best}`;
    return meta;
  }

  function yoursMeta(w) {
    const parts = [];
    if (w.date) parts.push(formatDay(w.date));
    if (w.exercise_count) parts.push($_('load_workout.exercises', { values: { count: w.exercise_count } }));
    if (w.wod_name) parts.push(w.wod_name);
    return parts.join(' · ');
  }

  function lastDoneText(b) {
    return b.last_date ? $_('load_workout.last_done', { values: { date: formatDay(b.last_date) } }) : '';
  }

  function exerciseNames(w) {
    const raw = w?.workout?.exercises;
    let list = [];
    if (Array.isArray(raw)) list = raw;
    else if (typeof raw === 'string' && raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed;
      } catch { /* no readable exercises */ }
    }
    return list
      .map((ex) => (typeof ex?.exercise_name === 'string' && ex.exercise_name.trim() ? ex.exercise_name : typeof ex?.name === 'string' && ex.name.trim() ? ex.name : ''))
      .filter(Boolean);
  }

  // The text is passed in: Svelte only reruns a `$:` line for what it names.
  function matchesBenchmark(b, q) {
    return includesFolded(b.name, q) || includesFolded(b.description ?? '', q);
  }

  function matchesYours(w, q) {
    return includesFolded(w.name, q)
      || (w.wod_name && includesFolded(w.wod_name, q))
      || exerciseNames(w).some((name) => includesFolded(name, q));
  }

  $: searchYours = searching ? yours.filter((w) => matchesYours(w, search.trim())) : [];
  $: searchGirls = searching ? girls.filter((b) => matchesBenchmark(b, search.trim())) : [];
  $: searchHeroes = searching ? heroes.filter((b) => matchesBenchmark(b, search.trim())) : [];
  $: searchHyrox = searching ? hyrox.filter((b) => matchesBenchmark(b, search.trim())) : [];

  $: activeBenchmarks = tab === 'heroes' ? heroes : tab === 'hyrox' ? hyrox : girls;

  $: visibleSections = searching
    ? [
        { id: 'yours', kind: 'yours', items: searchYours },
        { id: 'girls', kind: 'benchmark', group: 'girls', items: searchGirls },
        { id: 'heroes', kind: 'benchmark', group: 'heroes', items: searchHeroes },
        { id: 'hyrox', kind: 'benchmark', group: 'hyrox', items: searchHyrox },
      ].filter((section) => section.items.length)
    : tab === 'yours'
      ? [{ id: 'yours', kind: 'yours', items: yours }]
      : [{ id: tab, kind: 'benchmark', group: tab, items: activeBenchmarks }];

  $: searchHasAny = visibleSections.length > 0;

  function benchmarkKey(group, b) {
    return `benchmark:${group}:${b.name}`;
  }

  function toggleBenchmark(group, b) {
    const key = benchmarkKey(group, b);
    userPickedTab = true; // the lists arriving late must not switch tabs now
    expandedKey = expandedKey === key ? null : key;
  }

  function toggleYours(w) {
    const key = `yours:${w.id}`;
    userPickedTab = true; // the lists arriving late must not switch tabs now
    expandedKey = expandedKey === key ? null : key;
  }

  // Loading hands the choice to the Diary; it sets `open` when done.
  function loadBenchmark(b) {
    dispatch('wod', plannedCopy(b));
  }

  function loadYours(w) {
    dispatch('workout', w.workout);
  }
</script>

<Sheet bind:open title={$_('load_workout.title')} on:close={handleClose}>
  <div class="load-workout">
    <div class="search-wrap">
      <span class="material-symbols-rounded search-icon" aria-hidden="true">search</span>
      <input
        class="search-input"
        type="search"
        bind:value={search}
        placeholder={$_('load_workout.search_placeholder')}
        aria-label={$_('load_workout.search_label')}
      />
    </div>

    <div class="tabs" role="group" aria-label={$_('load_workout.title')}>
      {#each TABS as t}
        <button
          type="button"
          class="tab"
          class:active={!searching && tab === t.id}
          aria-pressed={!searching && tab === t.id}
          on:click={() => pickTab(t.id)}
        >
          {tabLabel(t.id)}
        </button>
      {/each}
    </div>

    {#if searching && !searchHasAny}
      <p class="empty">{$_('load_workout.no_results', { values: { query: search.trim() } })}</p>
    {:else if !searching && tab === 'yours' && yours.length === 0}
      <p class="empty">{$_('load_workout.yours_empty')}</p>
    {:else}
      {#each visibleSections as section}
        {#if searching}
          <h4 class="group-title">{tabLabel(section.id)}</h4>
        {/if}
        <div class="list">
          {#each section.items as item}
            {#if section.kind === 'yours'}
              {@const w = item}
              {@const key = `yours:${w.id}`}
              <div class="entry">
                <button type="button" class="row" aria-expanded={expandedKey === key} on:click={() => toggleYours(w)}>
                  <span class="row-main">
                    <span class="row-name">{w.name}</span>
                    <span class="row-meta">{yoursMeta(w)}</span>
                  </span>
                  <span class="material-symbols-rounded row-arrow" aria-hidden="true">{expandedKey === key ? 'expand_more' : 'chevron_right'}</span>
                </button>
                {#if expandedKey === key}
                  <div class="detail">
                    {#if w.wod_name}
                      <p class="detail-line">{$_('load_workout.wod_name', { values: { name: w.wod_name } })}</p>
                    {/if}
                    {#if exerciseNames(w).length}
                      <h5 class="detail-heading">{$_('load_workout.exercise_list')}</h5>
                      <ul class="exercise-names">
                        {#each exerciseNames(w) as name, i (i)}
                          <li>{name}</li>
                        {/each}
                      </ul>
                    {/if}
                    <p class="detail-line">{$_('load_workout.times_done', { values: { count: w.times } })}</p>
                    <button type="button" class="btn btn-primary load-btn" on:click={() => loadYours(w)}>{$_('load_workout.load')}</button>
                  </div>
                {/if}
              </div>
            {:else}
              {@const b = item}
              {@const key = benchmarkKey(section.group, b)}
              <div class="entry">
                <button type="button" class="row" aria-expanded={expandedKey === key} on:click={() => toggleBenchmark(section.group, b)}>
                  <span class="row-main">
                    <span class="row-name">{b.name}</span>
                    <span class="row-meta">{benchmarkMeta(b)}</span>
                  </span>
                  <span class="material-symbols-rounded row-arrow" aria-hidden="true">{expandedKey === key ? 'expand_more' : 'chevron_right'}</span>
                </button>
                {#if expandedKey === key}
                  <div class="detail">
                    {#if b.description}
                      <p class="description">{b.description}</p>
                    {/if}
                    {#if b.best.rx}
                      <div class="detail-row"><span>{$_('load_workout.rx')}</span><strong>{b.best.rx}</strong></div>
                    {/if}
                    {#if b.best.scaled}
                      <div class="detail-row"><span>{$_('load_workout.scaled')}</span><strong>{b.best.scaled}</strong></div>
                    {/if}
                    {#if !b.count}
                      <p class="detail-line">{$_('load_workout.no_best_yet')}</p>
                    {/if}
                    {#if b.count}
                      <p class="detail-line">{$_('load_workout.times_done', { values: { count: b.count } })}</p>
                    {/if}
                    {#if lastDoneText(b)}
                      <p class="detail-line">{lastDoneText(b)}</p>
                    {/if}
                    <button type="button" class="btn btn-primary load-btn" on:click={() => loadBenchmark(b)}>{$_('load_workout.load')}</button>
                  </div>
                {/if}
              </div>
            {/if}
          {/each}
        </div>
        {#if !searching && section.id === 'yours'}
          <p class="yours-note">{$_('load_workout.yours_empty')}</p>
        {/if}
      {/each}
    {/if}
  </div>
</Sheet>

<style>
  .load-workout {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
    box-sizing: border-box;
  }

  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .search-icon {
    position: absolute;
    left: 10px;
    font-size: 20px;
    color: var(--text-3);
    pointer-events: none;
  }
  .search-input {
    flex: 1 1 0;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
    padding: 10px 10px 10px 36px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--text-1);
    font-family: inherit;
    font-size: 16px;
  }
  .search-input:focus { border-color: var(--accent); outline: none; }

  .tabs {
    display: flex;
    min-width: 0;
    border-bottom: 1px solid var(--border);
  }
  .tab {
    flex: 1 1 0;
    min-width: 0;
    padding: 10px 2px;
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    color: var(--text-3);
    font-family: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .tab.active { color: var(--accent); border-bottom-color: var(--accent); }

  .group-title {
    margin: 0;
    font-size: 13px;
    font-weight: 700;
    color: var(--text-2);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .entry {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 48px;
    width: 100%;
    box-sizing: border-box;
    padding: 10px 12px;
    background: var(--surface-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--text-1);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    min-width: 0;
  }
  .row:hover { background: var(--surface-2); }
  .row-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 0;
    min-width: 0;
  }
  .row-name {
    font-size: 14px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .row-meta {
    font-size: 12px;
    color: var(--text-3);
    overflow-wrap: anywhere;
  }
  .row-arrow { font-size: 18px; color: var(--text-3); flex-shrink: 0; }

  .detail {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    background: var(--surface-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    min-width: 0;
    box-sizing: border-box;
  }
  .description {
    margin: 0;
    font-size: 13px;
    color: var(--text-2);
    line-height: 1.45;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .detail-row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
    font-size: 13px;
    color: var(--text-2);
  }
  .detail-row strong {
    color: var(--text-1);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .detail-line {
    margin: 0;
    font-size: 13px;
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .detail-heading {
    margin: 0;
    font-size: 12px;
    font-weight: 700;
    color: var(--text-3);
  }
  .exercise-names {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .load-btn { align-self: flex-start; }

  .empty {
    margin: 0;
    padding: 16px 4px;
    font-size: 13px;
    color: var(--text-3);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .yours-note {
    margin: 0;
    font-size: 12px;
    color: var(--text-3);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
</style>
