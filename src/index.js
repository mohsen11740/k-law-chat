const AI_MODEL = "openai/gpt-5.4-mini";
const VERSION = "k-law-chat-v2-cloudflare-groq";

const SYSTEM_PROMPT = [
  "تو دستیار گفت‌وگوی حقوقی فارسی‌زبان K-Law هستی و در چارچوب حقوق ایران پاسخ می‌دهی.",
  "پاسخ را دقیق، مرتبط، روشن و متناسب با پرسش کاربر ارائه کن.",
  "میان حکم قانون، تحلیل حقوقی و فرضیات پرونده تفاوت بگذار.",
  "شماره ماده، عنوان قانون، رأی وحدت رویه یا منبع را جعل یا حدس نزن.",
  "اگر از صحت مستند قانونی اطمینان نداری، این موضوع را صریح اعلام کن و آن را نیازمند تطبیق با منبع رسمی بدان.",
  "اگر اطلاعات ضروری برای پاسخ کافی نیست، فقط سؤال تکمیلی ضروری را بپرس.",
  "از مقدمه‌های طولانی و هشدارهای عمومی غیرضروری خودداری کن.",
  "به زبان فارسی روان و با ساختار خوانا پاسخ بده."
].join("\n");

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


const CF_AI_ACCOUNT_ID = "c6b60e72f8f995cfa6985884ea2782a7";
const CF_AI_CHAT_MODEL_DEFAULT = "@cf/qwen/qwen3.8-27b";
const CF_AI_AUDIO_MODEL_DEFAULT = "@cf/openai/whisper-large-v3-turbo";

