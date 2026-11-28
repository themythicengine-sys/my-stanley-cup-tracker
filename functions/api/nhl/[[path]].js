/**
 * Cloudflare Pages Function: same-origin, read-only proxy for the two NHL feeds
 * used by this app. This avoids browser CORS restrictions without relying on
 * a public third-party CORS relay in the deployed app.
 */
export async function onRequest({ request, params }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }

  const raw = params.path;
  const path = (Array.isArray(raw) ? raw : [raw]).filter(Boolean).join('/');
  const allowed = path === 'standings/now' || /^schedule\/\d{4}-\d{2}-\d{2}$/.test(path);
  if (!allowed) return new Response('Not found', { status: 404 });

  const incoming = new URL(request.url);
  const upstream = `https://api-web.nhle.com/v1/${path}${incoming.search}`;
  try {
    const response = await fetch(upstream, {
      method: request.method,
      headers: { Accept: 'application/json' },
      cf: { cacheTtl: 30, cacheEverything: true }
    });
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'public, max-age=20, s-maxage=30, stale-while-revalidate=60');
    headers.set('Content-Type', 'application/json; charset=utf-8');
    headers.set('X-Data-Source', 'NHL public web API');
    return new Response(response.body, { status: response.status, headers });
  } catch (error) {
    return new Response(JSON.stringify({ error: 'NHL data source unavailable', detail: String(error) }), {
      status: 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
}
