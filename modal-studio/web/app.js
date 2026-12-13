/* Modal Studio — node canvas UI (no build step, vanilla ES modules). */
import {
  LS_SETTINGS,
  assetRel,
  clearLegacyStoredKey,
  createConnectionController,
  originOf,
  readStoredSettings,
  redactSecrets,
  sanitizeGraphPayload,
} from "./connection.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const LS_GRAPH = "modalstudio.graph.v2";
const FREE_CREDIT = 30;

const ICONS = {
  text: `<svg viewBox="0 0 24 24"><path d="M5 6.5V5h14v1.5M12 5v14M8.5 19h7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  image: `<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="9" cy="10" r="1.6" fill="currentColor"/><path d="m4.5 17 5-5 3.5 3.5L16 12l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  video: `<svg viewBox="0 0 24 24"><rect x="3.5" y="5.5" width="12.5" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m16 10.5 4.5-2.6v8.2L16 13.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9.5 9.8v4.4l3.6-2.2-3.6-2.2Z" fill="currentColor"/></svg>`,
  audio: `<svg viewBox="0 0 24 24"><path d="M4 13v-2M7.5 16V8M11 19V5M14.5 16V8M18 13.5v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  lipsync: `<svg viewBox="0 0 24 24"><path d="M4 9.5c3-3.2 13-3.2 16 0-3 5.6-13 5.6-16 0Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M7 12.5c3 1.6 7 1.6 10 0" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  preview: `<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10 9.5 5 2.5-5 2.5v-5Z" fill="currentColor"/></svg>`,
  play: `<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5-11-6.5Z" fill="currentColor"/></svg>`,
  trash: `<svg viewBox="0 0 24 24"><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7M10 10.5v5.5M14 10.5v5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  dice: `<svg viewBox="0 0 24 24"><rect x="4.5" y="4.5" width="15" height="15" rx="4" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="9" cy="9" r="1.3" fill="currentColor"/><circle cx="15" cy="15" r="1.3" fill="currentColor"/><circle cx="15" cy="9" r="1.3" fill="currentColor"/><circle cx="9" cy="15" r="1.3" fill="currentColor"/></svg>`,
  upload: `<svg viewBox="0 0 24 24"><path d="M12 16V5m0 0 4 4m-4-4L8 9M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  link: `<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1.2-1.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  expand: `<svg viewBox="0 0 24 24"><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  download: `<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0 4-4m-4 4-4-4M5 19h14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  film: `<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 5v14M17 5v14M3.5 9.5h3.5M3.5 14.5h3.5M17 9.5h3.5M17 14.5h3.5" stroke="currentColor" stroke-width="1.4"/></svg>`,
  imageIcon: `<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="9" cy="10" r="1.6" fill="currentColor"/><path d="m4.5 17 5-5 3.5 3.5L16 12l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
};

const TYPES = {
  prompt: { title: "Промпт", subtitle: "текст", color: "#8b95a5", icon: "text", kind: null },
  image: { title: "Фото", subtitle: "H3 Image", color: "#4f8cff", icon: "image", kind: "image" },
  video: { title: "Видео", subtitle: "H3 video", color: "#a06bff", icon: "video", kind: "video" },
  tts: { title: "Озвучка", subtitle: "Qwen3 TTS", color: "#3ddc97", icon: "audio", kind: "tts" },
  lipsync: { title: "Липсинк", subtitle: "LatentSync", color: "#ff6b8a", icon: "lipsync", kind: "lipsync" },
  preview: { title: "Просмотр", subtitle: "результат", color: "#ffb454", icon: "preview", kind: null },
};

const PORTS = {
  prompt: { in: [], out: [{ id: "text", label: "Текст", type: "text" }] },
  image: {
    in: [
      { id: "text", label: "Текст", type: "text" },
      { id: "refs", label: "Рефы", type: "image", multi: true },
    ],
    out: [{ id: "image", label: "Фото", type: "image" }],
  },
  video: {
    in: [
      { id: "text", label: "Текст", type: "text" },
      { id: "first", label: "Первый", type: "image" },
      { id: "last", label: "Последний", type: "image" },
    ],
    out: [{ id: "video", label: "Видео", type: "video" }],
  },
  tts: {
    in: [
      { id: "text", label: "Текст", type: "text" },
      { id: "audio", label: "Голос", type: "audio" },
    ],
    out: [{ id: "audio", label: "Аудио", type: "audio" }],
  },
  lipsync: {
    in: [
      { id: "video", label: "Видео", type: "video" },
      { id: "audio", label: "Аудио", type: "audio" },
    ],
    out: [{ id: "video", label: "Видео", type: "video" }],
  },
  preview: { in: [{ id: "any", label: "Вход", type: "any" }], out: [] },
};

const state = {
  models: [],
  gpus: {},
  authRequired: false,
  mode: "mock",
  nodes: [],
  edges: [],
  view: { x: 0, y: 0, k: 1 },
  selected: null,
  selectedEdge: null,
  settings: { base: "", key: "" },
  hasLegacyStoredKey: false,
  busy: false,
  stopRequested: false,
  activeJobs: new Set(),
  drag: null,
  wiring: null,
  panning: null,
  jobs: [],
  stats: { spent_usd: 0, gpu_seconds: 0, jobs: 0 },
  storage: null,
  dirty: false,
  screen: "generators",
  gen: {
    category: "image", modelId: null, gpu: null,
    params: {}, inputs: { images: [], first_frame: [], last_frame: [], ref_images: [], ref_videos: [], ref_audios: [], audio: [], video: [] },
    status: "idle", progress: 0, stage: "", output: null, jobId: null, error: "", cost: 0, seconds: 0,
  },
  genJobs: [],
};

/* ------------------------------------------------------------------ api */
let connectionController = createConnectionController({
  initialSettings: state.settings,
  storage: localStorage,
  onCommit({ settings, health, catalog }) {
    state.settings = { ...settings };
    state.hasLegacyStoredKey = false;
    if (health?.mode) state.mode = health.mode;
    if (catalog) applyCatalogData(catalog);
  },
});

const API = {
  base() { return connectionController.getSettings().base; },
  key() { return connectionController.getSettings().key; },
  url(path) { return connectionController.activeClient().url(path); },
  fileUrl(asset) {
    return connectionController.cachedMediaUrl(asset, "view");
  },
  downloadUrl(asset) {
    return connectionController.cachedMediaUrl(asset, "download") || "#";
  },
  mediaAttrs(asset, extra = "") {
    const rel = assetRel(asset);
    const cached = this.fileUrl(asset);
    const srcAttr = cached ? ` src="${esc(cached)}"` : "";
    return `data-media-rel="${esc(rel)}"${srcAttr}${extra ? ` ${extra}` : ""}`;
  },
  downloadAttrs(asset, extra = "") {
    const rel = assetRel(asset);
    const name = asset?.name || rel.split("/").pop() || "result";
    const cached = connectionController.cachedMediaUrl(asset, "download");
    const hrefAttr = cached ? `href="${esc(cached)}"` : `href="#download"`;
    return `${hrefAttr} data-download-rel="${esc(rel)}" data-download-name="${esc(name)}" download="${esc(name)}" rel="noopener"${extra ? ` ${extra}` : ""}`;
  },
  async resolveMedia(asset, action = "view", options = {}) {
    return connectionController.resolveMediaUrl(asset, action, options);
  },
  async req(path, options = {}) {
    return connectionController.activeClient().req(path, options);
  },
  get(path) { return this.req(path); },
  post(path, body) { return this.req(path, { method: "POST", body: JSON.stringify(body) }); },
  async upload(file) {
    return connectionController.activeClient().upload(file);
  },
};

function hydrateMedia(root = document) {
  if (!root) return;
  const hydrateRevision = connectionController.getRevision();
  $$("[data-media-rel]", root).forEach((el) => {
    const rel = el.dataset.mediaRel;
    if (!rel) return;
    if (!el.getAttribute("src")) {
      API.resolveMedia({ rel }, "view").then((url) => {
        if (url && el.isConnected && el.dataset.mediaRel === rel && connectionController.getRevision() === hydrateRevision) {
          el.setAttribute("src", url);
        }
      }).catch(() => {});
    }
    if (el.tagName === "IMG" && !el.dataset.mediaRetryBound) {
      el.dataset.mediaRetryBound = "1";
      el.addEventListener("error", () => {
        if (el.dataset.retry) return;
        el.dataset.retry = "1";
        const retryRevision = connectionController.getRevision();
        setTimeout(() => {
          if (connectionController.getRevision() !== retryRevision) return;
          API.resolveMedia({ rel }, "view", { forceRefresh: true }).then((url) => {
            if (url && el.isConnected && el.dataset.mediaRel === rel && connectionController.getRevision() === retryRevision) {
              el.setAttribute("src", url);
            }
          }).catch(() => {});
        }, 1200);
      });
    }
  });
  $$("a[data-download-rel]", root).forEach((link) => {
    if (link.dataset.downloadBound) return;
    link.dataset.downloadBound = "1";
    const rel = link.dataset.downloadRel;
    const filename = link.dataset.downloadName || rel.split("/").pop() || "result";
    link.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const clickRevision = connectionController.getRevision();
      try {
        const url = await API.resolveMedia({ rel }, "download", { forceRefresh: true });
        if (!url || connectionController.getRevision() !== clickRevision) return;
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        anchor.rel = "noopener";
        anchor.style.display = "none";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } catch (error) {
        toast(redactSecrets(error.message, [API.key()]), "error");
      }
    });
  });
}

/* ------------------------------------------------------------- helpers */
function uid(prefix = "n") { return `${prefix}${Math.random().toString(36).slice(2, 9)}`; }
function modelOf(node) { return state.models.find((m) => m.id === node.modelId) || null; }
function gpuOptions(model) {
  const list = (model?.gpu_options && model.gpu_options.length) ? model.gpu_options : [model?.gpu].filter(Boolean);
  return list.filter((key) => state.gpus[key]);
}
function nodeGpu(node, model) {
  const options = gpuOptions(model);
  if (options.includes(node.gpu)) return node.gpu;
  return model?.gpu && options.includes(model.gpu) ? model.gpu : options[0] || model?.gpu || "";
}
function priceFor(node, model) {
  const gpu = state.gpus[nodeGpu(node, model)];
  return gpu ? gpu.usd_per_sec * model.estimate_seconds : model.price_usd;
}
function fmtCost(n) {
  if (n == null) return "—";
  if (n === 0) return "$0";
  return `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
}
function fmtTime(seconds) {
  if (seconds == null) return "—";
  if (seconds < 60) return `${Math.round(seconds)} с`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return s ? `${m} мин ${s} с` : `${m} мин`;
}
function fmtBytes(bytes) {
  if (!bytes) return "0";
  if (bytes > 1e9) return `${(bytes / 1e9).toFixed(1)} ГБ`;
  if (bytes > 1e6) return `${(bytes / 1e6).toFixed(1)} МБ`;
  return `${Math.round(bytes / 1e3)} КБ`;
}
function modelKinds(type) {
  if (type === "image") return ["image", "image_edit"];
  if (type === "video") return ["video"];
  if (type === "tts") return ["tts"];
  if (type === "lipsync") return ["lipsync"];
  return [];
}
function modelsFor(type) { const kinds = modelKinds(type); return state.models.filter((m) => kinds.includes(m.kind)); }
function defaultModel(type) {
  const preferred = { image: "h3-image-quick", video: "h3-video-quick", tts: "qwen3-tts", lipsync: "latentsync-1.6" }[type];
  const list = modelsFor(type);
  return list.find((m) => m.id === preferred) || list[0] || null;
}
function specVisible(spec, params) {
  if (!spec.visible_if) return true;
  const current = params[spec.visible_if.key];
  return (spec.visible_if.in || []).includes(current);
}
function edgeInto(nodeId, port) { return state.edges.find((e) => e.to === nodeId && e.toPort === port); }
function edgesInto(nodeId, port) { return state.edges.filter((e) => e.to === nodeId && e.toPort === port); }
function sourceNode(edge) { return state.nodes.find((n) => n.id === edge.from); }
function incomingText(node) {
  const edge = edgesInto(node.id, "text")[0];
  if (!edge) return null;
  const source = sourceNode(edge);
  if (!source) return null;
  return source.type === "prompt" ? (source.text || "") : null;
}
function hasIncomingText(node) { return edgesInto(node.id, "text").length > 0; }
function isTaskNode(node) { return ["image", "video", "tts", "lipsync"].includes(node.type); }

function assetInputs(node, port, kind) {
  const out = [];
  for (const edge of edgesInto(node.id, port)) {
    const source = sourceNode(edge);
    if (!source || !source.result) continue;
    for (const asset of source.result) {
      if (asset.kind === kind) out.push({ rel: asset.rel, kind: asset.kind, name: asset.name });
    }
  }
  return out;
}

function toast(message, type = "", ms = 3600) {
  const wrap = $("#toasts");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="toast-dot"></span><span>${esc(message)}</span>`;
  wrap.appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; el.style.transition = "opacity .2s"; setTimeout(() => el.remove(), 220); }, ms);
}

/* --------------------------------------------------------------- models */
function applyCatalogData(data) {
  state.models = data.models || [];
  state.gpus = data.gpus || {};
  state.authRequired = !!data.auth_required;
  if (data.mode) state.mode = data.mode;
  renderRailModels();
  updateChrome();
}

async function loadCatalog() {
  const data = await API.get("/api/catalog");
  applyCatalogData(data);
  return data;
}

function newParams(model) {
  const params = {};
  for (const spec of model?.params || []) params[spec.key] = spec.default;
  return params;
}

function createNode(type, x, y, modelId) {
  const model = modelId ? state.models.find((m) => m.id === modelId) : defaultModel(type);
  const node = {
    id: uid(),
    type,
    x: Math.round(x),
    y: Math.round(y),
    modelId: model?.id || null,
    gpu: model?.gpu || null,
    params: newParams(model),
    text: "",
    inputs: { images: [], first_frame: [], last_frame: [], audio: [], video: [] },
    status: "idle",
    progress: 0,
    stage: "",
    error: "",
    result: null,
    jobId: null,
    cost: 0,
    seconds: 0,
  };
  return node;
}

/* ------------------------------------------------------------------ render */
function scheduleWires() { requestAnimationFrame(() => renderWires()); }

function renderAll() {
  renderNodes();
  scheduleWires();
  updateEmpty();
  updateChrome();
}

function renderNodes() {
  const host = $("#nodes");
  host.innerHTML = "";
  for (const node of state.nodes) host.appendChild(buildNode(node));
}

