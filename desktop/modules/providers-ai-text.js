// One brain (the owner, 21.11): the web server's text jobs (titles, captions, the Post sheet's texts, the words to speak,
// AI Composition's plan — apps/web/src/studio/server/brain.ts) are answered by the sidebar's selected agent. This
// only carries the messages between the server and that call; it holds no key and no model choice.
//   server → app  { type: "ai-text-request", id, task, prompt, json }   app → server  { type: "ai-text", id, ok, text | error }
//     (+ optional `images: [{ data: base64, mime }]`, up to 6 pictures the answer is about, and `model`: «haiku» default,
//      «sonnet», «opus»… — a word of the session's own model list; agent-host.js oneShot)
//   server → app  { type: "ai-status-request" }                         app → server  { type: "ai-status", connected }
// Hooked up by one line in main.js, after the server starts (each time it starts), by the chat worker:
// `selectedAgent()` captures the user's choice for each new task. `text(request, agent)` resolves to the answer;
// `status(agent)` resolves to { connected } (or a boolean). `language()` is the interface language when no job sets one.
const OFF = "Gaziyav AI isn't connected. Connect Claude or Codex in the right sidebar.";
const MISS = "Gaziyav AI didn't manage this — nothing was changed.";
const SIGN_IN = "Sign in to the AI account selected in the right sidebar.";
const OFFLINE = "The selected AI service couldn't be reached. Check your internet connection.";
const LIMIT = "The selected AI account has reached its usage limit.";

/**
 * Why a call failed, as one line (the web side has each in Russian): from the call's code when it gives one
 * (agent-host oneShot: not-installed, sign-in, offline, limit, not-ready…), else from its words.
 */
function why(code, text) {
	const c = String(code ?? "");
	const t = String(text ?? "");
	if (c === "not-installed" || /not installed|не установлен/i.test(t)) return OFF;
	if (c === "sign-in" || /sign.?in|log.?in|logged out|authenticat|unauthori[sz]ed|войдите|не вошли/i.test(t)) return SIGN_IN;
	if (c === "offline" || /ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|getaddrinfo|fetch failed|network|offline|socket hang up|нет (связи|сети|интернета)/i.test(t)) return OFFLINE;
	if (c === "limit" || /usage limit|rate.?limit|limit (reached|exceeded|hit)|quota|out of (usage|credits)|лимит/i.test(t)) return LIMIT;
	if ((c === "not-ready" || c === "billing") && t && t.length < 200) return t;
	return MISS;
}

let server = null;
let options = { text: null, status: null };
let statusRevision = 0;
const active = new Map();

const post = (m) => {
	try {
		server?.postMessage(m);
	} catch {}
};

async function connected(agent) {
	try {
		const s = await options.status?.(agent);
		return typeof s === "boolean" ? s : s?.connected === true || s?.ready === true;
	} catch {
		return false;
	}
}

/**
 * One call of the one-shot. It may answer a string, or (agent-host's oneShot) `{ ok, text, json?, error?, code? }`: the
 * text is taken from it — never the object itself (1.0.59: «[object Object]» reached the server as the answer). The
 * JSON is checked by the server (brain.ts), so the call is made as plain text; the feature's own system text goes as
 * the call's system prompt.
 */
const NAMES = { ru: "Russian", en: "English", av: "Avar", ce: "Chechen", dar: "Dargwa", kum: "Kumyk", lbe: "Lak", lez: "Lezgian", tg: "Tajik", hy: "Armenian" };

/** The language the user's words are written in: the feature's own (`lang`), else the interface's (`options.language`). */
function languageLine(m) {
	let code = typeof m.lang === "string" ? m.lang.trim() : "";
	if (code === "source") return "";
	if (!code) {
		try {
			code = String(options.language?.() ?? "");
		} catch {}
	}
	code = code.toLowerCase().split(/[-_]/)[0];
	const name = NAMES[code];
	return name ? `\n\nLanguage: every word meant for the user (titles, texts, descriptions, labels, hashtags) is in ${name}, whatever language the material or these instructions are in; names stay as they are.` : "";
}

function textRequest(m) {
	// the job's own id travels with the call: the app's ceiling of asks per job is counted by it
	return { task: String(m.task ?? "text").slice(0, 40), system: `${String(m.system ?? "")}${languageLine(m)}`.trim(), prompt: String(m.prompt ?? ""), json: false, ...(m.id ? { id: String(m.id) } : {}), ...(Array.isArray(m.images) && m.images.length ? { images: m.images } : {}), ...(typeof m.model === "string" && m.model ? { model: m.model } : {}) };
}

async function ask(request, agent) {
	const r = await options.text(request, agent);
	if (typeof r === "string") return { ok: true, text: r };
	if (r && typeof r === "object") {
		if (r.ok === false) return { ok: false, error: typeof r.error === "string" ? r.error : "", code: r.code };
		if (typeof r.text === "string") return { ok: true, text: r.text };
		if (r.json !== undefined) return { ok: true, text: JSON.stringify(r.json) };
	}
	return { ok: false, error: "", code: "failed" };
}

async function answer(m) {
	const id = String(m.id ?? "");
	if (!id || active.has(id)) return;
	const controller = new AbortController();
	const { signal } = controller;
	active.set(id, controller);
	const reply = (data) => {
		if (!signal.aborted) post({ type: "ai-text", id, ...data });
	};
	try {
		const agent = options.selectedAgent?.();
		const ready = typeof options.text === "function" && await connected(agent);
		if (signal.aborted) return;
		if (!ready) return reply({ ok: false, error: OFF });
		const request = { ...textRequest(m), signal };
		let result = await ask(request, agent);
		if (!signal.aborted && !result.ok && result.code === "failed") result = await ask(request, agent);
		if (result.ok) return reply({ ok: true, text: result.text });
		reply({ ok: false, error: why(result.code, result.error) });
	} catch (error) {
		reply({ ok: false, error: why(error?.code, error?.message) });
	} finally {
		if (active.get(id) === controller) active.delete(id);
	}
}

function cancelActive() {
	for (const controller of active.values()) controller.abort();
	active.clear();
}

/** The server was started (again): it is answered from now on. */
function attachServer(next, opts = {}) {
	cancelActive();
	options = { ...options, ...opts };
	server = next;
	next.on("message", (m) => {
		if (server !== next) return;
		if (m?.type === "ai-text-request") void answer(m);
		if (m?.type === "ai-text-cancel") active.get(m.id)?.abort();
		if (m?.type === "ai-status-request") statusChanged();
	});
	next.once("exit", () => {
		if (server !== next) return;
		cancelActive();
		server = null;
	});
	statusChanged();
}

/** A slow status check for a previous selection must not replace the current status. */
function statusChanged() {
	const revision = ++statusRevision;
	const agent = options.selectedAgent?.();
	void connected(agent).then((ready) => {
		if (revision === statusRevision) post({ type: "ai-status", connected: ready });
	});
}

module.exports = { attachServer, statusChanged };
