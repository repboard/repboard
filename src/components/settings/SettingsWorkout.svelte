<script>
  import { slide } from 'svelte/transition';
  import { _ } from 'svelte-i18n';
  import Toggle from './Toggle.svelte';
  import {
    weeklyWorkoutGoal, cardioEnabled, weeklyCardioMinutesGoal, autoFillLastWeights,
    showCompletionSummary, autoCollapseCompleted, autoNameWorkouts,
    exerciseReorderMethod, confirmExerciseRemoval,
    bodyStatsVisible, autoGenerateWarmups, trackRpe,
    caloriesBurnedEnabled, weightStepSetting, weightUnit,
  } from '../../stores/settings.js';
  import { LtApi } from '../../lib/api.js';
  import { showError, showSuccess } from '../../stores/toast.js';
  import { confirmDialog } from '../../stores/confirmDialog.js';

  // Set videos (issue #57): nothing expires on its own, so the only honest
  // thing to do is show what they cost and make the clear-out one action.
  let clipUsage = null;
  let clearing = false;
  $: if (expanded && visible && clipUsage === null) loadClipUsage();

  async function loadClipUsage() {
    clipUsage = undefined;                       // in flight
    try { clipUsage = await LtApi.getSetMediaUsage(); }
    catch { clipUsage = { clips: 0, bytes: 0, oldest: null }; }
  }

  const fmtSize = (b) => {
    if (b >= 1024 * 1024 * 1024) return `${(b / 1024 / 1024 / 1024).toFixed(1)} GB`;
    if (b >= 1024 * 1024) return `${Math.round(b / 1024 / 1024)} MB`;
    // Anything under a megabyte still deserves a real number rather than "0 MB".
    return `${Math.max(1, Math.round(b / 1024))} KB`;
  };

  async function clearOldClips(months) {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - months);
    const before = cutoff.toISOString().slice(0, 10);
    if (!await confirmDialog({
      title: $_('settings_workout.clips.confirm_title'),
      message: $_('settings_workout.clips.confirm_msg', { values: { date: before } }),
      confirmText: $_('common.delete'),
      dangerous: true,
    })) return;
    clearing = true;
    try {
      const r = await LtApi.cleanupSetMedia(before);
      showSuccess($_('settings_workout.clips.cleared', { values: { count: r.deleted } }));
      await loadClipUsage();
    } catch (e) {
      showError(e?.message || $_('settings_workout.clips.clear_failed'));
    } finally {
      clearing = false;
    }
  }

  // A step set under the other unit is listed too, so the choice still shows.
  $: weightSteps = $weightUnit === 'kg' ? [0.5, 1, 2, 2.5, 5] : [1, 2, 2.5, 5, 10];

  export let expanded = false;
  export let visible = true;
  export let onToggle = () => {};

  // Preset names + descriptions live as data in restTones.js; translate at
  // the render site, keyed by tone id, falling back to the raw strings for
  // any preset without a key. Mirrors the BODY_STATS pattern below.
  $: TONE_LABELS = {
    classic: { name: $_('settings_workout.rest.tones.classic'), desc: $_('settings_workout.rest.tones.classic_desc') },
    bells:   { name: $_('settings_workout.rest.tones.bells'),   desc: $_('settings_workout.rest.tones.bells_desc') },
    beeper:  { name: $_('settings_workout.rest.tones.beeper'),  desc: $_('settings_workout.rest.tones.beeper_desc') },
    gym:     { name: $_('settings_workout.rest.tones.gym'),     desc: $_('settings_workout.rest.tones.gym_desc') },
    minimal: { name: $_('settings_workout.rest.tones.minimal'), desc: $_('settings_workout.rest.tones.minimal_desc') },
  };

  $: BODY_STATS = [
    { id: 'weight',  label: $_('settings_workout.body_stats.weight') },
    { id: 'bodyFat', label: $_('settings_workout.body_stats.body_fat') },
    { id: 'neck',    label: $_('settings_workout.body_stats.neck') },
    { id: 'chest',   label: $_('settings_workout.body_stats.chest') },
    { id: 'waist',   label: $_('settings_workout.body_stats.waist') },
    { id: 'hips',    label: $_('settings_workout.body_stats.hips') },
    { id: 'biceps',  label: $_('settings_workout.body_stats.biceps') },
    { id: 'thighs',  label: $_('settings_workout.body_stats.thighs') },
    { id: 'calves',  label: $_('settings_workout.body_stats.calves') },
  ];
</script>