function nodeElOf(id) { return $(`.node[data-id="${id}"]`); }

function buildNode(node) {
  const meta = TYPES[node.type];
  const model = modelOf(node);
  const el = document.createElement("article");
  el.className = `node ${node.type}-node`;
  if (state.selected === node.id) el.classList.add("selected");
  if (node.status === "running" || node.status === "queued") el.classList.add("is-running");
  if (node.status === "queued") el.classList.add("is-queued");
  if (node.status === "done") el.classList.add("is-done");
  if (node.status === "error") el.classList.add("is-error");
  el.dataset.id = node.id;
  el.style.left = `${node.x}px`;
  el.style.top = `${node.y}px`;
  el.style.setProperty("--c", meta.color);

  const portDefs = PORTS[node.type];
  const inputPorts = (portDefs.in || []).filter((p) => {
    if (node.type === "image" && p.id === "refs") return model && model.kind === "image_edit";
    if (node.type === "video" && model && model.mode === "r2v" && ["first", "last"].includes(p.id)) return false;
    return true;
  });
  const pins = [
    ...inputPorts.map((p) => pinHtml(node, p, "in")),
    ...(portDefs.out || []).map((p) => pinHtml(node, p, "out")),
  ].join("");

  const badge = model?.badge ? `<span class="badge ${esc(model.badge)}">${esc(model.badge)}</span>` : "";
  const header = `
    <header class="node-head">
      <span class="node-icon">${ICONS[meta.icon] || ""}</span>
      <span class="node-title"><b>${esc(meta.title)}</b><small>${esc(model ? model.maker : meta.subtitle)}</small></span>
      ${badge}
      <button class="node-info" title="Что умеет эта модель">i</button>
      <button class="node-menu" title="Удалить ноду">${ICONS.trash}</button>
    </header>`;

  let body = "";
  if (node.type === "prompt") body = promptBody(node);
  else if (node.type === "preview") body = previewBody(node);
  else body = taskBody(node, model);

  const footer = footerHtml(node);
  el.innerHTML = `${header}<div class="node-body">${pins}${body}</div>${footer}`;

  // header drag + delete
  const head = $(".node-head", el);
  head.addEventListener("pointerdown", (event) => startNodeDrag(event, node, el));
  $(".node-menu", el).addEventListener("click", (event) => { event.stopPropagation(); deleteNode(node.id); });
  const info = $(".node-info", el);
  if (info) info.addEventListener("click", (event) => { event.stopPropagation(); if (model) openModelInfo(model); });

  el.addEventListener("pointerdown", () => selectNode(node.id));
  bindNodeBody(el, node);
  return el;
}

function pinHtml(node, port, dir) {
  const connected = dir === "in" ? edgesInto(node.id, port.id).length > 0 : state.edges.some((e) => e.from === node.id && e.fromPort === port.id);
  return `<div class="pin ${dir} ${port.type} ${connected ? "connected" : ""}" data-node="${node.id}" data-port="${port.id}" data-dir="${dir}" data-type="${port.type}" title="${esc(port.label)}"><i></i>${esc(port.label)}</div>`;
}

function promptBody(node) {
  const count = (node.text || "").length;
  return `
    <div class="field">
      <textarea class="prompt-area" data-prompt placeholder="Опиши сцену: кто в кадре, где, свет, оптика, движение камеры…">${esc(node.text || "")}</textarea>
      <div class="prompt-count"><span data-count>${count}</span> символов</div>
    </div>
    <div class="link-note">${ICONS.link}<span>Подключи к ноде «Фото», «Видео» или «Озвучка», чтобы передать текст.</span></div>`;
}

function modelSelectHtml(node) {
  const list = modelsFor(node.type);
  if (!list.length) return `<div class="field"><div class="hint">Нет моделей этого типа в каталоге.</div></div>`;
  const options = list
    .map((m) => `<option value="${esc(m.id)}" ${m.id === node.modelId ? "selected" : ""}>${esc(m.title)}${m.badge === "full" ? " · full" : m.badge === "quick" ? " · quick" : ""}</option>`)
    .join("");
  return `<div class="model-row"><select data-model>${options}</select></div>`;
}

function gpuSelectHtml(node, model) {
  const options = gpuOptions(model);
  if (options.length < 2) return "";
  const current = nodeGpu(node, model);
  return `<div class="gpu-row"><span class="gpu-key">GPU</span><select data-gpu>${options.map((key) => {
    const gpu = state.gpus[key];
    const label = String(gpu.label || key).replace("NVIDIA ", "");
    return `<option value="${esc(key)}" ${key === current ? "selected" : ""}>${esc(label)} · $${gpu.usd_per_hour}/ч</option>`;
  }).join("")}</select></div>`;
}

function modelMetaHtml(model, node) {
  if (!model) return "";
  return `<div class="model-meta">
    <span>≈ <b>${fmtCost(priceFor(node, model))}</b></span><span class="sep">·</span>
    <span>~${fmtTime(model.estimate_seconds)}</span><span class="sep">·</span>
    <span>${model.weights_gb ? `${model.weights_gb} ГБ весов` : "веса на volume"}</span>
  </div>`;
}

function taskBody(node, model) {
  if (!model) {
    return `<div class="field"><div class="hint">Нет доступных моделей. Проверь каталог и ключ доступа.</div></div>`;
  }
  let html = modelSelectHtml(node) + gpuSelectHtml(node, model) + modelMetaHtml(model, node);

  const slots = slotDefs(node, model);
  if (slots.length) html += slotsHtml(node, slots);

  const fields = [];
  const advanced = [];
  for (const spec of model.params) {
    if (!specVisible(spec, node.params)) continue;
    if (node.type !== "prompt" && spec.key === "prompt" && hasIncomingText(node)) continue;
    if (node.type === "tts" && spec.key === "tts_text" && hasIncomingText(node)) continue;
    const field = fieldHtml(node, spec);
    if (!field) continue;
    (spec.advanced ? advanced : fields).push(field);
  }
  if (node.type !== "prompt" && hasIncomingText(node)) {
    const linked = incomingText(node) || "";
    html += `<div class="edge-chip"><i></i>текст из «Промпт»</div>`;
    if (linked.trim()) html += `<div class="linked-text">${esc(linked.slice(0, 150))}${linked.length > 150 ? "…" : ""}</div>`;
  }
  if (fields.length) html += `<div class="param-grid">${fields.join("")}</div>`;
  if (advanced.length) {
    html += `<details class="advanced"><summary>Дополнительно</summary><div class="adv-body">${advanced.join("")}</div></details>`;
  }

  if (isTaskNode(node)) html += previewHtml(node);
  return html;
}

function fieldHtml(node, spec) {
  const value = node.params[spec.key];
  const label = esc(spec.label || spec.key);
  const help = spec.help ? `<span class="hint">${esc(spec.help)}</span>` : "";
  const wide = ["textarea", "seed"].includes(spec.type) || spec.key === "prompt" ? "wide" : "";

  if (spec.type === "textarea") {
    const rows = spec.key === "prompt" ? 4 : 2;
    return `<div class="field wide"><label>${label}</label>
      <textarea data-param="${esc(spec.key)}" rows="${rows}" placeholder="${esc(spec.placeholder || "")}">${esc(value ?? "")}</textarea>${help}</div>`;
  }
  if (spec.type === "enum") {
    const options = spec.options || [];
    const labels = spec.options_labels || options;
    if (options.length <= 4) {
      const buttons = options.map((option, index) => {
        const text = String(labels[index] ?? option).replace(" секунд", " с").replace(" секунды", " с").replace(" секунд", " с");
        return `<button type="button" data-enum="${esc(option)}" class="${String(value) === String(option) ? "active" : ""}">${esc(text)}</button>`;
      }).join("");
      return `<div class="field ${wide}"><label>${label}</label><div class="segmented" data-enum-group="${esc(spec.key)}">${buttons}</div>${help}</div>`;
    }
    return `<div class="field"><label>${label}</label><select data-param="${esc(spec.key)}">${options.map((option, i) => `<option value="${esc(option)}" ${String(value) === String(option) ? "selected" : ""}>${esc(labels[i] ?? option)}</option>`).join("")}</select>${help}</div>`;
  }
  if (spec.type === "seed") {
    return `<div class="field wide"><label>${label}</label><div class="seed-row">
      <input data-param="${esc(spec.key)}" type="number" value="${esc(value ?? -1)}" step="1" />
      <button type="button" class="dice" data-dice title="Случайный seed">${ICONS.dice}</button>
    </div></div>`;
  }
  if (spec.type === "bool") {
    return `<div class="field"><label>${label}</label><label class="toggle"><input type="checkbox" data-param="${esc(spec.key)}" ${value ? "checked" : ""}/><span class="track"></span><span>${value ? "вкл" : "выкл"}</span></label>${help}</div>`;
  }
  if (spec.type === "int" || spec.type === "float") {
    const step = spec.type === "float" ? spec.step || 0.1 : 1;
    return `<div class="field"><label>${label}</label><input data-param="${esc(spec.key)}" type="number" value="${esc(value ?? "")}" min="${spec.min ?? ""}" max="${spec.max ?? ""}" step="${step}" /><span class="hint">${esc(spec.help || "")}</span></div>`;
  }
  return `<div class="field ${wide}"><label>${label}</label><input data-param="${esc(spec.key)}" type="text" value="${esc(value ?? "")}" placeholder="${esc(spec.placeholder || "")}" />${help}</div>`;
}

function slotDefs(node, model) {
  const defs = [];
  if (node.type === "image" && model.kind === "image_edit") {
    defs.push({ slot: "images", port: "refs", kind: "image", max: model.inputs?.images?.max || 6, label: "Референс", required: true });
  }
  if (node.type === "video" && model.mode === "r2v") {
    defs.push({ slot: "ref_images", port: null, kind: "image", max: model.inputs?.ref_images?.max || 9, label: "Референс-фото" });
    defs.push({ slot: "ref_videos", port: null, kind: "video", max: model.inputs?.ref_videos?.max || 3, label: "Референс-видео" });
    defs.push({ slot: "ref_audios", port: null, kind: "audio", max: model.inputs?.ref_audios?.max || 3, label: "Референс-аудио" });
  } else if (node.type === "video") {
    defs.push({ slot: "first_frame", port: "first", kind: "image", max: 1, label: "Первый кадр", group: "frames" });
    if (model.task !== "wan22") defs.push({ slot: "last_frame", port: "last", kind: "image", max: 1, label: "Последний кадр", group: "frames" });
  }
  if (node.type === "tts" && (node.params.tts_mode === "clone" || model.task === "chatterbox")) {
    defs.push({ slot: "audio", port: "audio", kind: "audio", max: 1, label: "Голос 3–10 с", required: true });
  }
  if (node.type === "lipsync") {
    defs.push({ slot: "video", port: "video", kind: "video", max: 1, label: "Видео", required: true });
    defs.push({ slot: "audio", port: "audio", kind: "audio", max: 1, label: "Речь", required: true });
  }
  return defs;
}

function slotsHtml(node, defs) {
  const groups = [];
  const byKey = new Map();
  for (const def of defs) {
    const key = def.group || def.slot;
    if (!byKey.has(key)) { const group = { key, defs: [] }; byKey.set(key, group); groups.push(group); }
    byKey.get(key).defs.push(def);
  }
  const rows = groups.map((group) => {
    const defsHtml = group.defs.map((def) => {
      const assets = node.inputs[def.slot] || [];
      const edges = def.port ? edgesInto(node.id, def.port) : [];
      const items = [];
      assets.forEach((asset, index) => items.push(slotAssetHtml(asset, def, index)));
      if (assets.length < def.max && edges.length === 0) items.push(slotEmptyHtml(def, edges.length));
      const chips = edges.map((edge) => {
        const source = sourceNode(edge);
        if (!source) return "";
        const linked = (source.result || []).find((asset) => asset.kind === def.kind);
        const thumb = linked && linked.kind === "image" ? `<img ${API.mediaAttrs(linked, 'alt=""')}/>` : "";
        return `<span class="edge-chip">${thumb}<i></i>${esc(TYPES[source.type].title)}</span>`;
      }).join("");
      return `${items.join("")}${chips}`;
    }).join("");
    return `<div class="slot-row" data-slot-row="${esc(group.key)}">${defsHtml}</div>`;
  });
  return `<div class="slots">${rows.join("")}</div>`;
}

function slotAssetHtml(asset, def, index) {
  if (def.kind === "image") {
    return `<div class="slot filled" data-slot="${esc(def.slot)}" data-index="${index}" data-accept="image" title="${esc(asset.name || "")}">
      <img ${API.mediaAttrs(asset, 'alt="" draggable="false"')}/>
      <button class="slot-remove" data-remove="${esc(def.slot)}" data-index="${index}" title="Убрать">×</button>
    </div>`;
  }
  const icon = def.kind === "video" ? ICONS.film : ICONS.audio;
  return `<div class="slot filled slot-audio" data-slot="${esc(def.slot)}" data-index="${index}" data-accept="${esc(def.kind)}" title="${esc(asset.name || "")}">
    <span class="wave">${icon}</span>
    <span class="slot-text"><b>${esc(asset.name || def.label)}</b><small>${asset.kind === "audio" ? "аудио" : "видео"}</small></span>
    <button class="slot-remove" data-remove="${esc(def.slot)}" data-index="${index}" title="Убрать">×</button>
  </div>`;
}

function slotEmptyHtml(def, edgeCount) {
  return `<div class="slot" data-slot="${esc(def.slot)}" data-accept="${esc(def.kind)}" title="${esc(def.label)}">
    <span class="slot-plus">+</span>
    <span class="slot-text"><b>${esc(def.label)}</b><small>${edgeCount ? "или связь" : "файл"}</small></span>
  </div>`;
}

function previewBody(node) {
  const edge = edgesInto(node.id, "any")[0];
  const source = edge ? sourceNode(edge) : null;
  const result = source?.result?.[0];
  let inner = `<div class="preview-empty">${ICONS.link}<span>Подключи «Фото», «Видео» или «Озвучку» и запусти граф — результат появится здесь.</span></div>`;
  if (result) {
    if (result.kind === "image") inner = `<img ${API.mediaAttrs(result, 'alt="" loading="lazy"')}/>`;
    else if (result.kind === "video") inner = `<video ${API.mediaAttrs(result, 'controls playsinline preload="metadata"')}></video>`;
    else if (result.kind === "audio") inner = `<audio ${API.mediaAttrs(result, 'controls preload="metadata"')}></audio>`;
  }
  const meta = source
    ? `<b>${esc(TYPES[source.type].title)}</b><span class="sep">·</span><span>${esc(modelOf(source)?.title || "")}</span>`
    : `<span>вход не подключён</span>`;
  return `<div class="preview-stage">${inner}</div><div class="model-meta" style="margin-top:2px">${meta}</div>`;
}