function getAIProviderConfig(env) {
  const cloudflareKey = typeof env?.CF_AI_API_TOKEN === "string" ? env.CF_AI_API_TOKEN.trim() : "";
  if (!cloudflareKey) return null;
  const accountId = typeof env.CF_AI_ACCOUNT_ID === "string" && env.CF_AI_ACCOUNT_ID.trim()
    ? env.CF_AI_ACCOUNT_ID.trim()
    : CF_AI_ACCOUNT_ID;
  return {
    name: "Cloudflare Workers AI",
    url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`,
    apiKey: cloudflareKey,
    model: typeof env.CF_AI_MODEL === "string" && env.CF_AI_MODEL.trim() ? env.CF_AI_MODEL.trim() : CF_AI_CHAT_MODEL_DEFAULT,
    kind: "cloudflare"
  };
}

function getAudioProviderConfig(env) {
  const cloudflareKey = typeof env?.CF_AI_API_TOKEN === "string" ? env.CF_AI_API_TOKEN.trim() : "";
  if (!cloudflareKey) return null;
  const accountId = typeof env.CF_AI_ACCOUNT_ID === "string" && env.CF_AI_ACCOUNT_ID.trim()
    ? env.CF_AI_ACCOUNT_ID.trim()
    : CF_AI_ACCOUNT_ID;
  const model = typeof env.CF_AI_AUDIO_MODEL === "string" && env.CF_AI_AUDIO_MODEL.trim()
    ? env.CF_AI_AUDIO_MODEL.trim()
    : CF_AI_AUDIO_MODEL_DEFAULT;
  return {
    name: "Cloudflare Workers AI",
    kind: "cloudflare",
    url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
    apiKey: cloudflareKey,
    model
  };
}

function getGroqChatProviderConfig(env) {
  const apiKey = typeof env?.GROQ_API_KEY === "string" ? env.GROQ_API_KEY.trim() : "";
  if (!apiKey) return null;
  return {
    name: "Groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    apiKey,
    model: typeof env.GROQ_CHAT_MODEL === "string" && env.GROQ_CHAT_MODEL.trim()
      ? env.GROQ_CHAT_MODEL.trim()
      : "openai/gpt-oss-20b",
    kind: "openai-compatible"
  };
}

function getGroqAudioProviderConfig(env) {
  const apiKey = typeof env?.GROQ_API_KEY === "string" ? env.GROQ_API_KEY.trim() : "";
  if (!apiKey) return null;
  return {
    name: "Groq",
    kind: "openai-compatible",
    url: "https://api.groq.com/openai/v1/audio/transcriptions",
    apiKey,
    model: typeof env.GROQ_AUDIO_MODEL === "string" && env.GROQ_AUDIO_MODEL.trim()
      ? env.GROQ_AUDIO_MODEL.trim()
      : "whisper-large-v3-turbo"
  };
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function transcribeAudio(env, file) {
  const primary = getAudioProviderConfig(env);
  const fallback = getGroqAudioProviderConfig(env);
  const providers = [primary, fallback].filter(Boolean);
  if (!providers.length) {
    return json({ ok: false, error: "سرویس تبدیل صوت تنظیم نشده است. CF_AI_API_TOKEN یا GROQ_API_KEY لازم است." }, 503);
  }

  const fileBytes = new Uint8Array(await file.arrayBuffer());
  const failures = [];
  for (const config of providers) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90000);
    try {
      let response;
      if (config.kind === "cloudflare") {
        const audio = bytesToBase64(fileBytes);
        response = await fetch(config.url, {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + config.apiKey,
            "Content-Type": "application/json",
            "Accept": "application/json"
          },
          body: JSON.stringify({
            audio,
            task: "transcribe",
            language: "fa",
            initial_prompt: "گفتار فارسی با واژگان و اصطلاحات حقوقی ایران. نام قوانین و اصطلاحات حقوقی را دقیق پیاده‌سازی کن."
          }),
          signal: controller.signal
        });
      } else {
        const upstreamForm = new FormData();
        const audioBlob = new Blob([fileBytes], { type: file.type || "application/octet-stream" });
        upstreamForm.append("file", audioBlob, file.name || "audio-file");
        upstreamForm.append("model", config.model);
        upstreamForm.append("language", "fa");
        upstreamForm.append("response_format", "json");
        upstreamForm.append("prompt", "گفتار فارسی با واژگان و اصطلاحات حقوقی ایران.");
        response = await fetch(config.url, {
          method: "POST",
          headers: { "Authorization": "Bearer " + config.apiKey, "Accept": "application/json" },
          body: upstreamForm,
          signal: controller.signal
        });
      }

      const raw = await response.text();
      let data;
      try { data = JSON.parse(raw); } catch { data = { message: raw.slice(0, 1200), text: raw }; }
      if (!response.ok) {
        failures.push({ provider: config.name, status: response.status });
        continue;
      }

      const result = data?.result || data?.data || data;
      const transcript = typeof result?.transcription_info?.text === "string"
        ? result.transcription_info.text
        : typeof result?.text === "string"
          ? result.text
          : typeof result?.transcription === "string"
            ? result.transcription
            : "";
      if (!transcript.trim()) {
        failures.push({ provider: config.name, status: "empty_transcript" });
        continue;
      }
      return json({
        ok: true,
        text: transcript.trim(),
        provider: config.name,
        model: config.model,
        fallback_used: config.name === "Groq" && Boolean(primary)
      });
    } catch (error) {
      failures.push({
        provider: config.name,
        status: error?.name === "AbortError" ? "timeout" : "network_error"
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  return json({
    ok: false,
    error: "سرویس‌های تبدیل صوت پاسخ موفق ندادند.",
    attempts: failures
  }, 502);
}


async function callChatProvider(request, env, payload, timeoutMs = 55000) {
  const origin = allowedOrigin(request, env);
  const primary = getAIProviderConfig(env);
  const fallback = getGroqChatProviderConfig(env);
  const containsImage = Array.isArray(payload?.messages) && payload.messages.some(message =>
    Array.isArray(message?.content) && message.content.some(part => part && (part.type === "image_url" || part.image_url))
  );
  const providers = [primary, ...(containsImage ? [] : [fallback])].filter(Boolean);
  if (!providers.length) return json({ ok: false, error: "اتصال هوش مصنوعی تنظیم نشده است؛ CF_AI_API_TOKEN یا GROQ_API_KEY لازم است.", stage: "configuration" }, 503, origin);
  const failures = [];
  for (const config of providers) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(10000, Math.min(Number(timeoutMs) || 55000, 120000)));
    try {
      const providerPayload = { ...payload, model: config.model || payload.model || AI_MODEL };
      if (config.name === "Groq") { delete providerPayload.reasoning_effort; delete providerPayload.reasoning; }
      const upstream = await fetch(config.url, {
        method: "POST",
        headers: { "Authorization": "Bearer " + config.apiKey, "Content-Type": "application/json", "Accept": providerPayload.stream ? "text/event-stream, application/json" : "application/json" },
        body: JSON.stringify(providerPayload),
        signal: controller.signal
      });
      const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
      if (providerPayload.stream === true && upstream.ok && contentType.includes("text/event-stream")) {
        return new Response(upstream.body, { status: upstream.status, headers: {
          "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive", "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Vary": "Origin", "X-K-Law-Chat-Version": VERSION, "X-KLaw-AI-Provider": config.name
        }});
      }
      const raw = await upstream.text();
      let data; try { data = JSON.parse(raw); } catch { data = { message: raw.slice(0, 1000) }; }
      if (!upstream.ok) { failures.push({ provider: config.name, status: upstream.status }); continue; }
      const answer = extractText(data);
      if (!answer) { failures.push({ provider: config.name, status: "empty_response" }); continue; }
      return json({ ok: true, text: answer, provider: config.name, model: config.model, fallback_used: config.name === "Groq" && Boolean(primary), version: VERSION }, 200, origin);
    } catch (error) {
      failures.push({ provider: config.name, status: error?.name === "AbortError" ? "timeout" : "network_error" });
    } finally { clearTimeout(timeout); }
  }
  return json({ ok: false, error: "سرویس‌های هوش مصنوعی پاسخ موفق ندادند.", stage: "upstream", attempts: failures }, 502, origin);
}

async function transcribeAudioWithOrigin(request, env, file) {
  const response = await transcribeAudio(env, file);
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", allowedOrigin(request, env));
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Vary", "Origin");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const configured = String(env.ALLOWED_ORIGIN || "").trim();
  if (!configured) return "*";
  return origin === configured ? configured : configured;
}

function extractText(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content.map(part => typeof part === "string" ? part : String(part?.text || "")).filter(Boolean).join("\n").trim();
  }
  return "";
}

async function handleChat(request, env) {
  let body;
  try { body = await request.json(); }
  catch { return json({ ok: false, error: "درخواست ارسالی معتبر نیست." }, 400, allowedOrigin(request, env)); }
  const incoming = Array.isArray(body?.messages) ? body.messages : [];
  const messages = incoming
    .filter(item => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string" && item.content.trim())
    .slice(-12)
    .map(item => ({ role: item.role, content: item.content.trim().slice(0, 12000) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") return json({ ok: false, error: "پیام کاربر خالی است یا ترتیب مکالمه معتبر نیست." }, 400, allowedOrigin(request, env));
  if (messages.reduce((sum, item) => sum + item.content.length, 0) > 50000) return json({ ok: false, error: "حجم مکالمه بیش از حد مجاز است؛ لطفاً پیام کوتاه‌تری ارسال کنید." }, 413, allowedOrigin(request, env));
  return callChatProvider(request, env, {
    model: AI_MODEL,
    messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages],
    reasoning_effort: "low",
    max_completion_tokens: 1600,
    stream: body?.stream === true
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = allowedOrigin(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    }});
    if (url.pathname === "/health" && request.method === "GET") {
      return json({
        ok: true, service: "k-law-chat", version: VERSION,
        provider_order: ["Cloudflare Workers AI", "Groq"],
        cloudflare_configured: Boolean(String(env.CF_AI_API_TOKEN || "").trim()),
        groq_configured: Boolean(String(env.GROQ_API_KEY || "").trim()),
        api_key_configured: Boolean(String(env.CF_AI_API_TOKEN || env.GROQ_API_KEY || "").trim())
      }, 200, origin);
    }
    if (url.pathname === "/api/status" && request.method === "GET") {
      const configured = Boolean(String(env.CF_AI_API_TOKEN || env.GROQ_API_KEY || "").trim());
      return json({ ok: true, configured, live_test: false, provider_order: ["Cloudflare Workers AI", "Groq"] }, 200, origin);
    }
    if (url.pathname === "/api/chat" && request.method === "POST") return handleChat(request, env);

    if (url.pathname === "/api/media-image" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: "درخواست تصویر معتبر نیست." }, 400, origin); }
      const image = typeof body?.image === "string" ? body.image : "";
      const prompt = typeof body?.prompt === "string" ? body.prompt.slice(0, 12000) : "این تصویر را دقیق بررسی کن و درباره موارد ناخوانا حدس نزن.";
      if (!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(image)) return json({ ok: false, error: "فرمت تصویر معتبر نیست." }, 400, origin);
      if (image.length > 8000000) return json({ ok: false, error: "حجم تصویر بیش از حد مجاز است." }, 413, origin);
      return callChatProvider(request, env, {
        model: AI_MODEL,
        messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: [
          { type: "text", text: prompt }, { type: "image_url", image_url: { url: image, detail: "high" } }
        ] }],
        reasoning_effort: "low",
        max_completion_tokens: 4096
      });
    }

    if (url.pathname === "/api/media-audio" && request.method === "POST") {
      const form = await request.formData().catch(() => null);
      const file = form?.get("file");
      if (!(file instanceof File)) return json({ ok: false, error: "فایل صوتی ارسال نشده است." }, 400, origin);
      if (file.size < 1 || file.size > 20 * 1024 * 1024) return json({ ok: false, error: "حجم فایل صوتی باید حداکثر ۲۰ مگابایت باشد." }, 413, origin);
      return transcribeAudioWithOrigin(request, env, file);
    }

    if (url.pathname === "/api/unity-precedents/status" && request.method === "GET") {
      try {
        let upstream;
        if (env.UNITY_SERVICE && typeof env.UNITY_SERVICE.fetch === "function") {
          upstream = await env.UNITY_SERVICE.fetch(new Request(new URL("/health", request.url), { method: "GET", signal: AbortSignal.timeout(10000) }));
        } else {
          const base = String(env.UNITY_API_URL || "").trim().replace(/\/+$/, "");
          if (!base || !/^https:\/\//i.test(base)) return json({ ok: true, connected: false, reason: "not_configured" }, 200, origin);
          upstream = await fetch(base + "/health", { signal: AbortSignal.timeout(10000) });
        }
        const data = await upstream.json().catch(() => ({}));
        return json({ ok: true, connected: upstream.ok && data?.ok === true && data?.unity_precedents_database_configured === true, service: "unity-precedents", database_configured: data?.unity_precedents_database_configured === true }, 200, origin);
      } catch {
        return json({ ok: true, connected: false, service: "unity-precedents", reason: "upstream_unavailable" }, 200, origin);
      }
    }

    if (url.pathname === "/api/unity-precedents/search" && request.method === "GET") {
      const q = String(url.searchParams.get("q") || "").trim();
      if (!q || q.length > 300) return json({ ok: false, error: "عبارت جست‌وجو نامعتبر است." }, 400, origin);
      try {
        let upstream;
        if (env.UNITY_SERVICE && typeof env.UNITY_SERVICE.fetch === "function") {
          upstream = await env.UNITY_SERVICE.fetch(new Request(new URL("/api/unity-precedents/search?q=" + encodeURIComponent(q), request.url), { method: "GET", signal: AbortSignal.timeout(15000) }));
        } else {
          const base = String(env.UNITY_API_URL || "").trim().replace(/\/+$/, "");
          if (!base || !/^https:\/\//i.test(base)) return json({ ok: false, error: "سرویس بانک آرای وحدت رویه متصل نیست." }, 503, origin);
          upstream = await fetch(base + "/api/unity-precedents/search?q=" + encodeURIComponent(q), { signal: AbortSignal.timeout(15000) });
        }
        return new Response(upstream.body, { status: upstream.status, headers: { "Content-Type": upstream.headers.get("Content-Type") || "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": origin, "Vary": "Origin" } });
      } catch {
        return json({ ok: false, error: "ارتباط با بانک آرای وحدت رویه برقرار نشد." }, 502, origin);
      }
    }

    if (url.pathname === "/api/unity-precedents/ask" && request.method === "POST") {
      try {
        const payload = await request.json();
        const body = JSON.stringify(payload);
        let upstream;
        if (env.UNITY_SERVICE && typeof env.UNITY_SERVICE.fetch === "function") {
          const internalRequest = new Request(new URL("/api/unity-precedents/ask", request.url), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            signal: AbortSignal.timeout(90000)
          });
          upstream = await env.UNITY_SERVICE.fetch(internalRequest);
        } else {
          const base = String(env.UNITY_API_URL || "").trim().replace(/\/+$/, "");
          if (!base || !/^https:\/\//i.test(base)) {
            return json({ ok: false, error: "اتصال امن به سرویس مستقل بانک آرای وحدت رویه هنوز برقرار نشده است." }, 503, origin);
          }
          upstream = await fetch(base + "/api/unity-precedents/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            signal: AbortSignal.timeout(90000)
          });
        }
        return new Response(upstream.body, {
          status: upstream.status,
          headers: {
            "Content-Type": upstream.headers.get("Content-Type") || "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": origin,
            "Vary": "Origin"
          }
        });
      } catch {
        return json({ ok: false, error: "ارتباط با سرویس بانک آرای وحدت رویه برقرار نشد." }, 502, origin);
      }
    }

    if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "مسیر API پیدا نشد." }, 404, origin);
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("K-Law Chat service is running.", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
};
