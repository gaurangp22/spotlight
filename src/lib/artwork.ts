const APPLE_BUCKETS = [100, 150, 300, 600, 1200] as const;
const TMDB_BUCKETS = [92, 185, 342, 500, 780] as const;

const APPLE_RE = /(mzstatic\.com\/.*\/)\d+x\d+(bb\.(?:jpg|png|webp))(?=$|[?#])/i;
const TMDB_RE = /(image\.tmdb\.org\/t\/p\/)w\d+\//i;

function pickBucket(buckets: readonly number[], targetPx: number): number {
  const needed = Math.ceil(targetPx);
  if (!Number.isFinite(needed) || needed <= buckets[0]) return buckets[0];
  for (let i = 0; i < buckets.length; i++) {
    if (buckets[i] >= needed) return buckets[i];
  }
  return buckets[buckets.length - 1];
}

/**
 * Rewrites known CDN artwork URLs (Apple mzstatic, TMDB) to the smallest crisp bucket
 * >= `targetPx` so thumbnails and blurred backdrops avoid decoding oversized bitmaps.
 * Leaves local `file:`/`data:` URIs and unknown hosts untouched.
 */
export function sizedArtworkUrl(uri: string | undefined, targetPx: number): string | undefined {
  if (!uri || uri.startsWith('data:') || uri.startsWith('file:')) return uri;
  if (!Number.isFinite(targetPx) || targetPx <= 0) return uri;
  if (APPLE_RE.test(uri)) {
    const size = pickBucket(APPLE_BUCKETS, targetPx);
    return uri.replace(APPLE_RE, `$1${size}x${size}$2`);
  }
  if (TMDB_RE.test(uri)) {
    const size = pickBucket(TMDB_BUCKETS, targetPx);
    return uri.replace(TMDB_RE, `$1w${size}/`);
  }
  return uri;
}