function previewHtml(node) {
  const result = node.result && node.result[0];
  const running = node.status === "running" || node.status === "queued";
  if (!result && !running) return "";
  let inner = `<div class="preview-empty">${ICONS.imageIcon}<span>Результат появится здесь</span></div>`;
  if (result) {
    if (result.kind === "image") inner = `<img ${API.mediaAttrs(result, 'alt="" loading="lazy"')}/>`;
    else if (result.kind === "video") inner = `<video ${API.mediaAttrs(result, 'controls playsinline preload="metadata"')}></video>`;
    else if (result.kind === "audio") inner = `<audio ${API.mediaAttrs(result, 'controls preload="metadata"')}></audio>`;
  }
  const tag = result
    ? `<span class="preview-tag">${result.width ? `${result.width}×${result.height}` : fmtBytes(result.bytes)}${result.duration ? ` · ${result.duration.toFixed(1)} с` : ""}</span>`
    : "";
  const actions = result
    ? `<div class="preview-bar">
         <button type="button" class="preview-action" data-expand>${ICONS.expand}<span>Открыть</span></button>
         <a class="preview-action" ${API.downloadAttrs(result)}>${ICONS.download}<span>Скачать</span></a>
       </div>`
    : "";
  const runningOverlay = running
    ? `<div class="preview-running"><span class="spinner"></span><span>${esc(node.stage || "Генерирую…")}</span></div>`
    : "";
  const cls = result ? "preview has-result" : "preview empty-preview";
  return `<div class="${cls}" data-preview>${inner}${tag}${actions}${runningOverlay}</div>`;
}

function footerHtml(node) {
  const model = modelOf(node);
  const running = node.status === "running" || node.status === "queued";
  const dotClass = node.status === "running" || node.status === "queued" ? "running" : node.status === "done" ? "done" : node.status === "error" ? "error" : "";
  let status = "Готов к запуску";
  if (node.status === "queued") status = "В очереди…";
  else if (node.status === "running") status = node.stage || "Генерирую…";
  else if (node.status === "done") status = `Готово${node.seconds ? ` · ${fmtTime(node.seconds)}` : ""}`;
  else if (node.status === "error") status = node.error || "Ошибка";
  else if (node.status === "canceled") status = "Отменено";
  else if (model) status = "Готов к запуску";
  if (node.type === "prompt") status = node.text ? "текст готов" : "впиши текст";
  if (node.type === "preview") status = edgesInto(node.id, "any").length ? "Показывает результат" : "Нет входа";
  const cost = node.cost ? `<span class="cost-tag">${fmtCost(node.cost)}</span>` : "";
  const percent = Math.round((node.progress || 0) * 100);
  return `<footer class="node-foot">
    <span class="status-dot ${dotClass}"></span>
    <span class="node-status ${node.status === "error" ? "error" : ""}">${esc(status)}</span>
    ${cost}
    ${isTaskNode(node) ? `<button class="run-node" data-run ${running ? "disabled" : ""}>${ICONS.play}${running ? `${percent}%` : "Run"}</button>` : ""}
    <span class="progress-line"><i style="width:${percent}%"></i></span>
  </footer>`;
}

/* --------------------------------------------------------------- binding */
function bindNodeBody(el, node) {
  hydrateMedia(el);
  const prompt = $("[data-prompt]", el);
  if (prompt) {
    prompt.addEventListener("input", () => {
      node.text = prompt.value;
      const count = $("[data-count]", el);
      if (count) count.textContent = String(node.text.length);
      const status = $(".node-status", el);
      if (status && node.type === "prompt") status.textContent = `${node.text.length} символов`;
      saveGraphDebounced();
    });
  }

  const gpuSelect = $("[data-gpu]", el);
  if (gpuSelect) {
    gpuSelect.addEventListener("change", () => {
      node.gpu = gpuSelect.value;
      replaceNode(node);
      saveGraphDebounced();
    });
  }

  const select = $("[data-model]", el);
  if (select) {
    select.addEventListener("change", () => {
      node.modelId = select.value;
      const model = modelOf(node);
      node.gpu = model?.gpu || gpuOptions(model)[0] || null;
      node.params = { ...newParams(model), ...pickExisting(node.params, model) };
      node.result = null;
      node.status = "idle";
      pruneEdges(node);
      renderAll();
      saveGraphDebounced();
    });
  }

  $$("[data-param]", el).forEach((input) => {
    const key = input.dataset.param;
    const spec = (modelOf(node)?.params || []).find((p) => p.key === key) || {};
    const handler = () => {
      if (input.type === "checkbox") node.params[key] = input.checked;
      else if (spec.type === "int" || spec.type === "seed") node.params[key] = parseInt(input.value || "0", 10);
      else if (spec.type === "float") node.params[key] = parseFloat(input.value || "0");
      else node.params[key] = input.value;
      if (key === "tts_mode") renderAll();
      saveGraphDebounced();
    };
    input.addEventListener("input", handler);
    input.addEventListener("change", handler);
  });

  $$("[data-enum-group]", el).forEach((group) => {
    group.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-enum]");
      if (!button) return;
      const key = group.dataset.enumGroup;
      node.params[key] = button.dataset.enum;
      renderAll();
      saveGraphDebounced();
    });
  });

  const dice = $("[data-dice]", el);
  if (dice) {
    dice.addEventListener("click", () => {
      const value = Math.floor(Math.random() * 2 ** 31);
      node.params.seed = value;
      const input = $('[data-param="seed"]', el);
      if (input) input.value = String(value);
      saveGraphDebounced();
    });
  }

  $$(".pin", el).forEach((pin) => {
    pin.addEventListener("pointerdown", (event) => startWiring(event, pin));
  });

  $$(".slot", el).forEach((slot) => {
    slot.addEventListener("click", (event) => {
      if (event.target.closest("[data-remove]")) return;
      if (slot.classList.contains("filled") && !slot.dataset.accept) return;
      openFilePicker(node, slot.dataset.slot, slot.dataset.accept);
    });
    slot.addEventListener("dragover", (event) => { event.preventDefault(); slot.classList.add("dragover"); });
    slot.addEventListener("dragleave", () => slot.classList.remove("dragover"));
    slot.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      slot.classList.remove("dragover");
      const files = Array.from(event.dataTransfer.files || []);
      if (files.length) handleFilesOnNode(node, files, slot.dataset.slot);
    });
  });

  $$("[data-remove]", el).forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const slot = button.dataset.remove;
      const index = Number(button.dataset.index || 0);
      node.inputs[slot] = (node.inputs[slot] || []).filter((_, i) => i !== index);
      replaceNode(node);
      saveGraphDebounced();
    });
  });

  const attach = $("[data-attach]", el);
  if (attach) attach.addEventListener("click", (event) => { event.stopPropagation(); openAttachPicker(node); });

  const run = $("[data-run]", el);
  if (run) run.addEventListener("click", (event) => { event.stopPropagation(); runOne(node.id); });

  const expand = $("[data-expand]", el);
  if (expand) expand.addEventListener("click", (event) => { event.stopPropagation(); if (node.result?.[0]) openLightbox(node.result[0]); });

  const previewStage = $(".preview-stage", el);
  if (previewStage) {
    const media = previewStage.querySelector("img, video");
    if (media) media.addEventListener("dblclick", () => {
      const edge = edgesInto(node.id, "any")[0];
      const source = edge ? sourceNode(edge) : null;
      if (source?.result?.[0]) openLightbox(source.result[0]);
    });
  }

  const preview = $("[data-preview]", el);
  if (preview && node.result?.[0]) {
    const media = preview.querySelector("img, video");
    if (media) media.addEventListener("dblclick", () => openLightbox(node.result[0]));
  }
}

function pickExisting(oldParams, model) {
  const out = {};
  for (const spec of model?.params || []) if (spec.key in oldParams) out[spec.key] = oldParams[spec.key];
  return out;
}

function pruneEdges(node) {
  const allowed = new Set((PORTS[node.type].in || []).map((p) => p.id));
  if (node.type === "image" && modelOf(node)?.kind !== "image_edit") allowed.delete("refs");
  state.edges = state.edges.filter((edge) => edge.to !== node.id || allowed.has(edge.toPort));
}

function replaceNode(node) {
  const old = nodeElOf(node.id);
  if (!old) return;
  old.replaceWith(buildNode(node));
  scheduleWires();
  updateEmpty();
}

