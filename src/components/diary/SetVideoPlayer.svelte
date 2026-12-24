<script>
  /**
   * SetVideoPlayer.svelte: watch a set back (issue #57).
   *
   * Two ways to get the bytes, because the two platforms differ:
   *   - Browser: point <video> straight at the route. The cookie goes with
   *     the request, the server answers byte ranges, so seeking streams
   *     rather than downloading the whole clip first.
   *   - Android: the WebView cannot put a bearer token on a <video> request,
   *     so fetch it once with auth and play from an object URL. Heavier, but
   *     a clip is capped at 200 MB and an in-app recording is far smaller.
   */
  import { createEventDispatcher, onDestroy } from 'svelte';
  import { _ } from 'svelte-i18n';
  import Sheet from '../ui/Sheet.svelte';
  import { isNative } from '../../lib/platform.js';
  import { LtApi } from '../../lib/api.js';
  import { showError } from '../../stores/toast.js';
  import { posterFromBlob } from '../../lib/video-poster.js';

  export let open = false;
  export let media = null;         // row from /api/set-media
  export let canDelete = true;
  /** "Bench Press, set 2", so a clip opened from a collapsed card has context. */
  export let subtitle = '';
  const dispatch = createEventDispatcher();

  let objectUrl = null;
  let loading = false;
  let posterUrl = null;

  $: src = media ? (isNative ? objectUrl : media.file_url) : null;

  // On Android the bytes need an authenticated fetch before they can play.
  $: if (open && media && isNative && !objectUrl && !loading) loadNative();

  async function loadNative() {
    loading = true;
    try {
      const res = await fetch(media.file_url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = await res.blob();
      objectUrl = URL.createObjectURL(bytes);
      // Without a poster the WebView shows its own play glyph over a black box.
      posterUrl = await posterFromBlob(bytes);
    } catch (e) {
      showError($_('set_video.playback_failed'));
    } finally {
      loading = false;
    }
  }

  async function remove() {
    if (!media) return;
    try {
      await LtApi.deleteSetVideo(media.id);
      dispatch('deleted', { id: media.id });
      close();
    } catch (e) {
      showError(e?.message || $_('set_video.delete_failed'));
    }
  }

  function close() {
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    open = false;
    dispatch('close');
  }

  onDestroy(() => { if (objectUrl) URL.revokeObjectURL(objectUrl); });

</script>

<Sheet bind:open title={$_('set_video.player_title')} height="auto" on:close={close}>
  <div class="vp">
    {#if subtitle}<p class="vp-sub">{subtitle}</p>{/if}
    {#if loading}
      <div class="vp-loading">{$_('set_video.loading')}</div>
    {:else if src}
      <!-- svelte-ignore a11y-media-has-caption -->
      <video class="vp-video" {src} poster={posterUrl || undefined} controls playsinline preload="metadata"></video>
    {/if}

    {#if canDelete}
      <button type="button" class="vp-delete" on:click={remove}>
        <span class="material-symbols-rounded">delete</span>{$_('set_video.delete')}
      </button>
    {/if}
  </div>
</Sheet>

<style>
  .vp { display: flex; flex-direction: column; gap: 14px; padding-bottom: 8px; }
  .vp-sub { margin: 0; font-size: 13px; color: var(--text-3); }
  .vp-video { width: 100%; max-height: 52vh; border-radius: var(--radius-md); background: #000; display: block; }
  .vp-loading { padding: 40px; text-align: center; color: var(--text-3); font-size: 14px; }

  .vp-note {
    padding: 14px; border-radius: var(--radius-md);
    background: var(--surface-2); border: 1px solid var(--border);
    display: flex; flex-direction: column; gap: 8px;
  }
  .vp-note-head { display: flex; align-items: center; gap: 8px; }
  .vp-note-head .material-symbols-rounded { font-size: 18px; color: var(--accent); }
  .vp-note-who { font-size: 13px; font-weight: 600; color: var(--text-2); }
  .vp-stamp {
    margin-left: auto; display: inline-flex; align-items: center; gap: 2px;
    padding: 4px 10px 4px 6px; border-radius: 999px;
    background: var(--accent-dim); color: var(--accent);
    font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums;
  }
  .vp-stamp .material-symbols-rounded { font-size: 16px; color: inherit; }
  .vp-note-body { margin: 0; font-size: 15px; line-height: 1.45; color: var(--text-1); }
  .vp-reply { margin: 0; font-size: 14px; color: var(--text-2); }
  .vp-reply-tag { display: block; font-size: 11px; color: var(--text-3); margin-bottom: 2px; }
  /* The send button sizes to its label and the field takes the rest, so a
     longer word in another language cannot squeeze it off the edge. */
  .vp-reply-box { display: flex; gap: 8px; align-items: stretch; }
  .vp-reply-box .input { flex: 1 1 auto; min-width: 0; }
  .vp-send {
    flex: 0 0 auto; padding: 0 16px;
    border-radius: var(--radius-md);
    background: var(--accent); color: var(--accent-text);
    font-size: 14px; font-weight: 600; white-space: nowrap;
  }
  .vp-send:disabled { opacity: 0.45; }
  .vp-nonote { margin: 0; text-align: center; font-size: 13px; color: var(--text-3); }

  .vp-compose { display: flex; flex-direction: column; gap: 8px; }
  .vp-compose-head { display: flex; align-items: center; gap: 8px; }
  .vp-compose-label { font-size: 12px; color: var(--text-3); }
  .vp-compose .vp-stamp { margin-left: 0; }
  .vp-send.wide { width: 100%; padding: 12px 16px; }

  .vp-delete {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    padding: 12px; border-radius: var(--radius-md);
    background: transparent; color: var(--danger); font-size: 14px; font-weight: 600;
  }
  .vp-delete .material-symbols-rounded { font-size: 18px; }
</style>
