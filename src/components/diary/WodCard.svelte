<script>
  import { _ } from 'svelte-i18n';
  import { currentDate, currentSessionId } from '../../stores/workout.js';
  import { currentUser } from '../../stores/auth.js';
  import { showError } from '../../stores/toast.js';
  import { confirmDialog } from '../../stores/confirmDialog.js';
  import { BENCHMARKS, ownWeights } from '../../lib/wod-benchmarks.js';
  import { WOD_FORMATS, cleanWod, fmtClock, fmtScore, scoreKind } from '../../lib/wod.js';
  import { partTimes, timesTotal, typedClock, wodParts } from '../../lib/wod-parts.js';

  export let wod = null;
  export let onSave = async () => {};

  const FORMAT_LABEL_KEYS = {
    for_time: 'wod.format.for_time',
    amrap: 'wod.format.amrap',
    emom: 'wod.format.emom',
    ladder: 'wod.format.ladder',
  };
  const SCALING_LABEL_KEYS = {
    rx: 'wod.scaling.rx',
    scaled: 'wod.scaling.scaled',
  };

  let showForm = false;
  let saving = false;

  // Working copy for the form; the prop is only read when opening it.
  let f_benchmark = '';
  let f_name = '';
  let f_format = 'for_time';
  let f_description = '';
  let f_cap_min = '';
  let f_scaling = null;
  let f_time = '';
  let f_capped = false;
  let f_capped_reps = '';
  let f_rounds = '';
  let f_reps = '';
  let f_splits = null;  // kept while the text is corrected, dropped for another WOD

  // Number inputs bind null when cleared; treat that like ''.
  let capEl, cappedRepsEl, roundsEl, repsEl;

  const _isEmpty = (v) => v === null || v === undefined || v === '';

  function formatLabel(format) {
    const key = FORMAT_LABEL_KEYS[format];
    return key ? $_(key) : '';
  }
  function scalingLabel(scaling) {
    const key = SCALING_LABEL_KEYS[scaling];
    return key ? $_(key) : '';
  }

  $: displayWod = cleanWod(wod);
  $: displayName = displayWod ? displayWod.name || formatLabel(displayWod.format) : '';
  $: displayScore = displayWod ? fmtScore(displayWod.format, displayWod.score) : '';
  $: kind = scoreKind(f_format);

  // ── Parts, each with an optional time ────────────────────────────────
  // Typed straight into the card and saved as each box is left, like a set.
  // A box holds what was typed until that is saved.
  let drafts = {};
  let badBox = null;
  $: notes = wodParts(displayWod).notes;
  $: rows = displayWod ? partTimes(displayWod) : [];
  $: timed = timesTotal(rows);
  $: scoreSec = displayWod?.score?.time_sec ?? null;
  $: capped = displayWod?.score?.capped === true;

  async function saveTimes(box) {
    const typed = String(drafts[box] ?? '').trim();
    if (typed && typedClock(typed) === null) {
      badBox = box;
      showError($_('wod.errors.time_invalid'));
      return;
    }
    badBox = null;
    // Everything typed and not saved yet goes along, so a quick move down the
    // list can't save an older copy over the last one.
    const sent = { ...drafts };
    const read = (key, kept) => {
      if (!(key in sent)) return kept;
      const text = String(sent[key] ?? '').trim();
      return text ? typedClock(text) ?? kept : null;
    };
    const total = read('total', scoreSec);
    const next = cleanWod({
      ...displayWod,
      splits: rows.map((r, i) => ({ name: r.name, time_sec: read(i, r.time_sec) })),
      score: capped ? displayWod.score : total ? { time_sec: total } : null,
    });
    if (JSON.stringify(next) !== JSON.stringify(displayWod)) {
      try { await onSave(next); }
      catch (e) { showError(e?.message || $_('common.errors.save_failed')); return; }
    }
    // Typed again while saving: that one is still to be saved.
    for (const key of Object.keys(sent)) if (drafts[key] === sent[key] && typedClockOk(sent[key])) delete drafts[key];
    drafts = drafts;
  }
  const typedClockOk = (text) => !String(text ?? '').trim() || typedClock(text) !== null;

  function useSum() {
    drafts = { ...drafts, total: fmtClock(timed.sec) };
    saveTimes('total');
  }

  // Enter goes down the list; leaving the box saves it.
  function nextBox(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const boxes = [...e.target.closest('.wod-parts').querySelectorAll('input')];
    const next = boxes[boxes.indexOf(e.target) + 1];
    if (next) next.focus(); else e.target.blur();
  }

  // Close an open form on a date change only; a refreshed `wod` prop
  // (background save) must not discard an edit in progress.
  let _dateSeen = false;
  let _lastDate = '';
  $: if ($currentDate) {
    if (_dateSeen && $currentDate !== _lastDate) showForm = false;
    if (_dateSeen && $currentDate !== _lastDate) { drafts = {}; badBox = null; }
    _dateSeen = true;
    _lastDate = $currentDate;
  }

  // The same for another workout of that day: the form would save onto it.
  // A new day's first save giving the workout its id is not a switch.
  let _lastSession = null;
  $: {
    if (_lastSession != null && $currentSessionId !== _lastSession) showForm = false;
    if (_lastSession != null && $currentSessionId !== _lastSession) { drafts = {}; badBox = null; }
    _lastSession = $currentSessionId;
  }

  function openNew() {
    showForm = true;
    f_benchmark = '';
    f_name = '';
    f_format = 'for_time';
    f_description = '';
    f_cap_min = '';
    f_scaling = null;
    f_time = '';
    f_capped = false;
    f_capped_reps = '';
    f_rounds = '';
    f_reps = '';
    f_splits = null;
  }

  function openEdit() {
    const source = cleanWod(wod);
    if (!source) { openNew(); return; }
    showForm = true;
    f_benchmark = '';
    f_name = source.name ?? '';
    f_format = source.format ?? 'for_time';
    f_description = source.description ?? '';
    f_cap_min = source.cap_sec != null ? source.cap_sec / 60 : '';
    f_scaling = source.scaling ?? null;
    f_time = '';
    f_capped = false;
    f_capped_reps = '';
    f_rounds = '';
    f_reps = '';
    f_splits = source.splits ?? null;
    const score = source.score;
    if (score && source.format === 'for_time') {
      if (score.capped === true) {
        f_capped = true;
        f_capped_reps = score.reps != null ? score.reps : '';
      } else if (score.time_sec != null) {
        f_time = fmtClock(score.time_sec);
      }
    } else if (score && (source.format === 'amrap' || source.format === 'emom')) {
      f_rounds = score.rounds != null ? score.rounds : '';
      f_reps = score.reps != null ? score.reps : '';
    } else if (score && source.format === 'ladder') {
      f_reps = score.reps != null ? score.reps : '';
    }
  }

  function cancelForm() { showForm = false; }

  function pickBenchmark(name) {
    f_benchmark = name;
    if (!name) return;
    const b = BENCHMARKS.find((x) => x.name === name);
    if (!b) return;
    if (b.name !== f_name) f_splits = null;
    f_format = b.format;
    f_name = b.name;
    f_description = ownWeights(b.description, $currentUser?.gender) ?? '';
    f_cap_min = b.cap_sec != null ? b.cap_sec / 60 : '';
    // Scaling and score are left as they are.
  }

  function toggleScaling(value) {
    f_scaling = f_scaling === value ? null : value;
  }

  async function save() {
    // A number input that cannot parse holds unparseable text, bound as
    // empty: badInput is the only thing separating it from left blank.
    if (capEl?.validity?.badInput) { showError($_('wod.errors.cap_invalid')); return; }
    if (cappedRepsEl?.validity?.badInput) { showError($_('wod.errors.reps_invalid')); return; }
    if (roundsEl?.validity?.badInput) { showError($_('wod.errors.rounds_invalid')); return; }
    if (repsEl?.validity?.badInput) { showError($_('wod.errors.reps_invalid')); return; }

    let timeSec = null;
    if (kind === 'time' && !f_capped && !_isEmpty(f_time) && String(f_time).trim() !== '') {
      timeSec = typedClock(f_time);
      if (timeSec === null) { showError($_('wod.errors.time_invalid')); return; }
    }

    let score = null;
    if (kind === 'time') {
      if (f_capped) {
        score = { capped: true, reps: _isEmpty(f_capped_reps) ? 0 : Number(f_capped_reps) };
      } else if (timeSec !== null) {
        score = { time_sec: timeSec };
      }
    } else if (kind === 'rounds') {
      if (!_isEmpty(f_rounds) || !_isEmpty(f_reps)) {
        score = {
          rounds: _isEmpty(f_rounds) ? 0 : Number(f_rounds),
          reps: _isEmpty(f_reps) ? 0 : Number(f_reps),
        };
      }
    } else if (kind === 'reps') {
      if (!_isEmpty(f_reps)) score = { reps: Number(f_reps) };
    }

    const cleaned = cleanWod({
      format: f_format,
      name: f_name,
      description: f_description,
      cap_sec: _isEmpty(f_cap_min) ? null : Math.round(Number(f_cap_min) * 60),
      scaling: f_scaling,
      score,
      splits: partTimes({ format: f_format, description: f_description, splits: f_splits }),
    });
    if (!cleaned) { showError($_('wod.errors.invalid')); return; }

    saving = true;
    try {
      await onSave(cleaned);
      showForm = false;
    } catch (e) {
      showError(e?.message || $_('common.errors.save_failed'));
    }
    saving = false;
  }

  async function remove() {
    const ok = await confirmDialog({
      title: $_('wod.confirm.delete_title'),
      message: $_('wod.confirm.delete_msg', { values: { name: displayName } }),
      confirmText: $_('common.delete'),
      cancelText: $_('common.cancel'),
      dangerous: true,
    });
    if (!ok) return;
    try {
      await onSave(null);
    } catch (e) {
      showError(e?.message || $_('common.errors.delete_failed'));
    }
  }
