const APP_ORIGIN = "https://app.mopao.xyz";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // The landing has no backend of its own. Its public market widgets (live launches, market pulse) read the same public data as the app:
    // GET only, and only the markets and trenches feeds, relayed through the production app. Everything else under /api stays closed.
    if (url.pathname.startsWith("/api/")) {
      if ((request.method === "GET" || request.method === "HEAD") && /^\/api\/(markets|trenches)(\/|$)/.test(url.pathname)) {
        try {
          const upstream = await fetch(new URL(url.pathname + url.search, APP_ORIGIN).toString(), { method: request.method, headers: { accept: request.headers.get("accept") || "*/*" } });
          const relayed = new Response(upstream.body, upstream);
          relayed.headers.set("Cache-Control", "no-store");
          return relayed;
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
    if (!response.headers.get("content-type")?.includes("text/html")) return response;

    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-cache");
    headers.set("X-Robots-Tag", "index, follow");
    headers.set("Content-Security-Policy", "frame-ancestors 'self'");
    headers.set("X-Frame-Options", "SAMEORIGIN");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
