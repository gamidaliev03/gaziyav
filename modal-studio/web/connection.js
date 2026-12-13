/* Isolated connection testing, credential hygiene, and scoped media grants for Modal Studio web UI. */

export const LS_SETTINGS = "modalstudio.settings.v2";

export function normalizeBase(base) {
  return String(base ?? "").trim().replace(/\/+$/, "");
}

export function originOf(base, currentOrigin = "http://localhost") {
  const normalized = normalizeBase(base);
  if (!normalized) {
    return new URL(currentOrigin).origin;
  }
  return new URL(normalized, currentOrigin).origin;
}

export function redactSecrets(text, secrets = []) {
  let out = String(text ?? "");
  for (const raw of secrets) {
    const secret = String(raw ?? "").trim();
    if (!secret) continue;
    out = out.split(secret).join("[redacted]");
    const encoded = encodeURIComponent(secret);
    if (encoded && encoded !== secret) {
      out = out.split(encoded).join("[redacted]");
    }
  }
  return out;
}

export function assetRel(asset) {
  if (!asset) return "";
  if (typeof asset.rel === "string" && asset.rel.trim()) {
    return asset.rel.trim().replace(/^\/+/, "");
  }
  const rawUrl = String(asset.url || "");
  const cleanPath = rawUrl.split("?")[0].split("#")[0];
  return cleanPath.replace(/^\/api\/(?:files|download)\//, "").replace(/^\/+/, "");
}

export function sanitizeAsset(asset) {
  if (!asset || typeof asset !== "object") return asset;
  const rel = assetRel(asset);
  const copy = { ...asset };
  if (rel) {
    copy.rel = rel;
    copy.url = `/api/files/${rel}`;
  } else if (typeof copy.url === "string") {
    copy.url = copy.url.split("?")[0].split("#")[0];
  }
  return copy;
}

export function sanitizeGraphPayload(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const nodes = Array.isArray(payload.nodes)
    ? payload.nodes.map((node) => {
        if (!node || typeof node !== "object") return node;
        const nextInputs = {};
        if (node.inputs && typeof node.inputs === "object") {
          for (const [slot, items] of Object.entries(node.inputs)) {
            nextInputs[slot] = Array.isArray(items) ? items.map(sanitizeAsset) : items;
          }
        }
        return {
          ...node,
          inputs: node.inputs ? nextInputs : node.inputs,
          result: Array.isArray(node.result) ? node.result.map(sanitizeAsset) : node.result,
        };
      })
    : [];
  return {
    ...payload,
    nodes,
  };
}

export function readStoredSettings(storage) {
  try {
    const raw = storage?.getItem?.(LS_SETTINGS);
    if (!raw) return { base: "", legacyKey: "", hasLegacyStoredKey: false };
    const parsed = JSON.parse(raw);
    const base = normalizeBase(parsed?.base || "");
    const legacyKey = typeof parsed?.key === "string" ? parsed.key.trim() : "";
    return { base, legacyKey, hasLegacyStoredKey: Boolean(legacyKey) };
  } catch (_) {
    return { base: "", legacyKey: "", hasLegacyStoredKey: false };
  }
}

export function writeStoredBase(storage, base) {
  if (!storage?.setItem) return;
  const normalized = normalizeBase(base);
  try {
    if (normalized) {
      storage.setItem(LS_SETTINGS, JSON.stringify({ base: normalized }));
    } else {
      storage.removeItem?.(LS_SETTINGS);
    }
  } catch (_) {
    /* ignore storage quota failures */
  }
}

export function clearLegacyStoredKey(storage) {
  const current = readStoredSettings(storage);
  if (!current.hasLegacyStoredKey) return { cleared: false, base: current.base };
  writeStoredBase(storage, current.base);
  return { cleared: true, base: current.base };
}

export function createDraftClient({ base = "", key = "", fetchImpl = globalThis.fetch } = {}) {
  const cleanBase = normalizeBase(base);
  const cleanKey = String(key ?? "").trim();

  function url(path) {
    return `${cleanBase}${path}`;
  }

  async function req(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (cleanKey) headers["X-Studio-Key"] = cleanKey;
    if (options.body && !(typeof FormData !== "undefined" && options.body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
    }
    let response;
    try {
      response = await fetchImpl(url(path), { ...options, headers });
    } catch (networkError) {
      const error = new Error(redactSecrets(networkError?.message || "Network error", [cleanKey]));
      error.cause = networkError;
      throw error;
    }
    let data = null;
    try {
      data = await response.json();
    } catch (_) {
      /* empty */
    }
    if (!response.ok) {
      const rawMessage = (data && (data.detail || data.error)) || `HTTP ${response.status}`;
      const message = typeof rawMessage === "string" ? rawMessage : JSON.stringify(rawMessage);
      const error = new Error(redactSecrets(message, [cleanKey]));
      error.status = response.status;
      throw error;
    }
    return data;
  }

  return {
    base: cleanBase,
    key: cleanKey,
    url,
    req,
    get(path, options = {}) {
      return req(path, options);
    },
    post(path, body, options = {}) {
      return req(path, { ...options, method: "POST", body: JSON.stringify(body) });
    },
    upload(file, options = {}) {
      const form = new FormData();
      form.append("file", file);
      return req("/api/upload", { ...options, method: "POST", body: form });
    },
  };
}

export async function verifyDraftConnection({
  activeSettings = { base: "", key: "" },
  draft = { base: "", key: "" },
  confirmKeyOnOriginChange = false,
  fetchImpl = globalThis.fetch,
  signal,
  currentOrigin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "http://localhost",
} = {}) {
  const draftBase = normalizeBase(draft.base);
  const draftKey = String(draft.key ?? "").trim();
  const activeBase = normalizeBase(activeSettings.base);
  const activeKey = String(activeSettings.key ?? "").trim();

  let activeOrigin;
  let draftOrigin;
  try {
    activeOrigin = originOf(activeBase, currentOrigin);
    draftOrigin = originOf(draftBase, currentOrigin);
  } catch (_) {
    const error = new Error("Некорректный API URL");
    error.code = "invalid_url";
    throw error;
  }

  if (draftOrigin !== activeOrigin && draftKey && activeKey && draftKey === activeKey && !confirmKeyOnOriginChange) {
    const error = new Error(
      "URL сервера изменился. Введите ключ нового сервера или явно подтвердите отправку текущего ключа на новый адрес."
    );
    error.code = "origin_changed_key_reuse";
    throw error;
  }

  const client = createDraftClient({ base: draftBase, key: draftKey, fetchImpl });
  const health = await client.get("/api/health", { signal });
  if (!health || health.ok !== true) {
    const error = new Error("Сервер не прошёл проверку /api/health");
    error.code = "health_failed";
    throw error;
  }

  let connection = null;
  try {
    connection = await client.get("/api/connection", { signal });
    if (!connection || connection.ok !== true) {
      const error = new Error("Сервер отклонил проверку /api/connection");
      error.code = "connection_failed";
      throw error;
    }
  } catch (error) {
    // Allow older deployments without /api/connection only if /api/catalog succeeds with auth.
    if (error?.status !== 404) {
      throw error;
    }
  }

  const catalog = await client.get("/api/catalog", { signal });
  if (!catalog || !Array.isArray(catalog.models) || !catalog.gpus || typeof catalog.gpus !== "object") {
    const error = new Error("Сервер вернул несовместимый каталог моделей");
    error.code = "catalog_incompatible";
    throw error;
  }

  return {
    ok: true,
    base: draftBase,
    key: draftKey,
    health,
    connection,
    catalog,
  };
}

export function createConnectionController({
  initialSettings = { base: "", key: "" },
  storage = typeof globalThis !== "undefined" ? globalThis.localStorage : null,
  fetchImpl = globalThis.fetch,
  currentOrigin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "http://localhost",
  nowFn = () => Date.now(),
  onCommit = null,
} = {}) {
  let activeSettings = {
    base: normalizeBase(initialSettings.base),
    key: String(initialSettings.key ?? "").trim(),
  };
  let connectionRevision = 0;
  let grantRevision = 0;
  let testRevision = 0;
  let saveRevision = 0;
  let testAbort = null;
  let saveAbort = null;
  const grantCache = new Map();
  const inFlightGrants = new Set();

  function activeClient() {
    return createDraftClient({
      base: activeSettings.base,
      key: activeSettings.key,
      fetchImpl,
    });
  }

  function abortInFlightGrants() {
    for (const controller of inFlightGrants) {
      try {
        controller.abort();
      } catch (_) {
        /* ignore abort errors */
      }
    }
    inFlightGrants.clear();
  }

  function clearGrantCache() {
    grantRevision += 1;
    abortInFlightGrants();
    grantCache.clear();
  }

  function mediaCacheKey(rev, base, key, action, rel) {
    return `${rev}\0${base}\0${key}\0${action}\0${rel}`;
  }

  function cachedMediaUrl(asset, action = "view") {
    const rel = assetRel(asset);
    if (!rel) return "";
    if (!activeSettings.key) {
      const prefix = action === "download" ? "/api/download/" : "/api/files/";
      return `${activeSettings.base}${prefix}${rel}`;
    }
    const cacheKey = mediaCacheKey(connectionRevision, activeSettings.base, activeSettings.key, action, rel);
    const entry = grantCache.get(cacheKey);
    if (entry && entry.expiresAtMs - nowFn() > 15_000) {
      return entry.url;
    }
    return "";
  }

  async function resolveMediaUrl(asset, action = "view", { forceRefresh = false, signal = undefined } = {}) {
    const rel = assetRel(asset);
    if (!rel) return "";
    const reqConnectionRevision = connectionRevision;
    const reqGrantRevision = grantRevision;
    const reqBase = activeSettings.base;
    const reqKey = activeSettings.key;
    const isStale = () =>
      reqConnectionRevision !== connectionRevision ||
      reqGrantRevision !== grantRevision ||
      reqBase !== activeSettings.base ||
      reqKey !== activeSettings.key;

    if (!reqKey) {
      const prefix = action === "download" ? "/api/download/" : "/api/files/";
      return `${reqBase}${prefix}${rel}`;
    }
    const cacheKey = mediaCacheKey(reqConnectionRevision, reqBase, reqKey, action, rel);
    const existing = grantCache.get(cacheKey);
    if (!forceRefresh && existing && existing.expiresAtMs - nowFn() > 15_000) {
      return existing.url;
    }

    let reqOrigin;
    try {
      reqOrigin = originOf(reqBase, currentOrigin);
    } catch (_) {
      return "";
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    if (controller) inFlightGrants.add(controller);
    const onExternalAbort = () => controller?.abort?.();
    if (signal && controller) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const client = createDraftClient({ base: reqBase, key: reqKey, fetchImpl });
    let issued;
    try {
      issued = await client.post(
        "/api/media-grant",
        { rel, action },
        controller ? { signal: controller.signal } : {},
      );
    } catch (error) {
      if (isStale()) return "";
      throw error;
    } finally {
      if (controller) inFlightGrants.delete(controller);
      if (signal && controller) signal.removeEventListener?.("abort", onExternalAbort);
    }

    if (isStale()) {
      return "";
    }
    if (!issued || typeof issued.url !== "string" || !issued.url.trim()) {
      return "";
    }
    const rawUrl = issued.url.trim();
    const fullUrl = rawUrl.startsWith("http://") || rawUrl.startsWith("https://")
      ? rawUrl
      : `${reqBase}${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
    try {
      if (originOf(fullUrl, currentOrigin) !== reqOrigin) {
        return "";
      }
    } catch (_) {
      return "";
    }
    if (isStale()) {
      return "";
    }
    const expiresAtMs = issued.expires_at ? Number(issued.expires_at) * 1000 : nowFn() + 90_000;
    grantCache.set(cacheKey, { url: fullUrl, grantId: issued.grant_id || null, expiresAtMs });
    return fullUrl;
  }

  async function revokeGrants({ grantId = null, all = true } = {}) {
    const reqBase = activeSettings.base;
    const reqKey = activeSettings.key;
    clearGrantCache();
    if (!reqKey) return { ok: true };
    const client = createDraftClient({ base: reqBase, key: reqKey, fetchImpl });
    return client.post("/api/media-grant/revoke", grantId ? { grant_id: grantId } : { all: Boolean(all) });
  }

  async function testDraft(draft, { confirmKeyOnOriginChange = false } = {}) {
    const myTestRevision = ++testRevision;
    const mySaveRevision = saveRevision;
    testAbort?.abort?.();
    testAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
    const signal = testAbort?.signal;
    try {
      const result = await verifyDraftConnection({
        activeSettings,
        draft,
        confirmKeyOnOriginChange,
        fetchImpl,
        signal,
        currentOrigin,
      });
      if (myTestRevision !== testRevision || mySaveRevision !== saveRevision) {
        return { ok: false, stale: true };
      }
      return { ok: true, stale: false, ...result };
    } catch (error) {
      if (myTestRevision !== testRevision || mySaveRevision !== saveRevision) {
        return { ok: false, stale: true };
      }
      const redacted = new Error(redactSecrets(error?.message || "Connection check failed", [draft?.key, activeSettings.key]));
      redacted.code = error?.code;
      redacted.status = error?.status;
      return { ok: false, stale: false, error: redacted };
    }
  }

  async function saveDraft(draft, { confirmKeyOnOriginChange = false } = {}) {
    const mySaveRevision = ++saveRevision;
    testRevision += 1;
    testAbort?.abort?.();
    saveAbort?.abort?.();
    saveAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
    const signal = saveAbort?.signal;
    try {
      const result = await verifyDraftConnection({
        activeSettings,
        draft,
        confirmKeyOnOriginChange,
        fetchImpl,
        signal,
        currentOrigin,
      });
      if (mySaveRevision !== saveRevision) {
        return { ok: false, stale: true };
      }
      activeSettings = { base: result.base, key: result.key };
      connectionRevision += 1;
      clearGrantCache();
      // Never persist the raw workspace secret to browser localStorage; only store non-secret base URL.
      writeStoredBase(storage, activeSettings.base);
      if (onCommit) {
        onCommit({ settings: { ...activeSettings }, health: result.health, catalog: result.catalog });
      }
      return {
        ok: true,
        stale: false,
        settings: { ...activeSettings },
        health: result.health,
        catalog: result.catalog,
      };
    } catch (error) {
      if (mySaveRevision !== saveRevision) {
        return { ok: false, stale: true };
      }
      const redacted = new Error(redactSecrets(error?.message || "Save failed", [draft?.key, activeSettings.key]));
      redacted.code = error?.code;
      redacted.status = error?.status;
      return { ok: false, stale: false, error: redacted };
    }
  }

  return {
    getSettings() {
      return { ...activeSettings };
    },
    getRevision() {
      return connectionRevision;
    },
    activeClient,
    cachedMediaUrl,
    resolveMediaUrl,
    revokeGrants,
    clearGrantCache,
    testDraft,
    saveDraft,
  };
}