/* --------------------------------------------------------------- drag/pan */
function startNodeDrag(event, node, el) {
  if (event.target.closest("button, select, input, textarea, .pin")) return;
  event.preventDefault();
  selectNode(node.id);
  const start = { x: event.clientX, y: event.clientY, nx: node.x, ny: node.y };
  const move = (moveEvent) => {
    node.x = Math.round(start.nx + (moveEvent.clientX - start.x) / state.view.k);
    node.y = Math.round(start.ny + (moveEvent.clientY - start.y) / state.view.k);
    el.style.left = `${node.x}px`;
    el.style.top = `${node.y}px`;
    scheduleWires();
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    saveGraphDebounced();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function startPan(event) {
  if (event.target.closest(".node, .zoombar, .empty-card, .canvas-hint, .pin, .wire")) return;
  if (event.button !== 0 && event.button !== 1) return;
  selectNode(null);
  selectEdge(null);
  $("#canvas").classList.add("panning");
  const start = { x: event.clientX, y: event.clientY, vx: state.view.x, vy: state.view.y };
  const move = (moveEvent) => {
    state.view.x = start.vx + (moveEvent.clientX - start.x);
    state.view.y = start.vy + (moveEvent.clientY - start.y);
    applyView();
  };
  const up = () => {
    $("#canvas").classList.remove("panning");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/* --------------------------------------------------------------- wiring */
function startWiring(event, pin) {
  event.stopPropagation();
  event.preventDefault();
  const from = { node: pin.dataset.node, port: pin.dataset.port, dir: pin.dataset.dir, type: pin.dataset.type };
  state.wiring = { from, x: event.clientX, y: event.clientY };
  const move = (moveEvent) => {
    state.wiring.x = moveEvent.clientX;
    state.wiring.y = moveEvent.clientY;
    renderWires();
  };
  const up = (upEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    const target = document.elementFromPoint(upEvent.clientX, upEvent.clientY)?.closest(".pin");
    const wiring = state.wiring;
    state.wiring = null;
    if (target && wiring) tryConnect(wiring.from, {
      node: target.dataset.node,
      port: target.dataset.port,
      dir: target.dataset.dir,
      type: target.dataset.type,
    });
    renderWires();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  renderWires();
}

function portDef(nodeId, portId, dir) {
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  return (PORTS[node.type][dir] || []).find((p) => p.id === portId) || null;
}

function tryConnect(from, to) {
  if (from.dir === to.dir) return;
  const source = from.dir === "out" ? from : to;
  const target = from.dir === "out" ? to : from;
  if (source.node === target.node) return;
  const sourceNode = state.nodes.find((n) => n.id === source.node);
  const targetNode = state.nodes.find((n) => n.id === target.node);
  if (!sourceNode || !targetNode) return;

  const outDef = portDef(source.node, source.port, "out");
  const inDef = portDef(target.node, target.port, "in");
  if (!outDef || !inDef) return;
  const compatible = inDef.type === "any" || outDef.type === inDef.type || inDef.type === outDef.type;
  if (!compatible) { toast(`Не совпадают типы: ${outDef.type} → ${inDef.type}`, "error"); return; }

  if (!inDef.multi) state.edges = state.edges.filter((e) => !(e.to === target.node && e.toPort === target.port));
  state.edges = state.edges.filter((e) => !(e.from === source.node && e.fromPort === source.port && e.to === target.node && e.toPort === target.port));
  if (createsCycle(source.node, target.node)) { toast("Нельзя замкнуть граф в кольцо", "error"); return; }
  state.edges.push({ id: uid("e"), from: source.node, fromPort: source.port, to: target.node, toPort: target.port });
  renderAll();
  saveGraphDebounced();
}

function createsCycle(fromNode, toNode) {
  const stack = [toNode];
  const seen = new Set();
  while (stack.length) {
    const current = stack.pop();
    if (current === fromNode) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of state.edges) if (edge.from === current) stack.push(edge.to);
  }
  return false;
}

function portPoint(nodeId, portId, dir) {
  const pin = $(`.pin[data-node="${nodeId}"][data-port="${portId}"][data-dir="${dir}"] i`);
  const nodeEl = nodeElOf(nodeId);
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!pin || !nodeEl || !node) return null;
  const pinRect = pin.getBoundingClientRect();
  const nodeRect = nodeEl.getBoundingClientRect();
  const k = state.view.k;
  return { x: node.x + (pinRect.left + pinRect.width / 2 - nodeRect.left) / k, y: node.y + (pinRect.top + pinRect.height / 2 - nodeRect.top) / k };
}

function renderWires() {
  const svg = $("#wires");
  const parts = [];
  for (const edge of state.edges) {
    const a = portPoint(edge.from, edge.fromPort, "out");
    const b = portPoint(edge.to, edge.toPort, "in");
    if (!a || !b) continue;
    const dx = clamp(Math.abs(b.x - a.x) * 0.5, 40, 180);
    const d = `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
    const selected = state.selectedEdge === edge.id ? "selected" : "";
    const outDef = portDef(edge.from, edge.fromPort, "out");
    const wireType = outDef?.type || "text";
    parts.push(`<path class="wire ${selected} type-${wireType}" data-edge="${edge.id}" d="${d}" vector-effect="non-scaling-stroke"/>`);
  }
  if (state.wiring) {
    const from = state.wiring.from;
    const a = portPoint(from.node, from.port, from.dir);
    if (a) {
      const canvas = $("#canvas").getBoundingClientRect();
      const b = { x: (state.wiring.x - canvas.left - state.view.x) / state.view.k, y: (state.wiring.y - canvas.top - state.view.y) / state.view.k };
      const dir = from.dir === "out" ? 1 : -1;
      const dx = clamp(Math.abs(b.x - a.x) * 0.5, 40, 180) * dir;
      parts.push(`<path class="wire temp" d="M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}" vector-effect="non-scaling-stroke"/>`);
    }
  }
  svg.innerHTML = parts.join("");
  $$(".wire[data-edge]", svg).forEach((path) => {
    path.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      selectEdge(path.dataset.edge);
    });
    path.addEventListener("dblclick", () => { removeEdge(path.dataset.edge); });
  });
}

/* ---------------------------------------------------------------- view */
function applyView() {
  $("#world").style.transform = `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.k})`;
  $("#zoom-value").textContent = `${Math.round(state.view.k * 100)}%`;
  const canvas = $("#canvas");
  canvas.style.backgroundSize = `100% 100%, 100% 100%, ${24 * state.view.k}px ${24 * state.view.k}px`;
  canvas.style.backgroundPosition = `0 0, 0 0, ${state.view.x}px ${state.view.y}px`;
  scheduleWires();
}

function fitView(animate = false) {
  if (!state.nodes.length) return;
  const canvas = $("#canvas");
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  state.nodes.forEach((node) => {
    const el = nodeElOf(node.id);
    const w = el ? el.offsetWidth : 350;
    const h = el ? el.offsetHeight : 320;
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + w);
    maxY = Math.max(maxY, node.y + h);
  });
  const pad = 60;
  const k = clamp(Math.min((width - pad * 2) / (maxX - minX || 1), (height - pad * 2) / (maxY - minY || 1)), 0.7, 1.05);
  state.view.k = k;
  state.view.x = (width - (maxX - minX) * k) / 2 - minX * k;
  state.view.y = (height - (maxY - minY) * k) / 2 - minY * k;
  if (animate) $("#world").style.transition = "transform .25s ease";
  applyView();
  if (animate) setTimeout(() => { $("#world").style.transition = ""; }, 280);
}

function zoomAt(factor, clientX, clientY) {
  const canvas = $("#canvas").getBoundingClientRect();
  const mx = (clientX ?? canvas.left + canvas.width / 2) - canvas.left;
  const my = (clientY ?? canvas.top + canvas.height / 2) - canvas.top;
  const old = state.view.k;
  const k = clamp(old * factor, 0.3, 2);
  state.view.x = mx - ((mx - state.view.x) * k) / old;
  state.view.y = my - ((my - state.view.y) * k) / old;
  state.view.k = k;
  applyView();
}

/* --------------------------------------------------------------- select */
function selectNode(id) {
  state.selected = id;
  if (state.selectedEdge) { state.selectedEdge = null; }
  $$(".node").forEach((el) => el.classList.toggle("selected", el.dataset.id === id));
  renderWires();
}
function selectEdge(id) {
  state.selectedEdge = id;
  state.selected = null;
  $$(".node").forEach((el) => el.classList.remove("selected"));
  renderWires();
}

/* ---------------------------------------------------------------- graph */
function demoGraph(kind = "photo-video") {
  state.nodes = [];
  state.edges = [];
  if (kind === "photo-video") {
    const prompt = createNode("prompt", 20, 150);
    prompt.text = "Cinematic still: a lone cosmonaut on a neon-lit street at night, rain, anamorphic flare, 35mm film, shallow depth of field";
    const image = createNode("image", 400, 60);
    const video = createNode("video", 780, 30);
    state.nodes.push(prompt, image, video);
    state.edges.push(
      { id: uid("e"), from: prompt.id, fromPort: "text", to: image.id, toPort: "text" },
      { id: uid("e"), from: prompt.id, fromPort: "text", to: video.id, toPort: "text" },
      { id: uid("e"), from: image.id, fromPort: "image", to: video.id, toPort: "first" },
    );
  } else if (kind === "voice" || kind === "voice-lipsync") {
    const prompt = createNode("prompt", 20, 120);
    prompt.text = "Спокойный тёплый голос: «Привет. Это озвучка на твоей собственной видеокарте — ты платишь только за секунды работы.»";
    const tts = createNode("tts", 400, 70);
    state.nodes.push(prompt, tts);
    state.edges.push(
      { id: uid("e"), from: prompt.id, fromPort: "text", to: tts.id, toPort: "text" },
    );
  } else {
    const prompt = createNode("prompt", 20, 120);
    prompt.text = "Replace the sky with a soft pink sunset, keep the subject and framing, add warm rim light, cinematic color grade";
    const image = createNode("image", 400, 90, "h3-image-edit-quick");
    state.nodes.push(prompt, image);
    state.edges.push(
      { id: uid("e"), from: prompt.id, fromPort: "text", to: image.id, toPort: "text" },
    );
  }
  state.view = { x: 0, y: 0, k: 1 };
  renderAll();
  setTimeout(() => fitView(true), 60);
  saveGraphDebounced();
}

function addNode(type, modelId) {
  const canvas = $("#canvas");
  const rect = canvas.getBoundingClientRect();
  const x = (rect.width / 2 - state.view.x) / state.view.k - 175 + (state.nodes.length % 3) * 26;
  const y = (rect.height / 2 - state.view.y) / state.view.k - 150 + (state.nodes.length % 3) * 20;
  const node = createNode(type, x, y, modelId);
  state.nodes.push(node);
  renderAll();
  updateEmpty();
  selectNode(node.id);
  saveGraphDebounced();
  return node;
}

function addNodeForModel(model) {
  const type = { image: "image", image_edit: "image", video: "video", tts: "tts", lipsync: "lipsync" }[model.kind];
  if (!type) return;
  const node = addNode(type, model.id);
  node.params = newParams(model);
  node.gpu = model.gpu || gpuOptions(model)[0] || null;
  replaceNode(node);
  saveGraphDebounced();
}

function deleteNode(id) {
  state.nodes = state.nodes.filter((n) => n.id !== id);
  state.edges = state.edges.filter((e) => e.from !== id && e.to !== id);
  if (state.selected === id) state.selected = null;
  renderAll();
  saveGraphDebounced();
}

function removeEdge(id) {
  state.edges = state.edges.filter((e) => e.id !== id);
  if (state.selectedEdge === id) state.selectedEdge = null;
  renderAll();
  saveGraphDebounced();
}

function topoOrder() {
  const nodes = [...state.nodes];
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const edge of state.edges) indeg.set(edge.to, (indeg.get(edge.to) || 0) + 1);
  const queue = nodes.filter((n) => (indeg.get(n.id) || 0) === 0);
  const order = [];
  while (queue.length) {
    const node = queue.shift();
    order.push(node);
    for (const edge of state.edges.filter((e) => e.from === node.id)) {
      indeg.set(edge.to, indeg.get(edge.to) - 1);
      if (indeg.get(edge.to) === 0) {
        const target = nodes.find((n) => n.id === edge.to);
        if (target) queue.push(target);
      }
    }
  }
  return order.length === nodes.length ? order : nodes;
}

/* ---------------------------------------------------------------- run */
function buildPayload(node) {
  const model = modelOf(node);
  if (!model) throw new Error("Не выбрана модель");
  const params = { ...node.params };
  const text = incomingText(node);
  if (text != null && text !== "") {
    if (model.task === "tts") params.tts_text = text;
    else params.prompt = text;
  }
  const inputs = {};
  if (node.type === "image" && model.kind === "image_edit") {
    const max = model.inputs?.images?.max || 6;
    inputs.images = [...(node.inputs.images || []), ...assetInputs(node, "refs", "image")].slice(0, max).map((a) => ({ rel: a.rel }));
  }
  if (node.type === "video" && model.mode === "r2v") {
    inputs.ref_images = (node.inputs.ref_images || []).slice(0, 9).map((a) => ({ rel: a.rel }));
    inputs.ref_videos = (node.inputs.ref_videos || []).slice(0, 3).map((a) => ({ rel: a.rel }));
    inputs.ref_audios = (node.inputs.ref_audios || []).slice(0, 3).map((a) => ({ rel: a.rel }));
    if (!inputs.ref_images.length && !inputs.ref_videos.length && !inputs.ref_audios.length) {
      throw new Error("Добавь хотя бы один референс: фото, видео или аудио");
    }
  } else if (node.type === "video") {
    const first = [...(node.inputs.first_frame || []), ...assetInputs(node, "first", "image")].slice(0, 1);
    const last = [...(node.inputs.last_frame || []), ...assetInputs(node, "last", "image")].slice(0, 1);
    if (first.length) inputs.first_frame = first.map((a) => ({ rel: a.rel }));
    if (last.length) inputs.last_frame = last.map((a) => ({ rel: a.rel }));
  }
  if (node.type === "tts") {
    const ref = [...(node.inputs.audio || []), ...assetInputs(node, "audio", "audio")].slice(0, 1);
    if (ref.length) inputs.audio = ref.map((a) => ({ rel: a.rel }));
    if ((node.params.tts_mode === "clone" || model.task === "chatterbox") && !ref.length) throw new Error("Для клона добавь голос-референс");
  }
  if (node.type === "lipsync") {
    const video = [...(node.inputs.video || []), ...assetInputs(node, "video", "video")].slice(0, 1);
    const audio = [...(node.inputs.audio || []), ...assetInputs(node, "audio", "audio")].slice(0, 1);
    if (!video.length) throw new Error("Добавь видео для липсинка");
    if (!audio.length) throw new Error("Добавь речь для липсинка");
    inputs.video = video.map((a) => ({ rel: a.rel }));
    inputs.audio = audio.map((a) => ({ rel: a.rel }));
  }
  return { model_id: model.id, gpu: nodeGpu(node, model), params, inputs, meta: { node: node.id } };
}

async function execute(node) {
  if (!isTaskNode(node)) return true;
  const model = modelOf(node);
  if (!model) return false;
  let payload;
  try { payload = buildPayload(node); } catch (error) { toast(error.message, "error"); return false; }
  const hasPrompt = model.params.some((p) => p.key === "prompt");
  if (hasPrompt && !String(payload.params.prompt || "").trim()) { toast("Пустой промпт — впиши текст или подключи ноду «Промпт»", "error"); return false; }
  if (model.task === "tts" && !String(payload.params.tts_text || "").trim()) { toast("Пустой текст для озвучки", "error"); return false; }

  node.status = "queued";
  node.stage = "Поднимаю GPU";
  node.progress = 0;
  node.startedAt = null;
  node.error = "";
  node.result = null;
  replaceNode(node);
  try {
    const job = await API.post("/api/jobs", payload);
    node.stage = job.stage || "Поднимаю GPU";
    node.jobId = job.id;
    state.activeJobs.add(job.id);
    updateBusyUI();
    saveGraphDebounced();
    const final = await pollJob(job.id, node);
    state.activeJobs.delete(job.id);
    updateBusyUI();
    if (final.status === "done") {
      node.result = final.outputs || [];
      node.status = "done";
      node.progress = 1;
      node.stage = "Готово";
      node.cost = final.cost_usd || 0;
      node.seconds = final.gpu_seconds || 0;
      node.error = "";
      replaceNode(node);
      refreshDependents(node.id);
      updateStats();
      updateResults();
      toast(`${model.title}: готово · ${fmtTime(node.seconds)} · ${fmtCost(node.cost)}`, "success");
      return true;
    }
    if (final.status === "canceled") {
      node.status = "canceled";
      node.stage = "Отменено";
      replaceNode(node);
      return false;
    }
    node.status = "error";
    node.stage = "Ошибка";
    node.error = final.error || "Генерация не удалась";
    replaceNode(node);
    toast(node.error, "error", 6000);
    return false;
  } catch (error) {
    node.status = "error";
    node.error = error.message || "Ошибка";
    replaceNode(node);
    if (error.status === 401) { requireKey(); }
    else toast(error.message || "Ошибка запуска", "error", 6000);
    return false;
  }
}

async function pollJob(jobId, node) {
  let misses = 0;
  while (true) {
    if (state.stopRequested) {
      try { await API.post(`/api/jobs/${jobId}/cancel`, {}); } catch (_) { /* ignore */ }
    }
    try {
      const job = await API.get(`/api/jobs/${jobId}`);
      misses = 0;
      if (job.status === "running" && !node.startedAt) node.startedAt = Date.now();
      node.status = job.status === "queued" ? "queued" : job.status === "running" ? "running" : job.status;
      node.progress = job.progress || 0;
      node.stage = job.stage || "";
      node.error = job.error || "";
      updateLive(node);
      if (["done", "error", "canceled"].includes(job.status)) return job;
    } catch (error) {
      misses += 1;
      if (error.status === 401) throw error;
      if (misses > 5) throw new Error(`Не удаётся получить статус задачи: ${error.message}`);
    }
    await sleep(900);
  }
}

function updateLive(node) {
  const el = nodeElOf(node.id);
  if (!el) return;
  const running = node.status === "running" || node.status === "queued";
  el.classList.toggle("is-running", running);
  el.classList.toggle("is-queued", node.status === "queued");
  el.classList.toggle("is-done", node.status === "done");
  el.classList.toggle("is-error", node.status === "error");
  const dot = $(".status-dot", el);
  if (dot) dot.className = `status-dot ${running ? "running" : node.status === "done" ? "done" : node.status === "error" ? "error" : ""}`;
  const pct = Math.round((node.progress || 0) * 100);
  let text = node.status === "error" ? (node.error || "Ошибка") : node.status === "queued" ? "Поднимаю GPU…" : node.status === "running" ? (node.stage || "Генерирую…") : node.status === "done" ? `Готово${node.seconds ? ` · ${fmtTime(node.seconds)}` : ""}` : "Готов к запуску";
  if (node.status === "running" && pct > 3 && node.startedAt) {
    const elapsed = (Date.now() - node.startedAt) / 1000;
    const total = elapsed / Math.max(0.04, node.progress);
    const left = Math.max(0, total - elapsed);
    text = `${node.stage || "Генерирую"} · ${pct}%${left > 1 ? ` · ~${fmtTime(left)}` : ""}`;
  }
  const status = $(".node-status", el);
  if (status) {
    status.classList.toggle("error", node.status === "error");
    status.textContent = text;
  }
  const progress = $(".progress-line i", el);
  if (progress) progress.style.width = `${pct}%`;
  const run = $("[data-run]", el);
  if (run) {
    run.disabled = running;
    run.innerHTML = running ? `${ICONS.play}${pct}%` : `${ICONS.play}Запуск`;
  }
  const preview = $("[data-preview]", el);
  if (preview) {
    let overlay = $(".preview-running", preview);
    if (running) {
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.className = "preview-running";
        preview.appendChild(overlay);
      }
      overlay.innerHTML = `<b class="pct">${pct}%</b><span>${esc(node.stage || "Генерирую…")}</span>`;
    } else if (overlay) overlay.remove();
  }
  const cost = $(".cost-tag", el);
  if (cost && node.cost) cost.textContent = fmtCost(node.cost);
}

async function ensureUpstream(node, seen = new Set()) {
  if (seen.has(node.id)) return true;
  seen.add(node.id);
  for (const edge of state.edges.filter((e) => e.to === node.id)) {
    const source = sourceNode(edge);
    if (!source || source.type === "prompt" || source.type === "preview") continue;
    if (source.result && source.status === "done") continue;
    const ok = await ensureUpstream(source, seen);
    if (!ok) return false;
    const done = await execute(source);
    if (!done) return false;
  }
  return true;
}

async function runOne(nodeId) {
  if (state.busy) { toast("Уже идёт запуск — дождись или нажми «Стоп»"); return; }
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  if (node.type === "prompt") { toast("Это текстовая нода — запусти соседнюю"); return; }
  if (node.type === "preview") { refreshPreviewNode(node); return; }
  state.busy = true;
  state.stopRequested = false;
  updateBusyUI();
  try {
    const ok = await ensureUpstream(node);
    if (ok) await execute(node);
  } finally {
    state.busy = false;
    state.stopRequested = false;
    updateBusyUI();
    setTimeout(() => fitView(true), 150);
  }
}

async function runAll() {
  if (state.busy) { toast("Уже идёт запуск"); return; }
  const tasks = topoOrder().filter(isTaskNode);
  if (!tasks.length) { toast("Добавь хотя бы одну генерирующую ноду"); return; }
  state.busy = true;
  state.stopRequested = false;
  updateBusyUI();
  const done = new Set();
  const running = new Map();
  let pending = [...tasks];
  try {
    while (pending.length || running.size) {
      let launched = false;
      for (const node of [...pending]) {
        if (running.size >= 3) break;
        const deps = state.edges
          .filter((edge) => edge.to === node.id)
          .map(sourceNode)
          .filter((source) => source && tasks.includes(source));
        if (!deps.every((dep) => done.has(dep.id))) continue;
        pending = pending.filter((item) => item !== node);
        const promise = execute(node).then((ok) => {
          if (ok) done.add(node.id);
          running.delete(node.id);
        });
        running.set(node.id, promise);
        launched = true;
      }
      if (running.size) await Promise.race([...running.values()]);
      else if (!launched) break;
    }
  } finally {
    state.busy = false;
    state.stopRequested = false;
    updateBusyUI();
    updateResults();
    setTimeout(() => fitView(true), 150);
  }
}

function stopAll() {
  state.stopRequested = true;
  for (const jobId of state.activeJobs) API.post(`/api/jobs/${jobId}/cancel`, {}).catch(() => {});
  toast("Останавливаю…");
}

function updateBusyUI() {
  const stop = $("#btn-stop");
  const run = $("#btn-run");
  stop.classList.toggle("hidden", !state.busy);
  run.disabled = state.busy;
  const label = run.querySelector("span") || run;
  if (!run.dataset.idle) run.dataset.idle = run.innerHTML;
  if (state.busy) run.innerHTML = `<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> ${state.activeJobs.size || 0} / 3 параллельно`;
  else run.innerHTML = run.dataset.idle;
}

/* --------------------------------------------------------------- uploads */
function fileKind(file) {
  const type = String(file.type || "").toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  const ext = String(file.name || "").split(".").pop().toLowerCase();
  if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) return "image";
  if (["mp4", "mov", "webm", "mkv"].includes(ext)) return "video";
  if (["wav", "mp3", "m4a", "ogg", "flac"].includes(ext)) return "audio";
  return "file";
}

function slotCapacity(node, def) {
  const list = node.inputs[def.slot] || [];
  return Math.max(0, (def.max || 1) - list.length);
}

function switchNodeModel(node, modelId, toastText) {
  const model = state.models.find((item) => item.id === modelId);
  if (!model) return false;
  node.modelId = model.id;
  node.gpu = model.gpu || gpuOptions(model)[0] || null;
  node.params = { ...newParams(model), ...pickExisting(node.params, model) };
  node.result = null;
  node.status = "idle";
  renderAll();
  if (toastText) toast(toastText, "success");
  saveGraphDebounced();
  return true;
}

function openAttachPicker(node) {
  if (!picker) {
    picker = document.createElement("input");
    picker.type = "file";
    picker.style.display = "none";
    document.body.appendChild(picker);
  }
  picker.value = "";
  picker.multiple = true;
  picker.accept = "image/*,video/*,audio/*";
  picker.onchange = () => {
    const files = Array.from(picker.files || []);
    if (files.length) handleFilesOnNode(node, files, null);
  };
  picker.click();
}

async function handleFilesOnNode(node, files, preferredSlot) {
  if (!isTaskNode(node)) return;
  const model = modelOf(node);
  if (!model) return;
  for (const file of files.slice(0, 12)) {
    const kind = fileKind(file);
    if (kind === "file") { toast(`${file.name}: не понял тип файла`, "error"); continue; }
    if (node.type === "tts" && kind === "audio" && model.task === "tts" && node.params.tts_mode !== "clone") {
      node.params.tts_mode = "clone";
      renderAll();
    }
    if (node.type === "image" && kind === "image" && model.kind !== "image_edit") {
      switchNodeModel(node, "h3-image-edit-quick", "Включил H3 Image Edit для референсов");
    }
    if (node.type === "video" && kind === "video" && model.mode !== "r2v") {
      switchNodeModel(node, "h3-video-ref-quick", "Включил H3 References для видео-референсов");
    }
    const currentModel = modelOf(node);
    const defs = slotDefs(node, currentModel).filter((def) => slotCapacity(node, def) > 0);
    let def = preferredSlot ? defs.find((item) => item.slot === preferredSlot) : null;
    if (!def) def = defs.find((item) => item.kind === kind);
    if (!def) {
      const hint = kind === "audio" && node.type === "video"
        ? "Аудио-референс принимает H3 References: выбери эту модель в ноде"
        : `Нода «${TYPES[node.type].title}» не принимает ${kind === "video" ? "видео" : kind === "audio" ? "аудио" : "фото"} в этом режиме`;
      toast(hint, "error", 6000);
      continue;
    }
    await uploadToSlot(node, def.slot, file);
  }
}

let picker = null;
function openFilePicker(node, slot, accept) {
  if (!picker) {
    picker = document.createElement("input");
    picker.type = "file";
    picker.style.display = "none";
    document.body.appendChild(picker);
  }
  picker.value = "";
  picker.multiple = true;
  picker.accept = accept === "audio" ? "audio/*" : accept === "video" ? "video/*" : "image/*";
  picker.onchange = () => {
    const files = Array.from(picker.files || []);
    if (files.length) handleFilesOnNode(node, files, slot);
  };
  picker.click();
}

async function uploadToSlot(node, slot, file) {
  const spec = modelOf(node)?.inputs?.[slot];
  const max = spec?.max || (slot === "images" ? 6 : 1);
  const current = node.inputs[slot] || [];
  if (current.length >= max) { toast("Уже достаточно файлов для этого входа"); return; }
  toast(`Загружаю ${file.name}…`);
  try {
    const asset = await API.upload(file);
    node.inputs[slot] = [...current, asset].slice(0, max);
    replaceNode(node);
    saveGraphDebounced();
  } catch (error) {
    toast(error.message, "error");
  }
}

/* --------------------------------------------------------------- preview */
function refreshDependents(sourceId) {
  for (const node of state.nodes) {
    if (node.type !== "preview") continue;
    if (state.edges.some((edge) => edge.from === sourceId && edge.to === node.id)) replaceNode(node);
  }
}

function refreshPreviewNode(node) {
  const edge = edgesInto(node.id, "any")[0];
  const source = edge ? sourceNode(edge) : null;
  const result = source?.result?.[0];
  if (!result) { toast("Подключи ноду с результатом"); return; }
  openLightbox(result);
}

/* ------------------------------------------------------------- lightbox */
function openLightbox(asset) {
  const body = $("#lightbox-body");
  const foot = $("#lightbox-foot");
  if (!asset) return;
  if (asset.kind === "image") body.innerHTML = `<img ${API.mediaAttrs(asset, 'alt=""')}/>`;
  else if (asset.kind === "video") body.innerHTML = `<video ${API.mediaAttrs(asset, 'controls autoplay playsinline')}></video>`;
  else body.innerHTML = `<audio ${API.mediaAttrs(asset, 'controls autoplay')}></audio>`;
  foot.innerHTML = `<span><b>${esc(asset.name || "result")}</b></span>${asset.width ? `<span>${asset.width}×${asset.height}</span>` : ""}${asset.duration ? `<span>${asset.duration.toFixed(1)} с</span>` : ""}<span>${fmtBytes(asset.bytes)}</span><a ${API.downloadAttrs(asset)}>скачать</a>`;
  hydrateMedia($("#lightbox"));
  $("#lightbox").classList.remove("hidden");
}
function closeLightbox() {
  $("#lightbox").classList.add("hidden");
  $("#lightbox-body").innerHTML = "";
}

/* --------------------------------------------------------------- chrome */
function updateChrome() {
  $("#mode-chip").classList.toggle("live", state.mode === "modal");
  $("#mode-chip").querySelector("span").textContent = state.mode === "modal" ? "modal · live" : "mock backend";
  $("#rail-mode").textContent = state.mode === "modal" ? "modal · GPU on demand" : "mock backend";
  $("#gpu-chip").textContent = state.mode === "modal" ? "own GPU · scale-to-zero" : "local mock · no GPU";
  $("#key-chip").classList.toggle("hidden", !(state.authRequired && !state.settings.key));
  $("#spend-value").textContent = fmtCost(state.stats.spent_usd || 0);
  $("#model-count").textContent = state.models.length;
  updateBusyUI();
}

function updateEmpty() {
  $("#empty").classList.toggle("hidden", state.nodes.length > 0);
}

function renderRailModels() {
  $("#model-count").textContent = state.models.length;
  const host = $("#rail-models");
  host.innerHTML = state.models.length ? "" : `<div class="empty-list">Каталог не загружен.<br/>Проверь ключ в настройках.</div>`;
}

async function updateResults() {
  try {
    const data = await API.get("/api/jobs?limit=14");
    state.jobs = data.jobs || [];
    renderResults();
  } catch (error) {
    const host = $("#results-list");
    if (host) host.innerHTML = `<div class="results-empty">${esc(error.status === 401 ? "Введи ключ доступа в настройках" : error.message)}</div>`;
  }
}

function renderResults() {
  const host = $("#results-list");
  if (!host) return;
  const done = (state.jobs || []).filter((job) => job.status === "done" && (job.outputs || []).length);
  $("#results-count").textContent = String(done.length);
  if (!done.length) {
    host.innerHTML = `<div class="results-empty">${ICONS.imageIcon}<div>Здесь появятся готовые фото, видео и озвучка.<br/>Запусти любую ноду.</div></div>`;
    return;
  }
  host.innerHTML = done.map((job) => {
    const output = job.outputs[0];
    let media = `<span>${ICONS.imageIcon}</span>`;
    let play = "";
    if (output.kind === "image") media = `<img ${API.mediaAttrs(output, 'loading="lazy" alt=""')}/>`;
    else if (output.kind === "video") {
      media = `<video ${API.mediaAttrs(output, 'muted preload="metadata" playsinline')}></video>`;
      play = `<span class="play">${ICONS.play}</span>`;
    } else if (output.kind === "audio") media = ICONS.audio;
    return `<div class="result-card" data-job-id="${esc(job.id)}">
      <div class="result-thumb">${media}${play}</div>
      <a class="result-dl" ${API.downloadAttrs(output, 'data-no-open title="Скачать"')}>${ICONS.download}</a>
      <div class="result-meta"><b>${esc(job.model_title)}</b><small>${job.cost_usd ? fmtCost(job.cost_usd) : ""}${job.gpu_seconds ? ` · ${fmtTime(job.gpu_seconds)}` : ""}</small></div>
    </div>`;
  }).join("");
  hydrateMedia(host);
  $$(".result-card", host).forEach((card) => card.addEventListener("click", (event) => {
    if (event.target.closest("[data-no-open]")) return;
    const job = done.find((j) => j.id === card.dataset.jobId);
    if (job?.outputs?.[0]) openLightbox(job.outputs[0]);
  }));
}

async function updateStats() {
  try {
    const stats = await API.get("/api/stats");
    state.stats = stats;
    updateChrome();
  } catch (_) { /* ignore */ }
}

/* --------------------------------------------------------------- drawer */
function openDrawer(kind) {
  const drawer = $("#drawer");
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  if (kind === "settings") renderSettings();
  else renderHistory();
}
function closeDrawer() {
  const drawer = $("#drawer");
  drawer.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
}

function modelCapabilities(model) {
  const caps = [];
  if (model.mode === "t2i") caps.push("Текст → фото", "до 16 МП", "6 или 30 шагов");
  if (model.mode === "edit") caps.push("1–6 референсов", "композиция по промпту", "до 16 МП");
  if (model.mode === "t2v/i2v/flf2v") caps.push("Текст → видео", "Первый кадр", "Последний кадр", "5–10 секунд", "звук внутри видео");
  if (model.mode === "r2v") caps.push("до 9 фото-референсов", "до 3 видео-референсов", "до 3 аудио", "2K · до 15 с", "нативный звук");
  if (model.kind === "tts" && model.task === "chatterbox") caps.push("клон по 3–10 с", "23 языка, включая русский", "MIT", "эмоциональность 0–1");
  else if (model.kind === "tts") caps.push("9 готовых голосов", "клон по 3–10 с", "голос по описанию", "RU / EN + 9 языков");
  if (model.kind === "lipsync") caps.push("видео + готовая речь", "меняется только рот", "до 50 шагов");
  return caps;
}

function openCatalog() {
  const drawer = $("#drawer");
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  $("#drawer-kicker").textContent = "Каталог";
  $("#drawer-title").textContent = "Модели и цены";
  const groups = [
    ["Генерация фото", ["image", "image_edit"]],
    ["Видео", ["video"]],
    ["Речь и липсинк", ["tts", "lipsync"]],
  ];
  const body = $("#drawer-body");
  body.innerHTML = `<div class="note-card" style="margin-bottom:10px">У каждой ноды своя карта: выбери GPU прямо в ноде. Цена — оценка за одну генерацию, холодный старт оплачивается отдельно.</div>` +
    groups.map(([title, kinds]) => {
      const models = state.models.filter((model) => kinds.includes(model.kind));
      if (!models.length) return "";
      return `<div class="catalog-group-title">${esc(title)}</div>` + models.map((model) => {
        const gpus = (model.gpu_options || []).map((key) => state.gpus[key]).filter(Boolean);
        const minGpu = gpus[0];
        const maxGpu = gpus[gpus.length - 1];
        return `<div class="catalog-card">
          <div class="catalog-head"><b>${esc(model.title)}</b><span class="badge ${esc(model.badge || "")}">${esc(model.badge || "")}</span></div>
          <p>${esc(model.description || "")}</p>
          <div class="catalog-gpus">${gpus.map((gpu) => `<span>${esc(String(gpu.label).replace("NVIDIA ", ""))} · $${gpu.usd_per_hour}/ч</span>`).join("")}</div>
          <div class="catalog-foot">
            <span>${minGpu ? `от ${fmtCost(minGpu.usd_per_sec * model.estimate_seconds)}` : ""}</span>
            <button class="btn ghost" data-add-model="${esc(model.id)}">Добавить ноду</button>
          </div>
        </div>`;
      }).join("");
    }).join("");
  $("#drawer-foot").innerHTML = `<div class="drawer-note">Все веса уже на Volume — первая генерация читает их с диска, а не качает заново.</div>`;
  $$("[data-add-model]", body).forEach((button) => button.addEventListener("click", () => {
    const model = state.models.find((m) => m.id === button.dataset.addModel);
    if (model) { closeDrawer(); addNodeForModel(model); }
  }));
}

function openModelInfo(model) {
  const drawer = $("#drawer");
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  $("#drawer-kicker").textContent = "Модель";
  $("#drawer-title").textContent = model.title;
  const gpus = (model.gpu_options || []).map((key) => state.gpus[key]).filter(Boolean);
  const params = (model.params || []).map((spec) => `<div class="info-row"><span>${esc(spec.label || spec.key)}</span><b>${esc(String(spec.default ?? "—"))}</b></div>`).join("");
  const caps = modelCapabilities(model).map((cap) => `<span class="cap">${esc(cap)}</span>`).join("");
  $("#drawer-body").innerHTML = `
    <div class="settings-block">
      <div class="note-card"><b>${esc(model.description || "")}</b><div style="margin-top:6px">${esc(model.license || "")}${model.license_note ? ` · ${esc(model.license_note)}` : ""}</div></div>
      <div class="caps">${caps}</div>
      <div class="info-section-title">Сколько стоит на каждой карте</div>
      ${gpus.map((gpu) => `<div class="info-row"><span>${esc(String(gpu.label).replace("NVIDIA ", ""))}</span><b>${fmtCost(gpu.usd_per_sec * model.estimate_seconds)} · ~${fmtTime(model.estimate_seconds)}</b></div>`).join("")}
      <div class="info-section-title">Параметры</div>
      ${params}
      <div class="note-card">Оценка считается по времени из каталога. Реальная цена зависит от холодного старта и загрузки модели в VRAM.</div>
    </div>`;
  $("#drawer-foot").innerHTML = `<button class="btn primary" id="info-add" style="width:100%;justify-content:center">Добавить ноду с этой моделью</button>`;
  $("#info-add").addEventListener("click", () => { closeDrawer(); addNodeForModel(model); });
}

async function renderHistory() {
  $("#drawer-kicker").textContent = "История";
  $("#drawer-title").textContent = "Запуски";
  $("#drawer-foot").innerHTML = `<button class="btn ghost" id="history-refresh" style="width:100%;justify-content:center">Обновить</button>`;
  $("#history-refresh").addEventListener("click", renderHistory);
  const body = $("#drawer-body");
  body.innerHTML = `<div class="empty-list">Загружаю…</div>`;
  try {
    const data = await API.get("/api/jobs?limit=40");
    state.jobs = data.jobs || [];
  } catch (error) {
    body.innerHTML = `<div class="empty-list">${esc(error.message)}</div>`;
    return;
  }
  if (!state.jobs.length) {
    body.innerHTML = `<div class="empty-list">Пока пусто.<br/>Запусти любую ноду — здесь появится история с ценой и временем.</div>`;
    return;
  }
  body.innerHTML = state.jobs.map((job) => {
    const output = (job.outputs || [])[0];
    const thumb = output && output.kind === "image"
      ? `<img ${API.mediaAttrs(output, 'loading="lazy" alt=""')}/>`
      : output && output.kind === "video"
        ? `<video ${API.mediaAttrs(output, 'muted preload="metadata"')}></video>`
        : output ? ICONS.audio : ICONS.imageIcon;
    const statusClass = job.status === "error" ? "error" : job.status === "running" || job.status === "queued" ? "running" : "";
    const dlHtml = output
      ? `<a class="history-dl" ${API.downloadAttrs(output, 'title="Скачать файл" data-no-open')}>${ICONS.download}</a>`
      : "";
    return `<div class="history-item" data-job="${esc(job.id)}">
      <div class="history-thumb">${thumb}</div>
      ${dlHtml}
      <div class="history-info">
        <b>${esc(job.model_title)}</b>
        <small>${esc((job.params?.prompt || job.params?.tts_text || "").slice(0, 90))}</small>
        <div class="history-meta"><span class="history-status ${statusClass}"></span>${esc(job.status)}${job.cost_usd ? ` · ${fmtCost(job.cost_usd)}` : ""}${job.gpu_seconds ? ` · ${fmtTime(job.gpu_seconds)}` : ""}</div>
      </div>
    </div>`;
  }).join("");
  hydrateMedia(body);
  $$(".history-item", body).forEach((item) => item.addEventListener("click", (event) => {
    if (event.target.closest("[data-no-open]")) return;
    const job = state.jobs.find((j) => j.id === item.dataset.job);
    if (job?.outputs?.[0]) openLightbox(job.outputs[0]);
  }));
}

async function renderSettings() {
  const active = connectionController.getSettings();
  $("#drawer-kicker").textContent = "Настройки";
  $("#drawer-title").textContent = "Подключение";
  $("#drawer-body").innerHTML = `
    <div class="settings-block">
      <div class="field">
        <label>API URL</label>
        <input id="set-base" type="text" value="${esc(active.base || "")}" placeholder="оставь пустым — тот же сервер" />
        <span class="hint">Для локального UI можно указать https://…modal.run</span>
      </div>
      <div class="field">
        <label>Ключ доступа</label>
        <input id="set-key" type="password" value="" autocomplete="off" placeholder="STUDIO_KEY" />
        <span class="hint">Хранится только в памяти текущей вкладки (не записывается в localStorage и URL).</span>
      </div>
      <label class="field hidden" id="set-origin-confirm-wrap" style="display:flex;gap:8px;align-items:center">
        <input id="set-origin-confirm" type="checkbox" />
        <span class="hint">Подтверждаю отправку текущего ключа на новый адрес сервера</span>
      </label>
      ${state.hasLegacyStoredKey ? `<div class="note-card" id="legacy-key-card">
        <b>Устаревший ключ в браузере.</b> В localStorage найден ключ от прошлой версии.
        После повторного сохранения он будет удалён. Если ключ ранее попадал в URL или localStorage, рекомендуем перевыпустить <code>STUDIO_KEY</code>.
        <div style="margin-top:8px"><button class="btn ghost" type="button" id="set-clear-legacy">Удалить ключ из localStorage</button></div>
      </div>` : ""}
      <div class="settings-actions">
        <button class="btn primary" id="set-save">Сохранить</button>
        <button class="btn ghost" id="set-test">Проверить связь</button>
      </div>
      <div class="note-card">
        <b>Как это устроено.</b> Веса моделей лежат на Modal Volume <code>studio-data</code> (1 ТБ входит в Starter).
        GPU поднимается только на время генерации и гаснет через ${`90`} секунд простоя. Платишь за секунды карты,
        а не за хранение.
      </div>
      <div class="note-card" id="storage-card">Проверяю volume…</div>
      <div class="settings-actions">
        <button class="btn ghost" id="graph-export">Экспорт графа</button>
        <button class="btn ghost" id="graph-import">Импорт графа</button>
        <button class="btn danger" id="graph-reset">Сбросить</button>
      </div>
      <div class="note-card">
        <b>Модели.</b> H3 Image / H3 video quick и full, Qwen3 TTS, LatentSync 1.6.
        Каталог и цены — в <code>studio/models.json</code>.
      </div>
    </div>`;

  const baseInput = $("#set-base");
  const keyInput = $("#set-key");
  const originConfirmWrap = $("#set-origin-confirm-wrap");
  const originConfirm = $("#set-origin-confirm");
  if (keyInput) keyInput.value = active.key || "";

  function updateOriginWarning() {
    if (!originConfirmWrap || !baseInput || !keyInput) return;
    const currentActive = connectionController.getSettings();
    let changed = false;
    try {
      changed =
        Boolean(currentActive.key) &&
        keyInput.value.trim() === currentActive.key &&
        originOf(baseInput.value.trim(), window.location.origin) !== originOf(currentActive.base, window.location.origin);
    } catch (_) {
      changed = false;
    }
    originConfirmWrap.classList.toggle("hidden", !changed);
    if (!changed && originConfirm) originConfirm.checked = false;
  }
  baseInput?.addEventListener("input", updateOriginWarning);
  keyInput?.addEventListener("input", updateOriginWarning);
  updateOriginWarning();

  const clearLegacyBtn = $("#set-clear-legacy");
  if (clearLegacyBtn) {
    clearLegacyBtn.addEventListener("click", () => {
      clearLegacyStoredKey(localStorage);
      state.hasLegacyStoredKey = false;
      $("#legacy-key-card")?.remove();
      toast("Старый ключ удалён из localStorage. При необходимости перевыпустите STUDIO_KEY.", "success", 5000);
    });
  }

  $("#set-save").addEventListener("click", async () => {
    const draft = { base: baseInput.value.trim(), key: keyInput.value.trim() };
    const result = await connectionController.saveDraft(draft, {
      confirmKeyOnOriginChange: Boolean(originConfirm?.checked),
    });
    if (result.stale) return;
    if (!result.ok) {
      updateOriginWarning();
      toast(result.error?.message || "Не удалось сохранить подключение", "error", 5000);
      return;
    }
    toast("Настройки сохранены", "success");
    if (!state.nodes.length) demoGraph("photo-video");
    closeDrawer();
    updateResults();
    updateGenRecent();
    if (state.screen === "generators") renderGenerators();
  });

  $("#set-test").addEventListener("click", async () => {
    const draft = { base: baseInput.value.trim(), key: keyInput.value.trim() };
    const result = await connectionController.testDraft(draft, {
      confirmKeyOnOriginChange: Boolean(originConfirm?.checked),
    });
    if (result.stale) return;
    if (!result.ok) {
      updateOriginWarning();
      toast(`Нет связи: ${result.error?.message || "ошибка проверки"}`, "error", 5000);
      return;
    }
    toast(`Связь и каталог подтверждены · ${result.health?.mode || "ok"}`, "success");
  });

  $("#graph-export").addEventListener("click", exportGraph);
  $("#graph-import").addEventListener("click", importGraph);
  $("#graph-reset").addEventListener("click", () => {
    if (confirm("Сбросить граф?")) { localStorage.removeItem(LS_GRAPH); demoGraph("photo-video"); }
  });
  try {
    const storage = await API.get("/api/storage");
    const rows = storage.items.map((item) => `<div class="storage-row"><span>${esc(item.id)}</span><span class="${item.present ? "ok" : ""}">${item.present ? "на месте" : "нет"} · ${item.size_gb} ГБ</span></div>`).join("");
    $("#storage-card").innerHTML = `<b>Volume.</b> занято по манифесту ${storage.present_gb} ГБ из 1 ТБ.<div style="margin-top:6px">${rows}</div>`;
  } catch (error) {
    $("#storage-card").textContent = `Volume: ${redactSecrets(error.message, [API.key()])}`;
  }
}

function exportGraph() {
  const clean = sanitizeGraphPayload({ nodes: state.nodes, edges: state.edges, view: state.view });
  const data = JSON.stringify(clean, null, 2);
  const blob = new Blob([data], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "modal-studio-graph.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

function importGraph() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/json";
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.nodes)) throw new Error("Нет nodes");
      state.nodes = data.nodes;
      state.edges = data.edges || [];
      state.view = data.view || { x: 0, y: 0, k: 1 };
      renderAll();
      fitView(true);
      saveGraphDebounced();
      toast("Граф загружен", "success");
    } catch (error) { toast(`Не удалось: ${error.message}`, "error"); }
  };
  input.click();
}

/* --------------------------------------------------------------- persist */
let saveTimer = null;
function saveGraphDebounced() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveGraph, 350);
}
function saveGraph() {
  const payload = sanitizeGraphPayload({
    nodes: state.nodes.map((node) => ({
      id: node.id, type: node.type, x: node.x, y: node.y, modelId: node.modelId,
      params: node.params, text: node.text, inputs: node.inputs, status: node.status,
      result: node.result, cost: node.cost, seconds: node.seconds,
    })),
    edges: state.edges,
    view: state.view,
  });
  try { localStorage.setItem(LS_GRAPH, JSON.stringify(payload)); } catch (_) { /* quota */ }
}
function restoreGraph() {
  try {
    const raw = localStorage.getItem(LS_GRAPH);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!Array.isArray(data.nodes) || !data.nodes.length) return false;
    const valid = data.nodes.filter((node) => TYPES[node.type] && (!node.modelId || state.models.some((m) => m.id === node.modelId)));
    if (!valid.length) return false;
    state.nodes = valid.map((node) => ({
      ...node,
      gpu: node.gpu || (state.models.find((m) => m.id === node.modelId)?.gpu ?? null),
      status: ["running", "queued"].includes(node.status) ? "idle" : node.status || "idle",
      progress: 0, stage: "", error: "", jobId: null,
      inputs: { images: [], first_frame: [], last_frame: [], audio: [], video: [], ...(node.inputs || {}) },
    }));
    const ids = new Set(state.nodes.map((n) => n.id));
    state.edges = (data.edges || []).filter((edge) => ids.has(edge.from) && ids.has(edge.to));
    state.view = data.view || { x: 0, y: 0, k: 1 };
    return true;
  } catch (_) { return false; }
}


/* ------------------------------------------------------------ generators */
const GEN_CATS = {
  image: { title: "Фото", kicker: "Генератор изображений", subtitle: "Реалистичные портреты, постеры, референсы и редактирование", kinds: ["image", "image_edit"] },
  video: { title: "Видео", kicker: "Генератор видео", subtitle: "Текст, первый/последний кадр или мультиреференс — со звуком", kinds: ["video"] },
  lipsync: { title: "Липсинк", kicker: "Синхронизация губ", subtitle: "Готовое видео + новая речь: меняется только артикуляция", kinds: ["lipsync"] },
  tts: { title: "Озвучка", kicker: "Синтез речи", subtitle: "Готовые голоса, клон по референсу и 23 языка", kinds: ["tts"] },
};

function genEmptyInputs() { return { images: [], first_frame: [], last_frame: [], ref_images: [], ref_videos: [], ref_audios: [], audio: [], video: [] }; }

function genModels() {
  const cat = GEN_CATS[state.gen.category] || GEN_CATS.image;
  return state.models.filter((model) => cat.kinds.includes(model.kind));
}

function genDefaultModel() {
  const preferred = { image: "qwen-image-2.1", video: "h3-video-turbo", lipsync: "tbdub-teacher", tts: "chatterbox-mtl" }[state.gen.category];
  const list = genModels();
  return list.find((model) => model.id === preferred) || list[0] || null;
}

function genModel() { return state.models.find((model) => model.id === state.gen.modelId) || null; }

function genSelectModel(id) {
  const model = state.models.find((item) => item.id === id);
  if (!model) return;
  state.gen.modelId = model.id;
  state.gen.gpu = model.gpu || gpuOptions(model)[0] || null;
  state.gen.params = { ...newParams(model) };
  state.gen.inputs = genEmptyInputs();
  state.gen.output = null;
  state.gen.status = "idle";
  state.gen.error = "";
  renderGenerators();
  updateGenRecent();
}

function genPrice() {
  const model = genModel();
  if (!model) return 0;
  const gpu = state.gpus[state.gen.gpu] || state.gpus[model.gpu];
  return gpu ? gpu.usd_per_sec * model.estimate_seconds : model.price_usd;
}

function genSlots(model) {
  if (!model) return [];
  const slots = [];
  const inputs = model.inputs || {};
  if (inputs.images) slots.push({ slot: "images", kind: "image", label: "Референсы", max: inputs.images.max || 1, required: true });
  if (inputs.ref_images) slots.push({ slot: "ref_images", kind: "image", label: "Фото-референсы", max: inputs.ref_images.max || 9 });
  if (inputs.ref_videos) slots.push({ slot: "ref_videos", kind: "video", label: "Видео-референсы", max: inputs.ref_videos.max || 3 });
  if (inputs.ref_audios) slots.push({ slot: "ref_audios", kind: "audio", label: "Аудио-референсы", max: inputs.ref_audios.max || 3 });
  if (inputs.first_frame) slots.push({ slot: "first_frame", kind: "image", label: "Первый кадр", max: 1 });
  if (inputs.last_frame) slots.push({ slot: "last_frame", kind: "image", label: "Последний кадр", max: 1 });
  if (inputs.video) slots.push({ slot: "video", kind: "video", label: "Видео", max: 1, required: true });
  if (inputs.audio) {
    const audioVisible = model.kind === "lipsync" || model.task === "chatterbox" || state.gen.params.tts_mode === "clone";
    if (audioVisible) slots.push({ slot: "audio", kind: "audio", label: model.task === "chatterbox" || model.kind === "tts" ? "Голос 3–10 с" : "Речь", max: 1, required: model.task === "chatterbox" || model.kind === "lipsync" });
  }
  return slots;
}

function genField(spec) {
  const value = state.gen.params[spec.key];
  const label = esc(spec.label || spec.key);
  const help = spec.help ? `<span class="hint">${esc(spec.help)}</span>` : "";
  const full = ["textarea", "seed"].includes(spec.type) || spec.key === "prompt" || spec.key === "tts_text" ? " full" : "";
  if (spec.type === "textarea") {
    const rows = spec.key === "prompt" ? 4 : 3;
    return `<div class="field${full}">${spec.key === "prompt" || spec.key === "tts_text" ? "" : `<label>${label}</label>`}<textarea data-gparam="${esc(spec.key)}" rows="${rows}" placeholder="${esc(spec.placeholder || "")}">${esc(value ?? "")}</textarea>${help}</div>`;
  }
  if (spec.type === "enum") {
    const options = spec.options || [];
    const labels = spec.options_labels || options;
    if (options.length <= 4) {
      const buttons = options.map((option, index) => `<button type="button" data-genum="${esc(option)}" class="${String(value) === String(option) ? "active" : ""}">${esc(String(labels[index] ?? option).replace(" секунд", " с"))}</button>`).join("");
      return `<div class="field${full}"><label>${label}</label><div class="segmented" data-genum-group="${esc(spec.key)}">${buttons}</div>${help}</div>`;
    }
    return `<div class="field${full}"><label>${label}</label><select data-gparam="${esc(spec.key)}">${options.map((option, index) => `<option value="${esc(option)}" ${String(value) === String(option) ? "selected" : ""}>${esc(labels[index] ?? option)}</option>`).join("")}</select>${help}</div>`;
  }
  if (spec.type === "seed") {
    return `<div class="field full"><label>${label}</label><div class="seed-row"><input data-gparam="${esc(spec.key)}" type="number" value="${esc(value ?? -1)}" step="1"/><button type="button" class="dice" data-gdice title="Случайный seed">${ICONS.dice}</button></div>${help}</div>`;
  }
  if (spec.type === "bool") {
    return `<div class="field"><label>${label}</label><label class="toggle"><input type="checkbox" data-gparam="${esc(spec.key)}" ${value ? "checked" : ""}/><span class="track"></span><span>${value ? "вкл" : "выкл"}</span></label>${help}</div>`;
  }
  if (spec.type === "int" || spec.type === "float") {
    const step = spec.type === "float" ? spec.step || 0.1 : 1;
    return `<div class="field"><label>${label}</label><input data-gparam="${esc(spec.key)}" type="number" value="${esc(value ?? "")}" min="${spec.min ?? ""}" max="${spec.max ?? ""}" step="${step}"/>${help}</div>`;
  }
  return `<div class="field${full}"><label>${label}</label><input data-gparam="${esc(spec.key)}" type="text" value="${esc(value ?? "")}" placeholder="${esc(spec.placeholder || "")}"/>${help}</div>`;
}

function genUploadsHtml(slots) {
  if (!slots.length) return "";
  return slots.map((def) => {
    const assets = state.gen.inputs[def.slot] || [];
    const files = assets.map((asset, index) => {
      let media = "";
      if (def.kind === "image") media = `<img ${API.mediaAttrs(asset, 'alt=""')}/>`;
      else if (def.kind === "video") media = `<video ${API.mediaAttrs(asset, 'muted preload="metadata"')}></video>`;
      else media = `<div class="gaudio">${ICONS.audio}<span>${esc((asset.name || "").slice(0, 16))}</span></div>`;
      return `<div class="gen-file" title="${esc(asset.name || "")}">${media}<span class="gname">${esc(asset.name || "")}</span><button type="button" class="gremove" data-gremove="${esc(def.slot)}" data-index="${index}">×</button></div>`;
    }).join("");
    const accept = def.kind === "audio" ? "audio/*" : def.kind === "video" ? "video/*" : "image/*";
    const empty = assets.length < def.max
      ? `<label class="gen-drop" data-gslot="${esc(def.slot)}" data-gkind="${esc(def.kind)}" data-gmax="${def.max}">
          <input type="file" data-ginput="${esc(def.slot)}" accept="${accept}" multiple />
          <span class="gicon">${def.kind === "image" ? ICONS.imageIcon : def.kind === "video" ? ICONS.film : ICONS.audio}</span>
          <b>${esc(def.label)}${def.max > 1 ? ` · до ${def.max}` : ""}</b>
          <small>перетащи файл или нажми</small>
        </label>`
      : "";
    return `<div class="gen-upload-block" data-gupload="${esc(def.slot)}"><div class="gen-upload-grid">${files}${empty}</div></div>`;
  }).join("");
}

function renderGenForm() {
  const host = $("#gen-form");
  if (!host) return;
  const model = genModel();
  if (!model) {
    host.innerHTML = `<div class="gen-card"><div class="empty-list">Выбери модель выше или проверь ключ доступа.</div></div>`;
    return;
  }
  const params = (model.params || []).filter((spec) => specVisible(spec, state.gen.params));
  const basic = [];
  const advanced = [];
  for (const spec of params) {
    if (spec.key === "prompt" || spec.key === "tts_text") { basic.unshift(genField(spec)); continue; }
    (spec.advanced ? advanced : basic).push(genField(spec));
  }
  const slots = genSlots(model);
  const result = state.gen.output;
  const running = state.gen.status === "running" || state.gen.status === "queued";
  const pct = Math.round((state.gen.progress || 0) * 100);
  const modelOptions = genModels().map((item) => `<option value="${esc(item.id)}" ${item.id === model.id ? "selected" : ""}>${esc(item.title)}</option>`).join("");
  const gpuOptionsHtml = gpuOptions(model).map((key) => {
    const gpu = state.gpus[key];
    return `<option value="${esc(key)}" ${key === state.gen.gpu ? "selected" : ""}>${esc(String(gpu.label).replace("NVIDIA ", ""))} · $${gpu.usd_per_hour}/ч</option>`;
  }).join("");

  host.innerHTML = `
    <div class="gen-card">
      <div class="gen-model-line">
        <select id="gen-model-select">${modelOptions}</select>
        <div class="gen-gpu"><span>GPU</span><select id="gen-gpu-select">${gpuOptionsHtml}</select></div>
        <span class="gen-price">≈ ${fmtCost(genPrice())} · ~${fmtTime(model.estimate_seconds)}</span>
      </div>
      <div class="model-meta" style="margin-top:7px">${esc(model.description || "")}</div>
    </div>

    ${result ? `<div class="gen-result">${result.kind === "image" ? `<img ${API.mediaAttrs(result, 'alt=""')}/>` : result.kind === "video" ? `<video ${API.mediaAttrs(result, 'controls playsinline')}></video>` : `<audio ${API.mediaAttrs(result, 'controls')}></audio>`}
      <div class="gen-result-bar"><span>${result.width ? `${result.width}×${result.height}` : ""}${result.duration ? ` · ${result.duration.toFixed(1)} с` : ""} · ${fmtCost(state.gen.cost)}</span><button type="button" class="btn ghost" data-gopen>Открыть</button><a class="btn primary" ${API.downloadAttrs(result)}>Скачать</a></div>
    </div>` : ""}

    ${model.kind !== "lipsync" ? `<div class="gen-card">
      <div class="gen-card-title"><b>${model.kind === "tts" ? "Текст для озвучки" : "Промпт"}</b><span>EN / RU</span></div>
      <div class="gen-fields">${basic.join("")}</div>
    </div>` : (basic.length ? `<div class="gen-card">
      <div class="gen-card-title"><b>Настройки</b><span>необязательно</span></div>
      <div class="gen-fields">${basic.join("")}</div>
    </div>` : "")}

    ${slots.length ? `<div class="gen-card"><div class="gen-card-title"><b>Файлы</b><span>${slots.map((s) => `${esc(s.label)}${s.required ? " *" : ""}`).join(" · ")}</span></div><div class="gen-upload-grid">${genUploadsHtml(slots)}</div></div>` : ""}

    ${advanced.length ? `<details class="advanced gen-card"><summary>Дополнительно</summary><div class="gen-fields" style="margin-top:9px">${advanced.join("")}</div></details>` : ""}

    <div class="gen-submit">
      <button type="submit" class="btn primary" id="gen-run" ${running ? "disabled" : ""}>${running ? `<span class="spinner" style="width:15px;height:15px;border-width:2px"></span> ${pct}%` : "Сгенерировать"}</button>
      ${running ? `<button type="button" class="btn ghost stop" id="gen-cancel">Стоп</button>` : ""}
      <div class="gen-status ${state.gen.error ? "error" : ""}">
        <div class="gen-status-bar"><i style="width:${pct}%"></i></div>
        <div class="gen-status-text" id="gen-status-text">${esc(state.gen.error || state.gen.stage || (result ? "Готово" : "Готов к запуску"))}</div>
      </div>
    </div>`;

  const modelSelect = $("#gen-model-select", host);
  if (modelSelect) modelSelect.addEventListener("change", () => genSelectModel(modelSelect.value));
  const gpuSelect = $("#gen-gpu-select", host);
  if (gpuSelect) gpuSelect.addEventListener("change", () => { state.gen.gpu = gpuSelect.value; renderGenForm(); });

  $$("[data-gparam]", host).forEach((input) => {
    const key = input.dataset.gparam;
    const spec = (model.params || []).find((item) => item.key === key) || {};
    const handler = () => {
      if (input.type === "checkbox") state.gen.params[key] = input.checked;
      else if (spec.type === "int" || spec.type === "seed") state.gen.params[key] = parseInt(input.value || "0", 10);
      else if (spec.type === "float") state.gen.params[key] = parseFloat(input.value || "0");
      else state.gen.params[key] = input.value;
      if (key === "tts_mode") renderGenForm();
    };
    input.addEventListener("input", handler);
    input.addEventListener("change", handler);
  });

  $$("[data-genum-group]", host).forEach((group) => {
    group.addEventListener("click", (event) => {
      const button = event.target.closest("[data-genum]");
      if (!button) return;
      state.gen.params[group.dataset.genumGroup] = button.dataset.genum;
      renderGenForm();
    });
  });
  const dice = $("[data-gdice]", host);
  if (dice) dice.addEventListener("click", () => { state.gen.params.seed = Math.floor(Math.random() * 2 ** 31); renderGenForm(); });

  $$("[data-ginput]", host).forEach((input) => {
    input.addEventListener("change", () => {
      const slot = input.dataset.ginput;
      Array.from(input.files || []).forEach((file) => genUploadFile(slot, file));
      input.value = "";
    });
  });
  $$("[data-gslot]", host).forEach((zone) => {
    zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("dragover"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      zone.classList.remove("dragover");
      const files = Array.from(event.dataTransfer.files || []);
      files.forEach((file) => genUploadFile(zone.dataset.gslot, file));
    });
  });
  $$("[data-gremove]", host).forEach((button) => button.addEventListener("click", (event) => {
    event.stopPropagation();
    const slot = button.dataset.gremove;
    state.gen.inputs[slot] = (state.gen.inputs[slot] || []).filter((_, index) => index !== Number(button.dataset.index));
    renderGenForm();
  }));
  const open = $("[data-gopen]", host);
  if (open) open.addEventListener("click", () => state.gen.output && openLightbox(state.gen.output));
  const cancel = $("#gen-cancel", host);
  if (cancel) cancel.addEventListener("click", () => { if (state.gen.jobId) API.post(`/api/jobs/${state.gen.jobId}/cancel`, {}).catch(() => {}); });

  host.onsubmit = (event) => { event.preventDefault(); genGenerate(); };
  hydrateMedia(host);
}

function renderGenerators() {
  const view = $("#generator-view");
  if (!view || !state.models.length) return;
  const cat = GEN_CATS[state.gen.category] || GEN_CATS.image;
  $("#gen-title").textContent = cat.title;
  $("#gen-kicker").textContent = cat.kicker;
  $("#gen-subtitle").textContent = cat.subtitle;
  $$(".gen-cat").forEach((button) => button.classList.toggle("active", button.dataset.cat === state.gen.category));
  const list = genModels();
  if (!list.length) {
    $("#gen-models").innerHTML = `<div class="empty-list">В этом разделе пока нет моделей.</div>`;
    $("#gen-form").innerHTML = "";
    return;
  }
  if (!list.some((model) => model.id === state.gen.modelId)) {
    const model = genDefaultModel();
    state.gen.modelId = model.id;
    state.gen.gpu = model.gpu;
    state.gen.params = newParams(model);
    state.gen.inputs = genEmptyInputs();
  }
  $("#gen-models").innerHTML = list.map((model) => `<button type="button" class="gen-model ${model.id === state.gen.modelId ? "active" : ""}" data-gmodel="${esc(model.id)}"><b>${esc(model.title)}</b><small>${esc(model.description || "")}</small>${model.badge ? `<span class="badge ${esc(model.badge)}">${esc(model.badge)}</span>` : ""}</button>`).join("");
  $$("[data-gmodel]", $("#gen-models")).forEach((button) => button.addEventListener("click", () => genSelectModel(button.dataset.gmodel)));
  renderGenForm();
  updateGenRecent();
}

function genPickFile(slot, kind) {
  if (!picker) {
    picker = document.createElement("input");
    picker.type = "file";
    picker.style.display = "none";
    document.body.appendChild(picker);
  }
  picker.value = "";
  picker.multiple = true;
  picker.accept = kind === "audio" ? "audio/*" : kind === "video" ? "video/*" : "image/*";
  picker.onchange = () => Array.from(picker.files || []).forEach((file) => genUploadFile(slot, file));
  picker.click();
}

async function genUploadFile(slot, file) {
  const model = genModel();
  const spec = genSlots(model).find((item) => item.slot === slot);
  if (!spec) return;
  if ((state.gen.inputs[slot] || []).length >= spec.max) { toast(`${spec.label}: максимум ${spec.max}`, "error"); return; }
  toast(`Загружаю ${file.name}…`);
  try {
    const asset = await API.upload(file);
    state.gen.inputs[slot] = [...(state.gen.inputs[slot] || []), asset].slice(0, spec.max);
    renderGenForm();
  } catch (error) { toast(error.message, "error"); }
}

function genBuildPayload() {
  const model = genModel();
  if (!model) throw new Error("Не выбрана модель");
  const params = { ...state.gen.params };
  if (model.kind === "tts") {
    if (!String(params.tts_text || "").trim()) throw new Error("Впиши текст");
  } else if (model.kind !== "lipsync") {
    if (!String(params.prompt || "").trim()) throw new Error("Впиши промпт");
  }
  if (model.kind === "image_edit" && !(state.gen.inputs.images || []).length) throw new Error("Добавь хотя бы одно фото");
  if (model.kind === "lipsync" && (!(state.gen.inputs.video || []).length || !(state.gen.inputs.audio || []).length)) throw new Error("Для липсинка нужны видео и речь");
  if (model.task === "chatterbox" && !(state.gen.inputs.audio || []).length) throw new Error("Chatterbox клонирует голос — добавь референс 3–10 с");
  if (model.task === "qwen3-tts" && params.tts_mode === "clone" && !(state.gen.inputs.audio || []).length) throw new Error("Для клона добавь голос-референс");
  const inputs = {};
  for (const def of genSlots(model)) {
    const assets = state.gen.inputs[def.slot] || [];
    if (assets.length) inputs[def.slot] = assets.map((asset) => ({ rel: asset.rel }));
  }
  return { model_id: model.id, gpu: state.gen.gpu, params, inputs };
}

async function genGenerate() {
  if (state.gen.status === "running" || state.gen.status === "queued") return;
  let payload;
  try { payload = genBuildPayload(); } catch (error) { toast(error.message, "error"); return; }
  state.gen.status = "queued";
  state.gen.progress = 0.01;
  state.gen.stage = "Поднимаю GPU";
  state.gen.error = "";
  state.gen.output = null;
  renderGenForm();
  try {
    const job = await API.post("/api/jobs", payload);
    state.gen.jobId = job.id;
    state.gen.status = job.status;
    state.gen.stage = job.stage;
    renderGenForm();
    const final = await genPoll(job.id);
    state.gen.status = final.status;
    state.gen.progress = final.progress || 1;
    state.gen.stage = final.stage || "";
    state.gen.cost = final.cost_usd || 0;
    state.gen.seconds = final.gpu_seconds || 0;
    if (final.status === "done") {
      state.gen.output = (final.outputs || [])[0] || null;
      state.gen.error = "";
      toast(`${genModel()?.title || "Готово"} · ${fmtCost(state.gen.cost)}`, "success");
    } else if (final.status === "canceled") {
      state.gen.error = "Отменено";
    } else {
      state.gen.error = final.error || "Ошибка генерации";
    }
    renderGenForm();
    updateGenRecent();
    setTimeout(() => { if (state.gen.status === "done") { renderGenForm(); updateGenRecent(); } }, 1500);
    updateStats();
  } catch (error) {
    state.gen.status = "error";
    state.gen.error = error.message;
    if (error.status === 401) requireKey();
    else toast(error.message, "error", 6000);
    renderGenForm();
  }
}

async function genPoll(jobId) {
  while (true) {
    try {
      const job = await API.get(`/api/jobs/${jobId}`);
      state.gen.status = job.status;
      state.gen.progress = job.progress || 0;
      state.gen.stage = job.stage || "";
      updateGenStatus();
      if (["done", "error", "canceled"].includes(job.status)) return job;
    } catch (error) { if (error.status === 401) throw error; }
    await sleep(900);
  }
}

function updateGenStatus() {
  const pct = Math.round((state.gen.progress || 0) * 100);
  const bar = $("#gen-status-text")?.parentElement?.querySelector("i");
  if (bar) bar.style.width = `${pct}%`;
  const text = $("#gen-status-text");
  if (text) text.textContent = state.gen.error || `${state.gen.stage || "Генерирую"} · ${pct}%`;
  const button = $("#gen-run");
  if (button && (state.gen.status === "running" || state.gen.status === "queued")) button.innerHTML = `<span class="spinner" style="width:15px;height:15px;border-width:2px"></span> ${pct}%`;
}

async function updateGenRecent() {
  const host = $("#gen-recent");
  if (!host) return;
  try {
    const data = await API.get("/api/jobs?limit=8");
    const jobs = (data.jobs || []).filter((job) => job.status === "done" && (job.outputs || []).length);
    if (!jobs.length) { host.innerHTML = `<div class="results-empty">Здесь появятся готовые файлы.<br/>Запусти первый генератор.</div>`; return; }
    host.innerHTML = jobs.map((job) => {
      const output = job.outputs[0];
      const thumb = output.kind === "image" ? `<img ${API.mediaAttrs(output, 'loading="lazy" alt=""')}/>` : output.kind === "video" ? `<video ${API.mediaAttrs(output, 'muted preload="metadata"')}></video>` : ICONS.audio;
      return `<div class="gr-item" data-grjob="${esc(job.id)}"><div class="gr-thumb">${thumb}</div><div class="gr-meta"><b>${esc(job.model_title)}</b><small>${job.cost_usd ? fmtCost(job.cost_usd) : ""}${job.gpu_seconds ? ` · ${fmtTime(job.gpu_seconds)}` : ""}</small></div></div>`;
    }).join("");
    hydrateMedia(host);
    $$("[data-grjob]", host).forEach((item) => item.addEventListener("click", () => {
      const job = jobs.find((entry) => entry.id === item.dataset.grjob);
      if (job?.outputs?.[0]) openLightbox(job.outputs[0]);
    }));
  } catch (error) {
    host.innerHTML = `<div class="results-empty">${esc(error.status === 401 ? "Введи ключ доступа" : error.message)}</div>`;
  }
}

function setView(view) {
  state.screen = view === "nodes" ? "nodes" : "generators";
  localStorage.setItem("modalstudio.view", state.screen);
  $(".app").classList.toggle("view-generators", state.screen === "generators");
  $("#generator-view").classList.toggle("hidden", state.screen !== "generators");
  $("#tab-generators").classList.toggle("active", state.screen === "generators");
  $("#tab-nodes").classList.toggle("active", state.screen === "nodes");
  if (state.screen === "generators") renderGenerators();
  else setTimeout(() => fitView(true), 80);
}

/* --------------------------------------------------------------- events */
function bindStatic() {
  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");
  let dropHint = null;
  const showDropHint = (show) => {
    if (!dropHint) {
      dropHint = document.createElement("div");
      dropHint.className = "drop-hint";
      dropHint.innerHTML = `<b>Отпусти файл на ноду</b><span>Фото → в «Первый кадр» или референсы · видео/аудио → в H3 References · речь → в озвучку или липсинк</span>`;
      document.body.appendChild(dropHint);
    }
    dropHint.classList.toggle("visible", show);
  };
  window.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    showDropHint(true);
  });
  window.addEventListener("dragleave", (event) => {
    if (event.relatedTarget === null) showDropHint(false);
  });
  window.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    showDropHint(false);
    if (event.target.closest(".slot")) return;
    const nodeEl = event.target.closest(".node");
    if (!nodeEl) { toast("Брось файл на ноду: фото, видео, аудио или речь", "error", 5000); return; }
    const node = state.nodes.find((item) => item.id === nodeEl.dataset.id);
    if (node) handleFilesOnNode(node, Array.from(event.dataTransfer.files || []), null);
  });
  $("#canvas").addEventListener("pointerdown", startPan);
  $("#canvas").addEventListener("wheel", (event) => {
    event.preventDefault();
    zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
  }, { passive: false });

  $$("[data-add]").forEach((button) => button.addEventListener("click", () => addNode(button.dataset.add)));
  $$("[data-template]").forEach((button) => button.addEventListener("click", () => demoGraph(button.dataset.template)));

  $("#zoom-in").addEventListener("click", () => zoomAt(1.18));
  $("#zoom-out").addEventListener("click", () => zoomAt(0.85));
  $("#zoom-fit").addEventListener("click", () => fitView(true));
  $("#zoom-value").addEventListener("click", () => { state.view.k = 1; applyView(); });

  $("#btn-run").addEventListener("click", runAll);
  $("#btn-stop").addEventListener("click", stopAll);
  $("#tab-generators").addEventListener("click", () => setView("generators"));
  $("#tab-nodes").addEventListener("click", () => setView("nodes"));
  $("#gen-open-nodes").addEventListener("click", () => setView("nodes"));
  $("#gen-history").addEventListener("click", () => openDrawer("history"));
  $("#gen-refresh").addEventListener("click", () => { updateGenRecent(); });
  $$(".gen-cat").forEach((button) => button.addEventListener("click", () => {
    state.gen.category = button.dataset.cat;
    state.gen.modelId = null;
    state.gen.inputs = genEmptyInputs();
    state.gen.output = null;
    state.gen.status = "idle";
    state.gen.error = "";
    renderGenerators();
  }));
  $("#btn-history").addEventListener("click", () => openDrawer("history"));
  $("#catalog-btn").addEventListener("click", openCatalog);
  const resultsRefresh = $("#results-refresh");
  if (resultsRefresh) resultsRefresh.addEventListener("click", updateResults);
  const resultsAll = $("#results-all");
  if (resultsAll) resultsAll.addEventListener("click", () => openDrawer("history"));
  $("#btn-settings").addEventListener("click", () => openDrawer("settings"));
  $("#drawer-close").addEventListener("click", closeDrawer);
  $("#key-chip").addEventListener("click", () => openDrawer("settings"));
  $("#lightbox-close").addEventListener("click", closeLightbox);
  $("#lightbox").addEventListener("click", (event) => { if (event.target === $("#lightbox")) closeLightbox(); });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeLightbox();
      closeDrawer();
      if (state.wiring) { state.wiring = null; renderWires(); }
      if (state.selected || state.selectedEdge) { selectNode(null); selectEdge(null); }
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      const tag = document.activeElement?.tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      if (state.selectedEdge) { removeEdge(state.selectedEdge); event.preventDefault(); }
      else if (state.selected) { deleteNode(state.selected); event.preventDefault(); }
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); runAll(); }
  });

  window.addEventListener("resize", () => scheduleWires());
}

/* ------------------------------------------------------------------ init */
async function init() {
  const stored = readStoredSettings(localStorage);
  state.settings = { base: stored.base || "", key: stored.legacyKey || "" };
  state.hasLegacyStoredKey = stored.hasLegacyStoredKey;
  connectionController = createConnectionController({
    initialSettings: state.settings,
    storage: localStorage,
    onCommit({ settings, health, catalog }) {
      state.settings = { ...settings };
      state.hasLegacyStoredKey = false;
      if (health?.mode) state.mode = health.mode;
      if (catalog) applyCatalogData(catalog);
    },
  });

  bindStatic();
  try {
    const health = await API.get("/api/health");
    state.mode = health.mode || "mock";
  } catch (_) { /* server may still work for catalog */ }
  try {
    await loadCatalog();
  } catch (error) {
    if (error.status === 401) { state.authRequired = true; requireKey(); }
    else toast(`Каталог не загрузился: ${redactSecrets(error.message, [API.key()])}`, "error", 7000);
  }

  if (!restoreGraph()) {
    if (state.models.length) demoGraph("photo-video");
  } else {
    renderAll();
    setTimeout(() => applyView(), 30);
  }
  updateChrome();
  updateStats();
  updateResults();
  setView("generators");
  setInterval(updateStats, 20000);
  setInterval(updateResults, 15000);
  setInterval(() => { if (state.screen === "generators") updateGenRecent(); }, 15000);
  if (!state.models.length) {
    renderRailModels();
  }
}

function requireKey() {
  state.authRequired = true;
  updateChrome();
  toast("Нужен ключ доступа STUDIO_KEY", "error", 5000);
  openDrawer("settings");
}

window.__studio = {
  getState: () => ({ ...state, settings: { base: state.settings.base, keyConfigured: Boolean(state.settings.key) } }),
  demoGraph,
  runAll,
  addNode,
  fitView,
  selectNode,
};
init();