{#if visible}
  <button class="section-toggle" on:click={onToggle}>
    <span class="si"><span class="material-symbols-rounded">fitness_center</span></span>
    <span class="section-name">{$_('settings.workout.section')}</span>
    <span class="material-symbols-rounded chevron" class:rotated={expanded}>expand_more</span>
  </button>
  {#if expanded}
    <div class="section-body" transition:slide={{ duration: 180 }}>
      <p class="sub-label">{$_('settings_workout.sections.goals')}</p>
      <div class="card">
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.goals.weekly')}</span>
            <span class="setting-hint">{$_('settings_workout.goals.weekly_desc')}</span>
          </div>
          <select class="form-select-sm" bind:value={$weeklyWorkoutGoal}>
            {#each [2,3,4,5,6,7] as n}
              <option value={n}>{$_('settings_workout.goals.weekly_option', { values: { n } })}</option>
            {/each}
          </select>
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.goals.track_cardio')}</span>
            <span class="setting-hint">{$_('settings_workout.goals.track_cardio_desc')}</span>
          </div>
          <Toggle bind:checked={$cardioEnabled} />
        </div>
        {#if $cardioEnabled}
          <div class="setting-row">
            <div class="setting-label-group">
              <span class="setting-label">{$_('settings_workout.goals.weekly_cardio')}</span>
              <span class="setting-hint">{$_('settings_workout.goals.weekly_cardio_desc')}</span>
            </div>
            <input class="form-input-sm" type="number" min="0" step="15" style="width:90px"
              bind:value={$weeklyCardioMinutesGoal} />
          </div>
        {/if}
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.goals.calorie_est')}</span>
            <span class="setting-hint">{$_('settings_workout.goals.calorie_est_desc')}</span>
          </div>
          <Toggle bind:checked={$caloriesBurnedEnabled} />
        </div>
      </div>

      <p class="sub-label">{$_('settings_workout.sections.logging')}</p>
      <div class="card">
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.autofill')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.autofill_desc')}</span>
          </div>
          <Toggle bind:checked={$autoFillLastWeights} />
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.summary')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.summary_desc')}</span>
          </div>
          <Toggle bind:checked={$showCompletionSummary} />
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.auto_collapse')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.auto_collapse_desc')}</span>
          </div>
          <Toggle bind:checked={$autoCollapseCompleted} />
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.auto_name')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.auto_name_desc')}</span>
          </div>
          <Toggle bind:checked={$autoNameWorkouts} />
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.reorder')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.reorder_desc')}</span>
          </div>
          <select class="form-select-sm" bind:value={$exerciseReorderMethod}>
            <option value="both">{$_('settings_workout.logging.reorder_both')}</option>
            <option value="drag">{$_('settings_workout.logging.reorder_drag')}</option>
            <option value="buttons">{$_('settings_workout.logging.reorder_buttons')}</option>
          </select>
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.confirm_remove')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.confirm_remove_desc')}</span>
          </div>
          <Toggle bind:checked={$confirmExerciseRemoval} />
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.warmups')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.warmups_desc')}</span>
          </div>
          <Toggle bind:checked={$autoGenerateWarmups} />
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.rpe')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.rpe_desc')}</span>
          </div>
          <Toggle bind:checked={$trackRpe} />
        </div>
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.logging.weight_step')}</span>
            <span class="setting-hint">{$_('settings_workout.logging.weight_step_desc')}</span>
          </div>
          <select class="form-select-sm" bind:value={$weightStepSetting}>
            <option value={null}>{$_('settings_workout.logging.weight_step_default', { values: { step: $weightUnit === 'kg' ? 2.5 : 5, unit: $weightUnit } })}</option>
            {#each weightSteps as step}
              <option value={step}>{step} {$weightUnit}</option>
            {/each}
            {#if $weightStepSetting && !weightSteps.includes($weightStepSetting)}
              <option value={$weightStepSetting}>{$weightStepSetting} {$weightUnit}</option>
            {/if}
          </select>
        </div>
      </div>

      <p class="sub-label">{$_('settings_workout.sections.body_measurements')}</p>
      <div class="card">
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label" style="font-size:12px;color:var(--text-3)">{$_('settings_workout.body_stats.toggle_desc')}</span>
          </div>
        </div>
        {#each BODY_STATS as stat}
          <div class="setting-row">
            <span class="setting-label">{stat.label}</span>
            <Toggle
              checked={($bodyStatsVisible || []).includes(stat.id)}
              on:change={e => {
                const cur = $bodyStatsVisible || [];
                if (e.detail) $bodyStatsVisible = [...cur, stat.id];
                else $bodyStatsVisible = cur.filter(s => s !== stat.id);
              }}
            />
          </div>
        {/each}
      </div>

      <p class="sub-label">{$_('settings_workout.sections.clips')}</p>
      <div class="card">
        <div class="setting-row">
          <div class="setting-label-group">
            <span class="setting-label">{$_('settings_workout.clips.label')}</span>
            <span class="setting-hint">
              {#if clipUsage === undefined}
                {$_('common.loading')}
              {:else if clipUsage?.clips}
                {$_('settings_workout.clips.usage', { values: { count: clipUsage.clips, size: fmtSize(clipUsage.bytes) } })}
                {#if clipUsage.oldest} · {$_('settings_workout.clips.oldest', { values: { date: clipUsage.oldest } })}{/if}
              {:else}
                {$_('settings_workout.clips.none')}
              {/if}
            </span>
          </div>
        </div>
        {#if clipUsage?.clips}
          <div class="setting-row clip-actions">
            <button class="btn btn-secondary" disabled={clearing} on:click={() => clearOldClips(6)}>
              {$_('settings_workout.clips.clear_6m')}
            </button>
            <button class="btn btn-secondary" disabled={clearing} on:click={() => clearOldClips(1)}>
              {$_('settings_workout.clips.clear_1m')}
            </button>
          </div>
        {/if}
      </div>
    </div>
  {/if}
{/if}

<style>
  /* Clear-out buttons sit side by side and wrap on a narrow phone. */
  .clip-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
</style>
