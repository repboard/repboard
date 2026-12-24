<script>
  import { createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { slide } from 'svelte/transition';
  import ExerciseCard from './ExerciseCard.svelte';
  import { getCollapseState, setCollapsed } from '../../lib/cardCollapse.js';

  export let exercises = [];
  export let startIdx = 0;
  export let supersetId = null;
  export let targetSets = 1;
  export let unit = 'lbs';
  export let autoCollapse = false;
  export let date = '';
  // The workout is finished: the volume chip compares whole sessions.
  export let workoutDone = false;
  // PR flags map keyed by global exercise position (startIdx + offset).
  // SupersetCard slices it per member when rendering each ExerciseCard.
  export let prFlagsByIdx = {};
  $: rowKey = `ss:${supersetId}`;

  const dispatch = createEventDispatcher();

  $: isSingle = exercises.length <= 1;
  $: allDone = exercises.every(ex =>
    (ex.sets || []).length > 0 && (ex.sets || []).every(s => s.completed)
  );
  $: totalSets = exercises.reduce((sum, ex) => sum + (ex.sets?.length || 0), 0);
  $: completedSets = exercises.reduce((sum, ex) => sum + (ex.sets?.filter(s => s.completed).length || 0), 0);
  $: progress = totalSets === 0 ? 'none' : allDone ? 'done' : completedSets > 0 ? 'partial' : 'none';

  // Auto-collapse when the whole superset round is done. Signature-gated so
  // re-expanding by tap doesn't snap back closed on the next save tick,
  // and respects an explicit "expanded" state from storage so leaving and
  // returning to the page doesn't re-close a card the user deliberately
  // reopened.
  let expanded = true;
  let _autoCollapsedSignature = '';
  $: {
    if (autoCollapse && !isSingle && allDone && totalSets > 0) {
      const sig = exercises.map(e => (e.sets || []).map(s => s.completed ? '1' : '0').join('')).join('|');
      if (_autoCollapsedSignature !== sig) {
        _autoCollapsedSignature = sig;
        if (getCollapseState(date, rowKey) !== 'expanded') {
          _setExpanded(false);
        }
      }
    }
  }

  // Persisted collapse (survives page navigation). Three-state:
  //   'collapsed' → apply closed
  //   'expanded'  → apply open (explicit user intent — no auto-collapse)
  //   null        → keep default (open)
  let _initialExpandedApplied = false;
  $: if (date && rowKey && !_initialExpandedApplied) {
    _initialExpandedApplied = true;
    const state = getCollapseState(date, rowKey);
    if (state === 'collapsed') expanded = false;
    else if (state === 'expanded') expanded = true;
  }
  function _setExpanded(next) {
    expanded = next;
    setCollapsed(date, rowKey, !next);
  }
</script>

{#if isSingle}
  <ExerciseCard
    exercise={exercises[0]}
    idx={startIdx}
    {unit}
    {date}
    {workoutDone}
    {autoCollapse}
    on:update={e => dispatch('update', { idx: startIdx, exercise: e.detail })}
    on:remove={() => dispatch('remove', { idx: startIdx })}
  />
{:else}
  <div class="superset-card" class:all-done={allDone} data-progress={progress}>
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <div class="superset-header" on:click={() => _setExpanded(!expanded)} role="button" tabindex="0">
      <div class="superset-badge">
        <span class="material-symbols-rounded ss-icon">link</span>
        <span class="ss-label">{$_('superset_card.superset')}</span>
        <span class="ss-count">{exercises.length} exercises</span>
      </div>
      <div class="ss-meta">
        <span class="ss-progress">{completedSets}/{totalSets} sets</span>
        <button class="ss-remove-btn tap" on:click|stopPropagation={() => dispatch('removeSuperset', supersetId)} title="Remove entire superset">
          <span class="material-symbols-rounded">close</span>
        </button>
        <span class="material-symbols-rounded ss-chevron" class:rotated={!expanded}>expand_more</span>
      </div>
    </div>

    {#if expanded}
      <div class="superset-exercises" transition:slide={{ duration: 180 }}>
        {#each exercises as ex, i (ex.exercise_id || i)}
          <div class="ss-exercise">
            <div class="ss-connector">
              {#if i < exercises.length - 1}
                <div class="connector-line"></div>
              {/if}
              <div class="connector-dot"></div>
            </div>
            <div class="ss-exercise-content">
              <ExerciseCard
                exercise={ex}
                idx={startIdx + i}
                {unit}
                {date}
                {workoutDone}
                {autoCollapse}
                canMoveUp={i > 0}
                canMoveDown={i < exercises.length - 1}
                prSetIndices={prFlagsByIdx[startIdx + i]}
                on:update={e => dispatch('update', { idx: startIdx + i, exercise: e.detail })}
                on:remove={() => dispatch('remove', { idx: startIdx + i })}
                on:menu={() => dispatch('menu', { idx: startIdx + i })}
                on:info={() => dispatch('info', { idx: startIdx + i })}
                on:moveUp={() => dispatch('moveWithinSuperset', { supersetId, fromIdx: i, toIdx: i - 1 })}
                on:moveDown={() => dispatch('moveWithinSuperset', { supersetId, fromIdx: i, toIdx: i + 1 })}
              />
            </div>
          </div>
        {/each}

        <button class="ss-add-exercise" on:click={() => dispatch('addToSuperset', supersetId)}>
          <span class="material-symbols-rounded">add</span>
          Add exercise to superset
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .superset-card {
    /* 1px, not 2px — every px here comes straight out of each member's
       SetRow grid on a phone (see .ss-connector / .ss-exercise-content
       below + issue #75). The frame is still visible against
       var(--bg); it doesn't need the extra px to read as a border. */
    border: 1px solid var(--border);
    border-radius: var(--radius-xl);
    overflow: hidden;
    background: var(--bg);
    transition: border-color var(--dur-fast), box-shadow var(--dur-fast);
  }
  .superset-card[data-progress='partial'] {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent-dim);
  }
  .superset-card.all-done { border-color: var(--success); box-shadow: 0 0 0 1px color-mix(in srgb, var(--success) 20%, transparent); }

  .superset-header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 10px 14px; width: 100%;
    background: linear-gradient(135deg, var(--accent-dim), transparent);
    border: none; border-bottom: 1px solid var(--border);
    color: inherit; font-family: inherit; cursor: pointer;
    transition: background var(--dur-fast);
  }
  .superset-header:hover { background: linear-gradient(135deg, var(--accent-dim), var(--surface-2)); }
  .superset-badge { display: flex; align-items: center; gap: 6px; }
  .ss-icon { font-size: 16px; color: var(--accent); }
  .ss-label { font-size: 12px; font-weight: 700; color: var(--accent); text-transform: uppercase; letter-spacing: 0.06em; }
  .ss-count { font-size: 11px; color: var(--text-3); }

  .ss-meta { display: flex; align-items: center; gap: 8px; }
  .ss-progress { font-size: 12px; color: var(--text-3); }
  .ss-chevron {
    color: var(--text-3); font-size: 20px;
    transition: transform 0.2s ease;
  }
  .ss-chevron.rotated { transform: rotate(-90deg); }
  .ss-remove-btn {
    background: none; border: none; cursor: pointer;
    color: var(--text-3); padding: 2px;
    border-radius: var(--radius-xs);
    display: flex; align-items: center;
    transition: color var(--dur-fast);
  }
  .ss-remove-btn:hover { color: var(--danger); }
  .ss-remove-btn .material-symbols-rounded { font-size: 18px; }

  /* Right padding trimmed from 8px to 0 (issue #75) — the card's own
     border + border-radius already give enough visual breathing room
     on the right edge without also taxing every set row's width. */
  .superset-exercises { padding: 8px 0 8px 0; }

  .ss-exercise { display: flex; gap: 0; }

  /* Weight's ± step buttons take ~48px out of every SetRow (2 buttons +
     their flex gaps) — the single biggest chunk of a set-field's own
     internal chrome. A superset's frame (connector + borders, trimmed
     above but still non-zero) already eats into the same row before
     the two fr columns get split, so at phone widths there's often
     nothing left for the actual number once these buttons take their
     share too (issue #75). Hiding them only inside a superset — where
     the width is genuinely gone, not just tight — keeps the tap-to-
     bump convenience everywhere else; a weight can still always be
     typed directly. :global() reaches through SetRow/ExerciseCard's
     component boundaries since .step-btn is a plain DOM class, not
     scoped to this file. */
  :global(.superset-card .step-btn) { display: none; }

  /* 28px → 10px (issue #75). Still comfortably wider than the 8px dot
     + 2px line it holds; the room it gave up went to whichever
     SetRow member is tightest for space, which on a phone is every
     one of them once RPE tracking is on. */
  .ss-connector {
    display: flex; flex-direction: column; align-items: center;
    width: 10px; flex-shrink: 0; position: relative; padding-top: 20px;
  }
  .connector-dot {
    width: 8px; height: 8px; border-radius: 50%;
    background: var(--accent); z-index: 1; flex-shrink: 0;
  }
  .connector-line {
    position: absolute; top: 28px; width: 2px;
    height: calc(100% - 8px); background: var(--accent-dim);
  }

  /* Right padding trimmed from 8px to 0 (issue #75) — same reasoning
     as .superset-exercises above. */
  .ss-exercise-content { flex: 1; min-width: 0; padding: 4px 0 4px 0; }

  .ss-add-exercise {
    display: flex; align-items: center; justify-content: center; gap: 6px;
    /* Left margin matches .ss-connector's width (10px, was 28px) so this
       still lines up under the exercise content rather than the
       connector column; right margin/width follow .ss-exercise-content's
       now-0 right padding (issue #75). */
    width: calc(100% - 10px); margin: 6px 0 6px 10px; padding: 10px;
    background: var(--surface-2); border: 1px dashed var(--accent-dim);
    border-radius: var(--radius-md);
    color: var(--accent); font-size: 13px; font-weight: 600;
    cursor: pointer; transition: all var(--dur-fast);
  }
  .ss-add-exercise:hover { background: var(--accent-dim); border-color: var(--accent); }
  .ss-add-exercise .material-symbols-rounded { font-size: 18px; }
</style>
