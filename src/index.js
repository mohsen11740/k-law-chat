const VERSION = "k-law-chat-3-no-oneai";

function json(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin"
    }
  });
}

function allowedOrigin(request, env) {
  const configured = String(env.ALLOWED_ORIGIN || "").trim();
  const origin = request.headers.get("Origin") || "";
  return configured ? configured : "*";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = allowedOrigin(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin"
      }});
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return json({
        ok: true,
        service: "k-law-chat",
        version: VERSION,
        provider: "K-Law",
        oneai_enabled: false,
        api_key_required: false,
        main_api_configured: !!env.KLAW_API,
        unity_service_configured: !!env.UNITY_SERVICE
      }, 200, origin);
    }

    if (url.pathname === "/api/status" && request.method === "GET") {
      return json({
        ok: true,
        connected: !!env.KLAW_API,
        provider: "K-Law",
        oneai_enabled: false,
        version: VERSION
      }, 200, origin);
    }

    if (!url.pathname.startsWith("/api/")) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response("K-Law Chat service is running.", {
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }

    // Unity precedents remain on their dedicated shared-core service.
    const service = url.pathname.startsWith("/api/unity-precedents/")
      ? env.UNITY_SERVICE
      : env.KLAW_API;

    if (!service || typeof service.fetch !== "function") {
      return json({
        ok: false,
        error: "ارتباط با سرویس هوش مصنوعی K-Law برقرار نیست.",
        provider: "K-Law",
        oneai_enabled: false
      }, 503, origin);
    }

    try {
      const target = new URL(url.pathname + url.search, "https://k-law.internal");
      const upstream = await service.fetch(new Request(target.toString(), request));
      const headers = new Headers(upstream.headers);
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
      headers.set("Vary", "Origin");
      headers.set("X-K-Law-Provider", "K-Law");
      headers.set("X-K-Law-Chat-Version", VERSION);
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers
      });
    } catch {
      return json({
        ok: false,
        error: "ارتباط با سرویس K-Law برقرار نشد.",
        provider: "K-Law",
        oneai_enabled: false
      }, 502, origin);
    }
  }
};
