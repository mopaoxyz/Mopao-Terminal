const APP_ORIGIN = "https://app.mopao.xyz";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

/** All visitors share one copy of each feed for FRESH_MS; an older copy still answers when the app is slow or failing. */
const FRESH_MS = 20_000;
const KEEP_SECONDS = 3600;

async function relay(url: URL, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(url.toString());
  const saved = await cache.match(key);
  const refresh = async () => {
    const upstream = await fetch(new URL(url.pathname + url.search, APP_ORIGIN).toString(), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!upstream.ok) return upstream;
    const body = await upstream.arrayBuffer();
    const headers = { "Content-Type": upstream.headers.get("content-type") || "application/json", "X-Saved-At": String(Date.now()) };
    await cache.put(key, new Response(body, { headers: { ...headers, "Cache-Control": `public, max-age=${KEEP_SECONDS}` } }));
    return new Response(body, { headers });
  };
  const send = (response: Response) => {
    const copy = new Response(response.body, response);
    copy.headers.set("Cache-Control", "no-store");
    return copy;
  };
  if (saved) {
    // Answer at once, and update the copy in the background when it is getting old.
    if (Date.now() - Number(saved.headers.get("X-Saved-At")) > FRESH_MS) ctx.waitUntil(refresh().catch(() => {}));
    return send(saved);
  }
  return send(await refresh());
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(request.url);

    // The landing has no backend of its own. Its public market widgets (live launches, market pulse) read the same public data as the app:
    // GET only, and only the markets and trenches feeds, relayed through the production app. Everything else under /api stays closed.
    if (url.pathname.startsWith("/api/")) {
      if ((request.method === "GET" || request.method === "HEAD") && /^\/api\/(markets|trenches)(\/|$)/.test(url.pathname)) {
        try {
          return await relay(url, ctx);
        } catch {
          return Response.json({ error: "service_unavailable", message: "Live market data is temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
      }
      return Response.json(
        { error: "service_unavailable", message: "Live market data is temporarily unavailable." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    const response = await env.ASSETS.fetch(request);
    if (!response.headers.get("content-type")?.includes("text/html")) {
      // Built files carry a hash in their name, so a browser never needs to ask for them again.
      if (!response.ok || !url.pathname.startsWith("/assets/")) return response;
      const file = new Response(response.body, response);
      file.headers.set("Cache-Control", "public, max-age=31536000, immutable");
      return file;
    }

    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-cache");
    headers.set("X-Robots-Tag", "index, follow");
    headers.set("Content-Security-Policy", "frame-ancestors 'self'");
    headers.set("X-Frame-Options", "SAMEORIGIN");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
