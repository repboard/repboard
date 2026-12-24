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

  .vp-delete {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    padding: 12px; border-radius: var(--radius-md);
    background: transparent; color: var(--danger); font-size: 14px; font-weight: 600;
  }
  .vp-delete .material-symbols-rounded { font-size: 18px; }
</style>