</script>

<section class="wod-card">
  <header class="wod-head">
    <div class="wod-title">
      <span class="material-symbols-rounded wod-icon">timer</span>
      <span>{$_('wod.title')}</span>
    </div>
    {#if !showForm && !displayWod}
      <button class="wod-add" on:click={openNew} aria-label={$_('wod.add_aria')}>
        <span class="material-symbols-rounded">add</span>
      </button>
    {/if}
  </header>

  {#if showForm}
    <div class="wod-form">
      <div class="field">
        <label for="wod-benchmark">{$_('wod.benchmark_label')}</label>
        <select id="wod-benchmark" class="input" bind:value={f_benchmark} on:change={(e) => pickBenchmark(e.target.value)} aria-label={$_('wod.benchmark_label')}>
          <option value="">{$_('wod.benchmark_placeholder')}</option>
          {#each BENCHMARKS as b}
            <option value={b.name}>{b.name}</option>
          {/each}
        </select>
      </div>

      <div class="field">
        <label for="wod-name">{$_('wod.name_label')}</label>
        <input id="wod-name" class="input" bind:value={f_name} placeholder={$_('wod.name_placeholder')} aria-label={$_('wod.name_label')} />
      </div>

      <div class="field">
        <label for="wod-format">{$_('wod.format_label')}</label>
        <select id="wod-format" class="input" bind:value={f_format} aria-label={$_('wod.format_label')}>
          {#each WOD_FORMATS as fmt}
            <option value={fmt}>{formatLabel(fmt)}</option>
          {/each}
        </select>
      </div>

      <div class="field">
        <label for="wod-description">{$_('wod.description_label')}</label>
        <textarea id="wod-description" class="input" rows="4" bind:value={f_description} placeholder={$_('wod.description_placeholder')} aria-label={$_('wod.description_label')}></textarea>
      </div>

      <div class="field">
        <label for="wod-cap">{$_('wod.cap_label')}</label>
        <input id="wod-cap" class="input" type="number" step="0.1" min="0" bind:this={capEl} bind:value={f_cap_min} placeholder={$_('wod.cap_placeholder')} aria-label={$_('wod.cap_label')} />
      </div>

      <div class="field">
        <span class="field-label" id="wod-scaling-label">{$_('wod.scaling_label')}</span>
        <div class="scaling-toggle" role="group" aria-labelledby="wod-scaling-label">
          <button type="button" class="toggle-btn" class:active={f_scaling === 'rx'} aria-pressed={f_scaling === 'rx'} on:click={() => toggleScaling('rx')}>{$_('wod.scaling.rx')}</button>
          <button type="button" class="toggle-btn" class:active={f_scaling === 'scaled'} aria-pressed={f_scaling === 'scaled'} on:click={() => toggleScaling('scaled')}>{$_('wod.scaling.scaled')}</button>
        </div>
      </div>

      <div class="field">
        <span class="field-label">{$_('wod.score_label')}</span>
        {#if kind === 'time'}
          <label class="check-row">
            <input type="checkbox" bind:checked={f_capped} aria-label={$_('wod.hit_time_cap')} />
            <span>{$_('wod.hit_time_cap')}</span>
          </label>
          {#if f_capped}
            <div class="field">
              <label for="wod-capped-reps">{$_('wod.reps_completed_label')}</label>
              <input id="wod-capped-reps" class="input" type="number" min="0" step="1" bind:this={cappedRepsEl} bind:value={f_capped_reps} aria-label={$_('wod.reps_completed_label')} />
            </div>
          {:else}
            <div class="field">
              <label for="wod-score-time">{$_('wod.score_time_label')}</label>
              <input id="wod-score-time" class="input" type="text" inputmode="numeric" placeholder={$_('wod.score_time_placeholder')} bind:value={f_time} aria-label={$_('wod.score_time_label')} />
            </div>
          {/if}
        {:else if kind === 'rounds'}
          <div class="row">
            <div class="field field-flex">
              <label for="wod-rounds">{$_('wod.rounds_label')}</label>
              <input id="wod-rounds" class="input" type="number" min="0" step="1" bind:this={roundsEl} bind:value={f_rounds} aria-label={$_('wod.rounds_label')} />
            </div>
            <div class="field field-flex">
              <label for="wod-extra-reps">{$_('wod.extra_reps_label')}</label>
              <input id="wod-extra-reps" class="input" type="number" min="0" step="1" bind:this={repsEl} bind:value={f_reps} aria-label={$_('wod.extra_reps_label')} />
            </div>
          </div>
        {:else if kind === 'reps'}
          <div class="field">
            <label for="wod-reps">{$_('wod.reps_label')}</label>
            <input id="wod-reps" class="input" type="number" min="0" step="1" bind:this={repsEl} bind:value={f_reps} aria-label={$_('wod.reps_label')} />
          </div>
        {/if}
      </div>

      <div class="row row-actions">
        <button class="btn btn-secondary btn-sm" on:click={cancelForm} disabled={saving}>{$_('common.cancel')}</button>
        <button class="btn btn-primary btn-sm" on:click={save} disabled={saving}>{saving ? $_('common.saving') : $_('common.save')}</button>
      </div>
    </div>
  {:else if displayWod}
    <div class="wod-detail">
      <div class="wod-main">
        <div class="wod-name-row">
          <span class="wod-name">{displayName}</span>
          {#if displayWod.scaling}
            <span class="wod-badge" class:scaled={displayWod.scaling === 'scaled'}>{scalingLabel(displayWod.scaling)}</span>
          {/if}
        </div>
        <div class="wod-meta">
          <span>{formatLabel(displayWod.format)}</span>
          {#if displayWod.cap_sec}
            <span>· {fmtClock(displayWod.cap_sec)}</span>
          {/if}
        </div>
        {#if displayScore}
          <div class="wod-score">{displayScore}</div>
        {:else}
          <div class="wod-no-score">{$_('wod.no_score')}</div>
        {/if}
        {#if rows.length}
          {#if notes.length}
            <p class="wod-description">{notes.join('\n')}</p>
          {/if}
        {:else if displayWod.description}
          <p class="wod-description">{displayWod.description}</p>
        {/if}
      </div>
      <div class="wod-actions">
        <button class="wod-icon-btn" on:click={openEdit} aria-label={$_('wod.edit_aria')} title={$_('wod.edit_aria')}>
          <span class="material-symbols-rounded">edit</span>
        </button>
        <button class="wod-icon-btn wod-del" on:click={remove} aria-label={$_('wod.delete_aria')} title={$_('wod.delete_aria')}>
          <span class="material-symbols-rounded">close</span>
        </button>
      </div>
    </div>
    {#if rows.length}
      <div class="wod-parts">
        <div class="wod-parts-hint">{$_('wod.parts.hint')}</div>
        <ol class="wod-part-list">
          {#each rows as row, i}
            <li class="wod-part">
              <span class="wod-part-name" id="wod-part-{i}">{row.name}</span>
              <input class="input wod-time" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="next"
                placeholder={$_('wod.score_time_placeholder')}
                aria-label={$_('wod.parts.time_aria', { values: { part: row.name } })}
                aria-invalid={badBox === i}
                value={drafts[i] ?? fmtClock(row.time_sec ?? NaN)}
                on:input={(e) => { drafts[i] = e.target.value; }}
                on:change={() => saveTimes(i)} on:keydown={nextBox} />
            </li>
          {/each}
        </ol>
        {#if !capped}
          <div class="wod-part wod-total">
            <span class="wod-part-name">{$_('wod.parts.total')}</span>
            {#if timed.count === rows.length && timed.sec !== scoreSec}
              <button type="button" class="btn btn-ghost btn-sm" on:click={useSum}>{$_('wod.parts.use_sum', { values: { time: fmtClock(timed.sec) } })}</button>
            {/if}
            <input class="input wod-time" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="done"
              placeholder={$_('wod.score_time_placeholder')}
              aria-label={$_('wod.parts.total')}
              aria-invalid={badBox === 'total'}
              value={drafts.total ?? fmtClock(scoreSec ?? NaN)}
              on:input={(e) => { drafts.total = e.target.value; }}
              on:change={() => saveTimes('total')} on:keydown={nextBox} />
          </div>
        {/if}
      </div>
    {/if}
  {:else}
    <p class="wod-empty">{$_('wod.empty')}</p>
  {/if}
</section>

<style>
  .wod-card {
    background: var(--surface-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: 12px 14px;
    display: flex; flex-direction: column; gap: 10px;
    min-width: 0;
  }
  .wod-head {
    display: flex; align-items: center; justify-content: space-between;
    gap: 8px;
  }
  .wod-title {
    display: flex; align-items: center; gap: 8px;
    font-size: 14px; font-weight: 700; color: var(--text-1);
    min-width: 0;
  }
  .wod-icon { font-size: 18px; color: var(--accent); }
  .wod-add {
    width: 32px; height: 32px; border-radius: var(--radius-sm);
    background: var(--surface-2); border: 1px solid var(--border);
    color: var(--text-2); cursor: pointer; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
  }
  .wod-add:hover { background: var(--surface-3); color: var(--text-1); }
  .wod-add .material-symbols-rounded { font-size: 18px; }

  .wod-form { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .field-flex { flex: 1 1 0; min-width: 0; }
  .field label, .field-label {
    font-size: 12px; font-weight: 600; color: var(--text-2);
  }
  .row { display: flex; gap: 8px; }
  .row-actions { justify-content: flex-end; flex-wrap: wrap; }
  .input {
    flex: 1; min-width: 0;
    padding: 8px 10px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--text-1); font-family: inherit; font-size: 13px;
    width: 100%; box-sizing: border-box;
  }
  .input:focus { border-color: var(--accent); outline: none; }
  textarea.input { resize: vertical; line-height: 1.4; }

  .scaling-toggle { display: flex; gap: 8px; }
  .toggle-btn {
    flex: 1 1 0; min-width: 0;
    padding: 8px 10px;
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--text-1); font-family: inherit; font-size: 13px; font-weight: 600;
    cursor: pointer;
  }
  .toggle-btn.active { border-color: var(--accent); color: var(--accent); background: var(--surface-3); }

  .check-row {
    display: flex; align-items: center; gap: 8px;
    font-size: 13px; color: var(--text-1); cursor: pointer;
  }
  .check-row input { width: 16px; height: 16px; flex-shrink: 0; }

  .wod-detail {
    display: flex; align-items: flex-start; justify-content: space-between;
    gap: 8px; min-width: 0;
  }
  .wod-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .wod-name-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
  .wod-name { font-size: 14px; font-weight: 700; color: var(--text-1); overflow-wrap: anywhere; }
  .wod-badge {
    font-size: 11px; font-weight: 700; color: var(--accent);
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: 999px; padding: 2px 8px; flex-shrink: 0;
  }
  .wod-badge.scaled { color: var(--text-2); }
  .wod-meta { font-size: 12px; color: var(--text-3); font-variant-numeric: tabular-nums; }
  .wod-score { font-size: 28px; font-weight: 800; color: var(--text-1); font-variant-numeric: tabular-nums; line-height: 1.2; }
  .wod-no-score { font-size: 13px; color: var(--text-3); }
  .wod-description {
    margin: 4px 0 0; font-size: 13px; color: var(--text-2); line-height: 1.45;
    white-space: pre-line; overflow-wrap: anywhere;
  }
  .wod-parts-hint { font-size: 12px; color: var(--text-3); margin-bottom: 4px; }
  .wod-part-list { list-style: none; margin: 0; padding: 0; }
  .wod-part {
    display: flex; align-items: center; gap: 10px; min-height: 48px;
    border-top: 1px solid var(--border);
  }
  .wod-part-name { flex: 1; min-width: 0; font-size: 13px; color: var(--text-1); line-height: 1.35; overflow-wrap: anywhere; }
  .wod-time { flex: 0 0 84px; width: 84px; height: 40px; min-height: 0; margin: 5px 0; text-align: center; font-variant-numeric: tabular-nums; }
  .wod-time[aria-invalid="true"] { border-color: var(--danger); }
  .wod-total .wod-part-name { font-weight: 700; }
  .wod-actions { display: flex; gap: 4px; flex-shrink: 0; }
  .wod-icon-btn {
    width: 26px; height: 26px; padding: 0;
    background: none; border: none; cursor: pointer;
    color: var(--text-3); border-radius: var(--radius-sm);
    display: flex; align-items: center; justify-content: center;
  }
  .wod-icon-btn:hover { color: var(--text-1); background: var(--surface-3); }
  .wod-icon-btn.wod-del:hover { color: var(--danger); }
  .wod-icon-btn .material-symbols-rounded { font-size: 16px; }

  .wod-empty { margin: 0; font-size: 12px; color: var(--text-3); }
</style>
