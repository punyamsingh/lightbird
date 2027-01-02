/**
 * The page part: opens private media in a `<lightbird-player>` and gets a new address when one expires.
 * `show` gets what the viewer should hear: `null`, `signed_out`, `no_access` or `unavailable`.
 */
export function playPrivateMedia(player, show) {
  let current = null;

  async function askForAddress(id, signal) {
    const response = await fetch(`/api/media/${encodeURIComponent(id)}/address`, { signal, cache: 'no-store' });
    if (response.ok) return response.json();
    throw Object.assign(new Error('No address'), { outcome: { 401: 'signed_out', 404: 'no_access' }[response.status] });
  }

  player.renewSource = async ({ mediaId, signal }) => {
    try {
      const { url } = await askForAddress(mediaId, signal);
      return url;
    } catch (error) {
      if (signal.aborted) throw error;
      show(error.outcome ?? 'unavailable');
      // `null` is final. After an error the viewer can try again, which helps once they have signed in.
      if (error.outcome === 'no_access') return null;
      throw error;
    }
  };

  // A new address or the Retry button of the player has helped, so what was wrong before is over.
  player.addEventListener('loadeddata', () => show(null));

  async function open(id) {
    const request = current = { id };
    show(null);
    try {
      const { url, mediaOrigin } = await askForAddress(id);
      if (current !== request) return;
      // The address is the permission. Without this rule, the video element would also send the bucket
      // the cookies of its site, which can include those of this page.
      player.requests = { rules: [{ origins: [mediaOrigin], credentials: 'omit' }] };
      player.mediaId = id;
      player.src = url;
    } catch (error) {
      if (current === request) show(error.outcome ?? 'unavailable');
    }
  }

  return {
    /** Opens a video. For the one that is open, playback goes on where it was. */
    open,
    /** Goes on after the viewer has signed in again. */
    resume: () => current ? open(current.id) : Promise.resolve(),
    close() {
      current = null;
      show(null);
      player.removeAttribute('src');
      player.mediaId = '';
    },
  };
}
