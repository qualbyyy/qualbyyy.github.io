/* ============================================================
   providers.js — пресеты провайдеров, загрузка моделей,
   проверка связи и SSE-стриминг (OpenAI-compatible + Anthropic).
   ============================================================ */
(function () {
  "use strict";

  const DEFAULT_CFG = (typeof window !== "undefined" && window.QCHAT_DEFAULTS) || {};

  const PRESETS = [
    {
      id: "qualby_builtin",
      label: "Встроенная",
      type: "builtin",
      baseUrl: "",
      defaultModel: String(DEFAULT_CFG.defaultModel || "deepseek-v4.1-flash-free"),
      keyPlaceholder: "Ключ не нужен",
      requiresKey: false,
    },
    {
      id: "openrouter",
      label: "OpenRouter",
      type: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      defaultModel: "openai/gpt-4o-mini",
      keyPlaceholder: "sk-or-v1-...",
      requiresKey: true,
    },
    {
      id: "openai",
      label: "OpenAI",
      type: "openai",
      baseUrl: "https://api.openai.com/v1",
      defaultModel: "gpt-4o-mini",
      keyPlaceholder: "sk-...",
      requiresKey: true,
    },
    {
      id: "anthropic",
      label: "Anthropic (Claude)",
      type: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      defaultModel: "claude-sonnet-4-20250514",
      keyPlaceholder: "sk-ant-...",
      requiresKey: true,
      suggestedModels: [
        "claude-sonnet-4-20250514",
        "claude-opus-4-20250514",
        "claude-3-5-haiku-20241022",
      ],
    },
    {
      id: "gemini",
      label: "Google Gemini",
      type: "openai",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      defaultModel: "gemini-2.5-flash",
      keyPlaceholder: "AIza...",
      requiresKey: true,
      suggestedModels: [
        "gemini-2.5-flash",
        "gemini-2.5-pro",
        "gemini-2.0-flash",
      ],
    },
    {
      id: "groq",
      label: "Groq",
      type: "openai",
      baseUrl: "https://api.groq.com/openai/v1",
      defaultModel: "llama-3.3-70b-versatile",
      keyPlaceholder: "gsk_...",
      requiresKey: true,
    },
    {
      id: "deepseek",
      label: "DeepSeek",
      type: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      defaultModel: "deepseek-chat",
      keyPlaceholder: "sk-...",
      requiresKey: true,
      suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
    },
    {
      id: "ollama",
      label: "Локальный Ollama",
      type: "openai",
      baseUrl: "http://localhost:11434/v1",
      defaultModel: "llama3.2",
      keyPlaceholder: "Не нужен (можно оставить пустым)",
      requiresKey: false,
    },
    {
      id: "custom",
      label: "Свой OpenAI-compatible",
      type: "openai",
      baseUrl: "",
      defaultModel: "",
      keyPlaceholder: "sk-... или пусто для локального",
      requiresKey: false,
    },
  ];

  function getPreset(id) {
    return PRESETS.find((p) => p.id === id) || PRESETS[0];
  }

  function normalizeBaseUrl(url) {
    return String(url || "").trim().replace(/\/+$/, "");
  }

  function isLocalEndpoint(baseUrl) {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(baseUrl);
  }

  function buildHeaders(settings, hasBody = true) {
    const preset = getPreset(settings.providerId);
    const headers = {};
    if (hasBody) {
      headers["Content-Type"] = "application/json";
    }
    const key = String(settings.apiKey || "").trim();

    if (preset.type === "anthropic") {
      if (key) headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
    } else {
      if (key) headers["Authorization"] = `Bearer ${key}`;
    }
    return headers;
  }

  function wrapFetchError(err, baseUrl) {
    if (err?.name === "AbortError") return err;
    const msg = String(err?.message || "");
    const isNetworkErr =
      err instanceof TypeError || /networkerror|failed to fetch|load failed/i.test(msg);

    if (!isNetworkErr) return err;

    const webApi = normalizeBaseUrl(DEFAULT_CFG.webApiUrl || "");
    if (webApi && normalizeBaseUrl(baseUrl) === webApi) {
      return new Error(
        "Нет ответа от сервера модели. Возможно, модель временно перегружена, оборвалось соединение или мешает VPN/блокировщик — попробуй ещё раз или выбери другую модель."
      );
    }

    const hints = [];
    if (typeof window !== "undefined" && window.location?.protocol === "file:") {
      hints.push("страница открыта через file:// — запусти через локальный http-сервер");
    } else if (
      typeof window !== "undefined" &&
      window.location?.protocol === "https:" &&
      /^http:\/\//i.test(baseUrl)
    ) {
      hints.push("HTTPS-страница блокирует запросы на http:// (mixed content)");
    } else if (isLocalEndpoint(baseUrl)) {
      hints.push("локальный сервер недоступен или блокирует CORS");
    } else {
      hints.push("сервер модели временно недоступен, оборвалось соединение или мешает VPN/блокировщик");
    }

    return new Error(`Сетевая ошибка: ${hints.join("; ")}.`);
  }

  async function extractErrorMessage(res) {
    const text = (await res.text().catch(() => "")).trim();
    if (!text) return `Ошибка сервера (HTTP ${res.status}). Попробуй ещё раз.`;
    if (/^<!doctype|^<html/i.test(text)) {
      return res.status >= 500
        ? `Сервер модели временно недоступен (HTTP ${res.status}). Попробуй ещё раз или выбери другую модель.`
        : `Ошибка запроса (HTTP ${res.status}).`;
    }
    try {
      const parsed = JSON.parse(text);
      const data = Array.isArray(parsed) ? parsed[0] : parsed;
      const msg =
        data?.error?.message ||
        (typeof data?.error === "string" ? data.error : "") ||
        data?.message ||
        data?.detail ||
        "";
      if (msg) {
        return /\(HTTP \d+\)/.test(msg) ? msg : `${msg}`;
      }
    } catch {
      // не JSON
    }
    return `${text.slice(0, 220)} (HTTP ${res.status})`;
  }

  function resolveRequest(targetUrl, settings, hasBody = true, proxyOverride = null) {
    const proxyUrl = normalizeBaseUrl(proxyOverride !== null ? proxyOverride : settings.proxyUrl);
    const headers = buildHeaders(settings, hasBody);

    if (proxyUrl && !isLocalEndpoint(targetUrl)) {
      headers["X-Proxy-Target"] = targetUrl;
      return { url: proxyUrl, headers, errorTarget: proxyUrl, usedProxy: true };
    }
    return { url: targetUrl, headers, errorTarget: normalizeBaseUrl(settings.baseUrl), usedProxy: false };
  }

  async function fetchViaProxy(targetUrl, settings, init, hasBody = true) {
    const req = resolveRequest(targetUrl, settings, hasBody);
    try {
      return await fetch(req.url, { ...init, headers: req.headers });
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      const fallbackProxy = normalizeBaseUrl(DEFAULT_CFG.fallbackProxyUrl || "");
      const hasCustomProxy = Boolean(normalizeBaseUrl(settings.customProxyUrl || ""));
      if (req.usedProxy && !hasCustomProxy && fallbackProxy && fallbackProxy !== req.url) {
        const fbReq = resolveRequest(targetUrl, settings, hasBody, fallbackProxy);
        try {
          return await fetch(fbReq.url, { ...init, headers: fbReq.headers });
        } catch (fbErr) {
          throw wrapFetchError(fbErr, fbReq.errorTarget);
        }
      }
      throw wrapFetchError(err, req.errorTarget);
    }
  }

  async function fetchModels(settings) {
    const baseUrl = normalizeBaseUrl(settings.baseUrl);
    if (!baseUrl) throw new Error("Укажи Base URL");
    const preset = getPreset(settings.providerId);
    const res = await fetchViaProxy(`${baseUrl}/models`, settings, { method: "GET" }, false);

    if (!res.ok) {
      throw new Error(await extractErrorMessage(res));
    }

    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data : [];
    const ids = list
      .map((item) => item.id || item.name)
      .filter(Boolean)
      .map((id) => String(id));

    if (ids.length === 0 && Array.isArray(preset.suggestedModels)) {
      return [...preset.suggestedModels];
    }

    return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
  }

  async function testConnection(settings) {
    const baseUrl = normalizeBaseUrl(settings.baseUrl);
    if (!baseUrl) throw new Error("Укажи Base URL");

    const preset = getPreset(settings.providerId);
    if (preset.requiresKey && !String(settings.apiKey || "").trim() && !isLocalEndpoint(baseUrl)) {
      throw new Error("Введи API-ключ");
    }

    const models = await fetchModels(settings);
    return {
      ok: true,
      count: models.length,
      models,
    };
  }

  function parseSseBuffer(buffer, onEvent) {
    const chunks = buffer.split(/\r?\n\r?\n/);
    const rest = chunks.pop() || "";

    for (const chunk of chunks) {
      const lines = chunk.split(/\r?\n/);
      let eventName = "";
      const dataLines = [];

      for (const line of lines) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (dataLines.length > 0) {
        onEvent(eventName, dataLines.join("\n"));
      }
    }

    return rest;
  }

  async function searchTavily({ query, apiKey, maxResults = 5, signal }) {
    const key = String(apiKey || "").trim();
    if (!key) throw new Error("Укажи Tavily API-ключ в Настройки → Поиск");

    let res;
    try {
      res = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: key,
          query: String(query || "").trim(),
          max_results: Math.min(8, Math.max(1, Number(maxResults) || 5)),
          include_answer: false,
        }),
        signal,
      });
    } catch (err) {
      throw wrapFetchError(err, "https://api.tavily.com/search");
    }

    if (!res.ok) {
      throw new Error(`Ошибка поиска Tavily: ${await extractErrorMessage(res)}`);
    }

    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    return results
      .filter((r) => r?.url)
      .map((r) => ({
        title: String(r.title || r.url).trim(),
        url: String(r.url).trim(),
        snippet: String(r.content || "").trim().slice(0, 600),
      }));
  }

  function formatSearchContext(sources) {
    if (!sources?.length) return "";
    const today = new Date().toISOString().slice(0, 10);
    const lines = sources.map(
      (s, idx) => `[${idx + 1}] ${s.title}\nURL: ${s.url}\n${s.snippet}`
    );
    return (
      `Результаты поиска в интернете (дата: ${today}). ` +
      `Опирайся на них для актуальных фактов. НЕ вставляй в текст ответа номера в квадратных скобках вроде [1], [2], [4] и не пиши голые ссылки — источники показываются пользователю отдельной капсулой под сообщением:\n\n` +
      lines.join("\n\n")
    );
  }

  function getWebApiUrl(settings) {
    return normalizeBaseUrl(settings?.webApiUrl || DEFAULT_CFG.webApiUrl || "");
  }

  function getTelegramInitData() {
    try {
      return String(window?.Telegram?.WebApp?.initData || "").trim();
    } catch {
      return "";
    }
  }

  function isTelegramMiniApp() {
    return Boolean(getTelegramInitData());
  }

  function buildWebHeaders(settings, hasBody = false) {
    const headers = {};
    if (hasBody) headers["Content-Type"] = "application/json";
    const tmaInitData = getTelegramInitData();
    if (tmaInitData) {
      headers["Authorization"] = `tma ${tmaInitData}`;
    } else {
      const token = String(settings?.webAccessToken || "").trim();
      if (token) headers["Authorization"] = `Bearer ${token}`;
    }
    return headers;
  }

  async function fetchWebStatus(settings) {
    const webApiUrl = getWebApiUrl(settings);
    if (!webApiUrl) throw new Error("Не задан адрес сервера встроенной модели");

    let res;
    try {
      res = await fetch(`${webApiUrl}/status`, {
        method: "GET",
        headers: buildWebHeaders(settings, false),
      });
    } catch (err) {
      throw wrapFetchError(err, webApiUrl);
    }

    if (!res.ok) {
      throw new Error(await extractErrorMessage(res));
    }
    return res.json();
  }

  async function requestWebPro(settings) {
    const webApiUrl = getWebApiUrl(settings);
    if (!webApiUrl) throw new Error("Не задан адрес сервера");

    let res;
    try {
      res = await fetch(`${webApiUrl}/pro-request`, {
        method: "POST",
        headers: buildWebHeaders(settings, true),
        body: "{}",
      });
    } catch (err) {
      throw wrapFetchError(err, webApiUrl);
    }

    if (!res.ok) {
      throw new Error(await extractErrorMessage(res));
    }
    return res.json();
  }

  async function saveWebTavily(settings, apiKey) {
    const webApiUrl = getWebApiUrl(settings);
    if (!webApiUrl) throw new Error("Не задан адрес сервера");
    let res;
    try {
      res = await fetch(`${webApiUrl}/tavily`, {
        method: "POST",
        headers: buildWebHeaders(settings, true),
        body: JSON.stringify({ apiKey: String(apiKey || "").trim() }),
      });
    } catch (err) {
      throw wrapFetchError(err, webApiUrl);
    }
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function searchWebTavily({ settings, query, maxResults = 5, signal }) {
    const webApiUrl = getWebApiUrl(settings);
    if (!webApiUrl) throw new Error("Не задан адрес сервера");
    let res;
    try {
      res = await fetch(`${webApiUrl}/search`, {
        method: "POST",
        headers: buildWebHeaders(settings, true),
        body: JSON.stringify({ query: String(query || "").trim(), maxResults }),
        signal,
      });
    } catch (err) {
      throw wrapFetchError(err, webApiUrl);
    }
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    const data = await res.json();
    return Array.isArray(data?.results) ? data.results : [];
  }

  async function transcribeWebAudio({ settings, audioBase64, mimeType, signal }) {
    const webApiUrl = getWebApiUrl(settings);
    if (!webApiUrl) throw new Error("Не задан адрес сервера");
    let res;
    try {
      res = await fetch(`${webApiUrl}/transcribe`, {
        method: "POST",
        headers: buildWebHeaders(settings, true),
        body: JSON.stringify({ audioBase64, mimeType: mimeType || "audio/webm" }),
        signal,
      });
    } catch (err) {
      throw wrapFetchError(err, webApiUrl);
    }
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    const data = await res.json();
    return String(data?.text || "").trim();
  }

  async function fetchWebSyncedModels(settings, providerId) {
    const webApiUrl = getWebApiUrl(settings);
    if (!webApiUrl) return [];
    const res = await fetch(`${webApiUrl}/models?providerId=${encodeURIComponent(providerId)}`, {
      method: "GET",
      headers: buildWebHeaders(settings, false),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    const data = await res.json();
    return Array.isArray(data?.models) ? data.models : [];
  }

  async function createWebPersona(settings, name, systemPrompt) {
    const webApiUrl = getWebApiUrl(settings);
    const res = await fetch(`${webApiUrl}/personas`, {
      method: "POST",
      headers: buildWebHeaders(settings, true),
      body: JSON.stringify({ name, systemPrompt }),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function updateWebPersona(settings, id, name, systemPrompt) {
    const webApiUrl = getWebApiUrl(settings);
    const cleanId = String(id || "").replace(/^tg:/, "");
    const res = await fetch(`${webApiUrl}/personas/${encodeURIComponent(cleanId)}`, {
      method: "PATCH",
      headers: buildWebHeaders(settings, true),
      body: JSON.stringify({ name, systemPrompt }),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function deleteWebPersona(settings, id) {
    const webApiUrl = getWebApiUrl(settings);
    const cleanId = String(id || "").replace(/^tg:/, "");
    const res = await fetch(`${webApiUrl}/personas/${encodeURIComponent(cleanId)}`, {
      method: "DELETE",
      headers: buildWebHeaders(settings, false),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function resetWebPersonas(settings) {
    const webApiUrl = getWebApiUrl(settings);
    const res = await fetch(`${webApiUrl}/personas/reset`, {
      method: "POST",
      headers: buildWebHeaders(settings, true),
      body: "{}",
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function fetchWebProjects(settings) {
    const webApiUrl = getWebApiUrl(settings);
    const res = await fetch(`${webApiUrl}/projects`, {
      method: "GET",
      headers: buildWebHeaders(settings, false),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function createWebProject(settings, name) {
    const webApiUrl = getWebApiUrl(settings);
    const res = await fetch(`${webApiUrl}/projects`, {
      method: "POST",
      headers: buildWebHeaders(settings, true),
      body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function deleteWebProject(settings, projectId) {
    const webApiUrl = getWebApiUrl(settings);
    const res = await fetch(`${webApiUrl}/projects/${encodeURIComponent(projectId)}`, {
      method: "DELETE",
      headers: buildWebHeaders(settings, false),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function fetchWebProjectSources(settings, projectId) {
    const webApiUrl = getWebApiUrl(settings);
    const res = await fetch(`${webApiUrl}/projects/${encodeURIComponent(projectId)}/sources`, {
      method: "GET",
      headers: buildWebHeaders(settings, false),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function addWebProjectSource(settings, projectId, payload) {
    const webApiUrl = getWebApiUrl(settings);
    const res = await fetch(`${webApiUrl}/projects/${encodeURIComponent(projectId)}/sources`, {
      method: "POST",
      headers: buildWebHeaders(settings, true),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  async function deleteWebProjectSource(settings, projectId, sourceId) {
    const webApiUrl = getWebApiUrl(settings);
    const res = await fetch(
      `${webApiUrl}/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}`,
      {
        method: "DELETE",
        headers: buildWebHeaders(settings, false),
      }
    );
    if (!res.ok) throw new Error(await extractErrorMessage(res));
    return res.json();
  }

  const WEB_SEARCH_INTENT_RE =
    /(?:https?:\/\/|погугл|поищи|найди\s+(?:в\s+(?:интернете|сети|гугле)|информац|новост|курс|цен|отзыв|когда|где|кто|что)|в\s+интернете|в\s+сети|свежие\s+новост|последние\s+новост|новости\s+за|актуальн(?:ый|ая|ое|ые|ую)|сегодня|вчера|сейчас|прямо\s+сейчас|на\s+данный\s+момент|курс\s+(?:доллара|евро|рубля|биткоин|btc|eth|usdt|валют)|погода\s+(?:в|на|сегодня|завтра)|сколько\s+стоит|цена\s+на|дата\s+выхода|вышел\s+ли|когда\s+выйдет|кто\s+выиграл|результат(?:ы)?\s+(?:матч|игр|выбор)|релиз\s+|версия\s+.*сейчас|\b(?:search\s+(?:the\s+)?web|google\s+it|latest\s+news|current\s+price|weather\s+in|exchange\s+rate|released\s+yet|release\s+date|who\s+won|today'?s\s+news|up[- ]to[- ]date)\b|\b202[5-9]\b)/i;

  function shouldRunWebSearch(text) {
    const clean = String(text || "").trim();
    if (!clean) return false;
    return WEB_SEARCH_INTENT_RE.test(clean);
  }

  async function sendChat({ settings, messages, signal, onDelta, webSearch = false }) {
    const preset = getPreset(settings.providerId);
    const stream = Boolean(settings.stream);
    const baseSystemPrompt = String(settings.systemPrompt || "").trim();
    const temperature = Number.isFinite(Number(settings.temperature))
      ? Number(settings.temperature)
      : undefined;
    const maxTokens = Number(settings.maxTokens) > 0 ? Math.floor(Number(settings.maxTokens)) : undefined;

    let sources = [];
    let systemPrompt = baseSystemPrompt;
    let useOpenRouterWebTool = false;

    if (webSearch) {
      const tavilyKey = String(settings.tavilyKey || "").trim();
      const lastUser = [...messages].reverse().find((m) => m.role === "user");
      const needsSearch = shouldRunWebSearch(lastUser?.content);
      if (needsSearch) {
        if (tavilyKey && lastUser?.content) {
          sources = await searchTavily({
            query: lastUser.content,
            apiKey: tavilyKey,
            maxResults: settings.searchMaxResults || 5,
            signal,
          });
          const ctx = formatSearchContext(sources);
          systemPrompt = [baseSystemPrompt, ctx].filter(Boolean).join("\n\n");
        } else if (settings.tavilySynced && (settings.webAccessToken || isTelegramMiniApp()) && lastUser?.content) {
          sources = await searchWebTavily({
            settings,
            query: lastUser.content,
            maxResults: settings.searchMaxResults || 5,
            signal,
          });
          const ctx = formatSearchContext(sources);
          systemPrompt = [baseSystemPrompt, ctx].filter(Boolean).join("\n\n");
        } else if (settings.providerId === "openrouter") {
          useOpenRouterWebTool = true;
        } else {
          throw new Error(
            "Для поиска в интернете добавь ключ Tavily в «Настройки → Поиск» (либо используй OpenRouter)."
          );
        }
      }
    }

    const isSyncedTgProvider = String(settings.providerId || "").startsWith("tg:");
    if (preset.type === "builtin" || isSyncedTgProvider) {
      const result = await sendBuiltinChat({
        settings,
        systemPrompt,
        messages,
        temperature,
        maxTokens,
        stream,
        signal,
        onDelta,
        syncedProviderId: isSyncedTgProvider ? String(settings.providerId).slice(3) : undefined,
        syncedModel: isSyncedTgProvider ? String(settings.model || "").trim() : undefined,
      });
      return { text: result.text, sources, quotaUpdate: result.quotaUpdate };
    }

    const baseUrl = normalizeBaseUrl(settings.baseUrl);
    if (!baseUrl) throw new Error("Укажи Base URL в настройках");
    const model = String(settings.model || "").trim();
    if (!model) throw new Error("Укажи модель в настройках");

    if (preset.requiresKey && !String(settings.apiKey || "").trim() && !isLocalEndpoint(baseUrl)) {
      throw new Error("Не указан API-ключ");
    }

    if (preset.type === "anthropic") {
      const text = await sendAnthropic({
        baseUrl,
        settings,
        model,
        systemPrompt,
        messages,
        temperature,
        maxTokens,
        stream,
        signal,
        onDelta,
      });
      return { text, sources };
    }

    const text = await sendOpenAI({
      baseUrl,
      settings,
      model,
      systemPrompt,
      messages,
      temperature,
      maxTokens,
      stream,
      signal,
      onDelta,
      useOpenRouterWebTool,
    });
    return { text, sources };
  }

  function buildOpenAIMessageContent(m) {
    const attachments = Array.isArray(m.attachments) ? m.attachments : [];
    const textFiles = attachments.filter((a) => a.kind === "text" && a.text);
    const images = attachments.filter((a) => a.kind === "image" && a.dataUrl);

    let fullText = String(m.content || "");
    if (textFiles.length > 0) {
      const blocks = textFiles.map((f) => `<file name="${f.name}">\n${f.text}\n</file>`);
      fullText = [blocks.join("\n\n"), fullText].filter(Boolean).join("\n\n");
    }

    if (images.length === 0) return fullText;

    const parts = [];
    if (fullText) parts.push({ type: "text", text: fullText });
    for (const img of images) {
      parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
    }
    return parts;
  }

  function buildAnthropicMessageContent(m) {
    const attachments = Array.isArray(m.attachments) ? m.attachments : [];
    const textFiles = attachments.filter((a) => a.kind === "text" && a.text);
    const images = attachments.filter((a) => a.kind === "image" && a.dataUrl);

    let fullText = String(m.content || "");
    if (textFiles.length > 0) {
      const blocks = textFiles.map((f) => `<file name="${f.name}">\n${f.text}\n</file>`);
      fullText = [blocks.join("\n\n"), fullText].filter(Boolean).join("\n\n");
    }

    if (images.length === 0) return fullText;

    const blocks = [];
    for (const img of images) {
      const match = String(img.dataUrl).match(/^data:([^;]+);base64,(.+)$/);
      if (!match) continue;
      blocks.push({
        type: "image",
        source: {
          type: "base64",
          media_type: match[1],
          data: match[2],
        },
      });
    }
    if (fullText) blocks.push({ type: "text", text: fullText });
    return blocks;
  }

  async function sendBuiltinChat({
    settings,
    systemPrompt,
    messages,
    temperature,
    maxTokens,
    stream,
    signal,
    onDelta,
    syncedProviderId,
    syncedModel,
  }) {
    const webApiUrl = getWebApiUrl(settings);
    if (!webApiUrl) throw new Error("Встроенная модель не настроена");

    const apiMessages = [];
    if (systemPrompt) {
      apiMessages.push({ role: "system", content: systemPrompt });
    }
    let hasTextFiles = false;
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (lastUser && Array.isArray(lastUser.attachments)) {
      hasTextFiles = lastUser.attachments.some((a) => a.kind === "text" && a.text);
    }

    for (const m of messages) {
      if (m.role === "user" || m.role === "assistant") {
        apiMessages.push({ role: m.role, content: buildOpenAIMessageContent(m) });
      }
    }

    const body = {
      messages: apiMessages,
      stream,
      hasTextFiles,
    };
    if (syncedProviderId) body.providerId = syncedProviderId;
    if (syncedModel) body.model = syncedModel;
    if (settings.activeProjectId) body.projectId = settings.activeProjectId;
    if (temperature !== undefined) body.temperature = temperature;
    if (maxTokens !== undefined) body.max_tokens = maxTokens;
    const effort = String(settings.reasoningEffort || "auto");
    if (effort === "off") body.reasoning_effort = "none";
    else if (effort === "low" || effort === "medium" || effort === "high") body.reasoning_effort = effort;

    let res;
    try {
      res = await fetch(`${webApiUrl}/chat`, {
        method: "POST",
        headers: buildWebHeaders(settings, true),
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw wrapFetchError(err, webApiUrl);
    }

    if (!res.ok) {
      throw new Error(await extractErrorMessage(res));
    }

    const quotaUpdate = readQuotaHeaders(res.headers);

    if (!stream || !res.body) {
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content || "";
      if (text) onDelta(text);
      return { text, quotaUpdate };
    }

    const text = await readOpenAISseStream(res.body, onDelta);
    return { text, quotaUpdate };
  }

  function readQuotaHeaders(headers) {
    const tier = headers.get("X-QChat-Tier");
    const dayUsed = Number(headers.get("X-QChat-Day-Used"));
    const dayLimit = Number(headers.get("X-QChat-Day-Limit"));
    const rpmLimit = Number(headers.get("X-QChat-Rpm-Limit"));
    const imgUsed = Number(headers.get("X-QChat-Img-Used"));
    const imgLimit = Number(headers.get("X-QChat-Img-Limit"));
    if (!tier || !Number.isFinite(dayUsed) || !Number.isFinite(dayLimit)) return null;
    return {
      tier,
      isPro: tier === "plus",
      dayUsed,
      dailyLimit: dayLimit,
      rpmLimit: Number.isFinite(rpmLimit) ? rpmLimit : undefined,
      imageDayUsed: Number.isFinite(imgUsed) ? imgUsed : undefined,
      imageDailyLimit: Number.isFinite(imgLimit) ? imgLimit : undefined,
    };
  }

  async function readOpenAISseStream(bodyStream, onDelta) {
    const reader = bodyStream.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let fullText = "";
    let reasoningOpen = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      buffer = parseSseBuffer(buffer, (_, dataStr) => {
        if (dataStr === "[DONE]") return;
        let json;
        try {
          json = JSON.parse(dataStr);
        } catch {
          return;
        }
        if (json?.error?.message || typeof json?.error === "string") {
          const errText = json.error.message || json.error;
          throw new Error(String(errText));
        }
        const delta = json?.choices?.[0]?.delta;
        if (!delta) return;

        // Поддержка reasoning_content (DeepSeek R1 / OpenRouter)
        const reasoning = delta.reasoning_content || delta.reasoning;
        if (reasoning) {
          if (!reasoningOpen) {
            fullText += "<think>";
            reasoningOpen = true;
          }
          fullText += reasoning;
          onDelta(fullText);
        }

        if (delta.content) {
          if (reasoningOpen) {
            fullText += "</think>\n\n";
            reasoningOpen = false;
          }
          fullText += delta.content;
          onDelta(fullText);
        }
      });
    }

    if (reasoningOpen) {
      fullText += "</think>";
      onDelta(fullText);
    }

    return fullText;
  }

  async function sendOpenAI({
    baseUrl,
    settings,
    model,
    systemPrompt,
    messages,
    temperature,
    maxTokens,
    stream,
    signal,
    onDelta,
    useOpenRouterWebTool = false,
  }) {
    const apiMessages = [];
    if (systemPrompt) {
      apiMessages.push({ role: "system", content: systemPrompt });
    }
    for (const m of messages) {
      if (m.role === "user" || m.role === "assistant") {
        apiMessages.push({ role: m.role, content: buildOpenAIMessageContent(m) });
      }
    }

    const body = {
      model,
      messages: apiMessages,
      stream,
    };
    if (temperature !== undefined) body.temperature = temperature;
    if (maxTokens !== undefined) body.max_tokens = maxTokens;
    const effort = String(settings.reasoningEffort || "auto");
    if (effort === "low" || effort === "medium" || effort === "high") {
      body.reasoning_effort = effort;
    } else if (effort === "off") {
      body.reasoning_effort = "none";
    }
    if (useOpenRouterWebTool) {
      body.tools = [{ type: "openrouter:web_search" }];
    }

    let res = await fetchViaProxy(
      `${baseUrl}/chat/completions`,
      settings,
      { method: "POST", body: JSON.stringify(body), signal },
      true
    );

    if (!res.ok && res.status === 400 && body.reasoning_effort) {
      const retryBody = { ...body };
      delete retryBody.reasoning_effort;
      res = await fetchViaProxy(
        `${baseUrl}/chat/completions`,
        settings,
        { method: "POST", body: JSON.stringify(retryBody), signal },
        true
      );
    }

    if (!res.ok) {
      throw new Error(await extractErrorMessage(res));
    }

    if (!stream || !res.body) {
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content || "";
      if (text) onDelta(text);
      return text;
    }

    return readOpenAISseStream(res.body, onDelta);
  }

  async function sendAnthropic({
    baseUrl,
    settings,
    model,
    systemPrompt,
    messages,
    temperature,
    maxTokens,
    stream,
    signal,
    onDelta,
  }) {
    const apiMessages = messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: buildAnthropicMessageContent(m) }));

    const body = {
      model,
      messages: apiMessages,
      max_tokens: maxTokens || 2048,
      stream,
    };
    if (systemPrompt) body.system = systemPrompt;
    if (temperature !== undefined) body.temperature = Math.min(1, Math.max(0, temperature));

    const res = await fetchViaProxy(
      `${baseUrl}/messages`,
      settings,
      { method: "POST", body: JSON.stringify(body), signal },
      true
    );

    if (!res.ok) {
      throw new Error(await extractErrorMessage(res));
    }

    if (!stream || !res.body) {
      const data = await res.json();
      const text = (data?.content || [])
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      if (text) onDelta(text);
      return text;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let fullText = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      buffer = parseSseBuffer(buffer, (eventName, dataStr) => {
        let json;
        try {
          json = JSON.parse(dataStr);
        } catch {
          return;
        }
        if (eventName === "content_block_delta" && json?.delta?.type === "text_delta") {
          fullText += json.delta.text || "";
          onDelta(fullText);
        }
      });
    }

    return fullText;
  }

  window.QChatProviders = {
    PRESETS,
    getPreset,
    normalizeBaseUrl,
    isLocalEndpoint,
    isTelegramMiniApp,
    fetchModels,
    testConnection,
    fetchWebStatus,
    requestWebPro,
    saveWebTavily,
    searchWebTavily,
    transcribeWebAudio,
    fetchWebSyncedModels,
    createWebPersona,
    updateWebPersona,
    deleteWebPersona,
    resetWebPersonas,
    fetchWebProjects,
    createWebProject,
    deleteWebProject,
    fetchWebProjectSources,
    addWebProjectSource,
    deleteWebProjectSource,
    searchTavily,
    shouldRunWebSearch,
    sendChat,
  };
})();
