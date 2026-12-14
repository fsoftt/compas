/**
 * Android share sheet -> installed app. The manifest `share_target` posts the file to `<scope>share-target`; the service
 * worker (public/share-target-sw.js) keeps it in this cache and redirects to `#/open`, where the app picks it up.
 */
export const SHARE_CACHE = 'compas-share-target';
export const SHARE_KEY = 'shared-file';

/** The file the share sheet left (and forget it), if any. */
export async function takeSharedFile(): Promise<File | undefined> {
  try {
    if (typeof caches === 'undefined') return undefined;
    const cache = await caches.open(SHARE_CACHE);
    const key = new URL(SHARE_KEY, new URL('.', location.href)).href;
    const res = await cache.match(key);
    if (!res) return undefined;
    const name = decodeURIComponent(res.headers.get('X-File-Name') ?? '') || 'show.compas';
    const blob = await res.blob();
    await cache.delete(key);
    return new File([blob], name, { type: blob.type });
  } catch {
    return undefined;
  }
}
