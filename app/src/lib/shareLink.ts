// Tiny and dependency free: the router needs it in the main chunk.

/** URL length above which some apps (WhatsApp, SMS) may cut a link. */
export const SAFE_URL_LENGTH = 4000;
/** URL length up to which a QR code is still easy to scan from a screen. */
export const QR_MAX_URL_LENGTH = 1800;

// ---- URLs --------------------------------------------------------------------------------------
/** Link to the viewer. `performer` (an id of the decoded project, `p<index>`) opens straight on that performer. */
export function shareUrl(data: string, base: string, performer?: string): string {
  return `${base.replace(/#.*$/, '')}#/v/${data}${performer ? `?p=${encodeURIComponent(performer)}` : ''}`;
}

/** Id the decoded project gives performer number `index` (the `?p=` value). */
export const performerLinkId = (index: number) => `p${index}`;

export interface ShareHash {
  data: string;
  performer?: string;
}
/** Parse `#/v/<data>[?p=<id>]`. Returns undefined when it is not a share link. */
export function parseShareHash(hash: string): ShareHash | undefined {
  const m = /^#?\/v\/([^?#]*)(?:\?(.*))?$/.exec(hash);
  if (!m) return undefined;
  let performer: string | undefined;
  if (m[2]) {
    try {
      const p = new URLSearchParams(m[2]).get('p');
      if (p && /^p\d{1,5}$/.test(p)) performer = p;
    } catch {
      /* ignore a malformed query */
    }
  }
  return { data: m[1], performer };
}

/** Stable key of a show (for "remember who I am"): hash of the data part. */
export function showKey(data: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < data.length; i++) {
    h1 = Math.imul(h1 ^ data.charCodeAt(i), 16777619);
    h2 = (Math.imul(h2, 33) + data.charCodeAt(i)) | 0;
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}${data.length.toString(36)}`;
}
