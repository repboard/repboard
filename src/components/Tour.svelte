<script>
  /**
   * The welcome tour: a few cards over the Diary, each pointing at the real
   * control it describes (marked data-tour="…"). See lib/tour.js for the cards
   * and for when it starts.
   */
  import { onMount, tick, createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { portal } from '../lib/portal.js';
  import { fade } from '../lib/motion.js';
  import { trapFocus } from '../lib/focus-trap.js';
  import { closeOnBack } from '../lib/back-stack.js';
  import { TOUR_STEPS, cardTop } from '../lib/tour.js';

  const dispatch = createEventDispatcher();
  const PAD = 6;

  let at = 0;
  let spot = null;       // the lit box around the control, or null
  let top = 0;
  let card;
  $: step = TOUR_STEPS[at];
  $: last = at === TOUR_STEPS.length - 1;

  const close = () => dispatch('close');

  function findTarget() {
    for (const name of step.targets) {
      for (const el of document.querySelectorAll(`[data-tour="${name}"]`)) {
        const r = el.getBoundingClientRect();
        // A closed sidebar is still in the page, off to the left.
        if (r.width && r.height && r.right > 0 && r.left < window.innerWidth) return el;
      }
    }
    return null;
  }

  function place() {
    if (!card) return;
    const r = findTarget()?.getBoundingClientRect();
    const h = window.innerHeight;
    const seen = r && r.bottom > 0 && r.top < h;
    // Kept off the screen's edges, so the outline shows on all four sides.
    const left = seen ? Math.max(4, r.left - PAD) : 0;
    const from = seen ? Math.max(4, r.top - PAD) : 0;
    const next = seen ? {
      left, width: Math.min(window.innerWidth - 4, r.right + PAD) - left,
      top: from, height: Math.min(h - 4, r.bottom + PAD) - from,
    } : null;
    if (JSON.stringify(next) !== JSON.stringify(spot)) spot = next;
    top = cardTop({ target: seen ? r : null, cardHeight: card.offsetHeight, viewHeight: h });
  }

  async function go(to) {
    if (to >= TOUR_STEPS.length) { close(); return; }
    at = Math.max(0, to);
    await tick();
    const el = findTarget();
    // Only what scrolls with the page needs bringing into view.
    if (el && el.getBoundingClientRect().bottom > window.innerHeight - 90) el.scrollIntoView({ block: 'center' });
    place();
  }

  onMount(() => {
    go(0);
    // The Diary under it is still loading at first, and the phone can turn.
    const timer = setInterval(place, 250);
    return () => clearInterval(timer);
  });
</script>

<svelte:window on:resize={place} on:scroll={place} />

<div use:portal class="tour" class:plain={!spot} transition:fade={{ duration: 160 }}>
  {#if spot}
    <div class="tour-spot" aria-hidden="true"
      style="left:{spot.left}px;top:{spot.top}px;width:{spot.width}px;height:{spot.height}px"></div>
  {/if}
  <div class="tour-card" bind:this={card} style="top:{top}px" use:trapFocus use:closeOnBack={close}
    role="dialog" aria-modal="true" aria-labelledby="tour-title">
    <div aria-live="polite">
      <h2 class="tour-title" id="tour-title">
        <span class="material-symbols-rounded" aria-hidden="true">{step.icon}</span>
        {$_(step.titleKey)}
      </h2>
      <p class="tour-text">{$_(step.textKey)}</p>
    </div>
    <div class="tour-foot">
      <span class="tour-count">{$_('tour.count', { values: { n: at + 1, total: TOUR_STEPS.length } })}</span>
      {#if at === 0}
        <button class="btn btn-ghost" on:click={close}>{$_('tour.skip')}</button>
      {:else}
        <button class="btn btn-ghost" on:click={() => go(at - 1)}>{$_('tour.back')}</button>
      {/if}
      <button class="btn btn-primary" on:click={() => go(at + 1)}>{last ? $_('tour.done') : $_('tour.next')}</button>
    </div>
    {#if at > 0 && !last}
      <button class="tour-close" on:click={close} aria-label={$_('tour.skip')} title={$_('tour.skip')}>
        <span class="material-symbols-rounded" aria-hidden="true">close</span>
      </button>
    {/if}
  </div>
</div>

<style>
  /* Over the Trace panel (450), under a confirm dialog (600). */
  .tour { position: fixed; inset: 0; z-index: 500; }
  .tour.plain { background: rgba(0, 0, 0, .6); }
  /* The shadow is the dimming: everything but the control it's around. */
  .tour-spot {
    position: absolute; border-radius: 14px; pointer-events: none;
    box-shadow: 0 0 0 3px var(--accent), 0 0 0 200vmax rgba(0, 0, 0, .6);
  }
  .tour-card {
    position: absolute; left: 0; right: 0; margin: 0 auto;
    width: calc(100% - 32px); max-width: 360px;
    max-height: calc(100% - 32px); overflow-y: auto;
    background: var(--surface-1); border: 1px solid var(--border-strong);
    border-radius: var(--radius-xl); box-shadow: var(--shadow-lg);
    padding: 20px;
  }
  .tour-title {
    display: flex; align-items: center; gap: 10px;
    margin: 0 40px 8px 0; font-size: 17px; font-weight: 700; color: var(--text-1);
  }
  .tour-title .material-symbols-rounded { color: var(--accent); font-size: 24px; }
  .tour-text { margin: 0; font-size: 14px; line-height: 1.5; color: var(--text-2); }
  .tour-foot { display: flex; align-items: center; gap: 8px; margin-top: 18px; }
  .tour-count { flex: 1; font-size: 12px; color: var(--text-3); }
  .tour-close {
    position: absolute; top: 8px; right: 8px; width: 44px; height: 44px;
    display: grid; place-items: center; border: 0; border-radius: 50%;
    background: none; color: var(--text-3); cursor: pointer;
  }
</style>
