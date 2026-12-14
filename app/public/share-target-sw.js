// Imported by the generated service worker (workbox importScripts). Handles the Web Share Target POST of the manifest:
// keeps the shared file in a cache and sends the page to `#/open`, where the app opens it as a student.
const SHARE_CACHE = 'compas-share-target';
const SHARE_KEY = 'shared-file';

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'POST') return;
  const url = new URL(req.url);
  const base = new URL('.', self.registration.scope).pathname;
  if (url.pathname !== base + 'share-target') return;
  event.respondWith(
    (async () => {
      try {
        const form = await req.formData();
        const file = form.get('file');
        if (file && typeof file !== 'string') {
          const cache = await caches.open(SHARE_CACHE);
          await cache.put(
            new URL(SHARE_KEY, self.registration.scope).href,
            new Response(file, {
              headers: {
                'Content-Type': file.type || 'application/octet-stream',
                'X-File-Name': encodeURIComponent(file.name || 'show.compas'),
              },
            }),
          );
        }
      } catch {
        /* nothing kept: the app just opens */
      }
      return Response.redirect(new URL('#/open', self.registration.scope).href, 303);
    })(),
  );
});
