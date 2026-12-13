// One brain (the owner, 21.11): every text job of Gaziyav — the Post sheet's «Write with Gaziyav AI», titles and plates,
// caption rewriting and translation, the words to speak, AI Composition's plan — is answered by the agent the user
// connected for the chat (the chat's own hidden connection, no API key, no model name outside the chat's picker). The
// app's main process forwards each request (GaziyavShell/modules/providers-ai-text.js → the chat's one-shot call):
//   server → app  { type: "ai-text-request", id, task, prompt, json }
//   app → server  { type: "ai-text", id, ok, text?, error? }
//   server → app  { type: "ai-status-request" }   app → server  { type: "ai-status", connected }
// Not connected: one plain line saying how to connect (BRAIN_OFF), nothing else breaks.
import { CancelledError, StudioError } from "./errors";

type Port = { on: (e: string, f: (m: unknown) => void) => void; postMessage: (m: unknown) => void };
type Pending = { resolve: (text: string) => void; reject: (e: Error) => void };
type Holder = {
	__gaziyavBrain?: { listening: boolean; connected: boolean | null; pending: Map<string, Pending>; waiters: Array<(v: boolean) => void>; seq: number };
	__gaziyavBrainTest?: ((r: BrainRequest) => Promise<string>) | null;
};
const g = globalThis as Holder;

export const BRAIN_OFF = "Gaziyav AI isn't connected. Connect Claude or Codex in the right sidebar.";
export const BRAIN_IMAGES_INVALID = "One or more required images couldn't be read. Replace the file and try again.";

export interface BrainImage {
	data: string;
	mime: string;
}

export interface BrainRequest {
	/** What the text is for, in a word or two (titles, captions, post, script, plan, translate…). */
	task: string;
	/** The feature's own instructions (the system text the old model got), sent as the call's system prompt. */
	system?: string;
	prompt: string;
	json?: boolean;
	/** A word of the model to answer with («fable», «sonnet»; default the app's, haiku). */
	model?: string;
	/** Pictures to look at (base64, the data: prefix allowed), up to 6. */
	images?: BrainImage[];
	/** Declares that this feature requires visual evidence and must not silently strip images. */
	requireImages?: boolean;
	/** Expected number of valid decodable images for mandatory visual tasks. */
	expectedImages?: number;
	/** Explicit user-confirmed fallback allowing text-only continuation when images are unavailable. */
	allowTextOnlyFallback?: boolean;
	/** Stable logical job ID shared across retries, fallbacks and JSON-repair passes. */
	jobId?: string;
	/** Shared deadline (epoch ms) across all attempts of one logical job. */
	deadlineAt?: number;
	/** Shared attempt budget ceiling across all passes of this logical job (max 3). */
	maxAttempts?: number;
	/** The language the user's words are wanted in ("ru", "en"…), when the feature knows it; else the app adds the
	 * interface's (providers-ai-text.js). Use "source" when the feature already follows the material or request. */
	lang?: string;
}

const MAX_BRAIN_IMAGES = 6;
const MAX_BRAIN_IMAGE_B64 = 11_000_000;
const MAX_BRAIN_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_BRAIN_MIME = /^image\/(png|jpe?g|webp|gif)$/i;

function normalizeBrainMime(mime: string): string | null {
	const m = mime.trim().toLowerCase();
	if (!ALLOWED_BRAIN_MIME.test(m)) return null;
	return m === "image/jpg" ? "image/jpeg" : m;
}

function matchesBrainImageMagic(bytes: Buffer, mime: string): boolean {
	if (bytes.length === 0) return false;
	if (mime === "image/png") {
		return bytes.length >= 8
			&& bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
			&& bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
	}
	if (mime === "image/jpeg") {
		return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
	}
	if (mime === "image/gif") {
		if (bytes.length < 6) return false;
		const head = bytes.subarray(0, 6).toString("ascii");
		return head === "GIF87a" || head === "GIF89a";
	}
	if (mime === "image/webp") {
		if (bytes.length < 12) return false;
		return bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
	}
	return false;
}

export function validateBrainImages(images: BrainImage[] | undefined): { valid: BrainImage[]; rejected: Array<{ index: number; reason: string }> } {
	if (!Array.isArray(images)) return { valid: [], rejected: [] };
	const valid: BrainImage[] = [];
	const rejected: Array<{ index: number; reason: string }> = [];
	const list = images.slice(0, MAX_BRAIN_IMAGES);
	for (let index = 0; index < list.length; index++) {
		const item = list[index];
		if (!item || typeof item.data !== "string") {
			rejected.push({ index, reason: "missing-data" });
			continue;
		}
		let rawData = item.data.trim();
		let mime = normalizeBrainMime(String(item.mime ?? ""));
		const dataUri = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(rawData);
		if (dataUri) {
			const uriMime = normalizeBrainMime(dataUri[1]);
			if (!uriMime) {
				rejected.push({ index, reason: "unsupported-mime" });
				continue;
			}
			if (mime && mime !== uriMime) {
				rejected.push({ index, reason: "mime-mismatch" });
				continue;
			}
			mime = uriMime;
			rawData = dataUri[2];
		} else if (/^data:/i.test(rawData)) {
			rejected.push({ index, reason: "invalid-data-uri" });
			continue;
		}
		if (!mime) {
			rejected.push({ index, reason: "unsupported-mime" });
			continue;
		}
		const cleanB64 = rawData.replace(/\s+/g, "");
		if (!cleanB64 || cleanB64.length > MAX_BRAIN_IMAGE_B64 || cleanB64.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleanB64)) {
			rejected.push({ index, reason: "invalid-base64" });
			continue;
		}
		const decoded = Buffer.from(cleanB64, "base64");
		if (!decoded.length || decoded.length > MAX_BRAIN_IMAGE_BYTES) {
			rejected.push({ index, reason: "invalid-size" });
			continue;
		}
		if (!matchesBrainImageMagic(decoded, mime)) {
			rejected.push({ index, reason: "corrupt-image" });
			continue;
		}
		valid.push({ mime, data: cleanB64 });
	}
	return { valid, rejected };
}

const port = () => (process as unknown as { parentPort?: Port }).parentPort;

/** Desktop routes text through its selected assistant. Standalone installs can still use their configured API. */
export const hasBrainBridge = () => !!port();

function state() {
	g.__gaziyavBrain ??= { listening: false, connected: null, pending: new Map(), waiters: [], seq: 0 };
	const s = g.__gaziyavBrain;
	const p = port();
	if (p && !s.listening) {
		s.listening = true;
		p.on("message", (m) => {
			const d = ((m as { data?: unknown })?.data ?? m) as { type?: string; id?: string; ok?: boolean; text?: unknown; error?: unknown; reason?: unknown; code?: unknown; connected?: unknown };
			if (d?.type === "ai-status") {
				s.connected = d.connected === true;
				for (const w of s.waiters.splice(0)) w(s.connected);
			}
			if (d?.type === "ai-text" && typeof d.id === "string") {
				const job = s.pending.get(d.id);
				if (!job) return;
				s.pending.delete(d.id);
				if (d.ok && typeof d.text === "string") {
					s.connected = true;
					job.resolve(d.text);
				} else {
					const why = typeof d.error === "string" && d.error.trim() ? d.error.trim() : BRAIN_OFF;
					const reason = typeof d.reason === "string" && d.reason.trim() ? d.reason.trim() : typeof d.code === "string" && d.code.trim() ? d.code.trim() : undefined;
					if (why === BRAIN_OFF || reason === "not-installed") s.connected = false;
					job.reject(new StudioError(why, reason ? { key: `brain.${reason}` } : {}));
				}
			}
		});
		p.postMessage({ type: "ai-status-request" });
	}
	return s;
}

/** Tests: answer every request with `fn` (null: back to the app). */
export function setBrainForTests(fn: ((r: BrainRequest) => Promise<string>) | null) {
	g.__gaziyavBrainTest = fn;
}

/** Tests: clear cached bridge listener/pending state between isolated parentPort fixtures. */
export function resetBrainForTests() {
	delete g.__gaziyavBrain;
}

/**
 * Whether Gaziyav AI can answer, as last heard (no waiting): in the app it counts as yes until the app says no, so a
 * button is never greyed by a guess — the first request then answers in one line.
 */
export function brainReadyNow(): boolean {
	if (g.__gaziyavBrainTest) return true;
	if (!port()) return false;
	return state().connected !== false;
}

/**
 * Asks the app whether the selected assistant is connected (at most `ms` of waiting).
 */
// 20 s, not 1.5: the app loads Claude's side on first use, so the first answer after a launch takes a few seconds; a real
// «not connected» comes back at once. (1.5 s made the first plate / text button after a launch say «not connected».)
export async function brainReady(ms = 20000, signal?: AbortSignal): Promise<boolean> {
	if (g.__gaziyavBrainTest) return true;
	const p = port();
	if (!p) return false;
	const s = state();
	const answer = new Promise<boolean>((resolve) => {
		const finish = (ready: boolean) => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", cancel);
			const index = s.waiters.indexOf(finish);
			if (index !== -1) s.waiters.splice(index, 1);
			resolve(ready);
		};
		const cancel = () => finish(false);
		const timer = setTimeout(() => finish(s.connected === true), ms);
		if (signal?.aborted) return cancel();
		s.waiters.push(finish);
		signal?.addEventListener("abort", cancel, { once: true });
	});
	p.postMessage({ type: "ai-status-request" });
	return answer;
}

/** The JSON in an answer, whatever is around it (prose, a ```json fence), or null when there is none that parses. */
export function jsonIn(text: string): string | null {
	const tries: string[] = [];
	for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) tries.push(m[1].trim());
	tries.push(text.trim());
	for (const t of tries) {
		try {
			JSON.parse(t);
			return t;
		} catch {}
		// the widest object or array in it
		for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
			const a = t.indexOf(open);
			const b = t.lastIndexOf(close);
			if (a < 0 || b <= a) continue;
			const piece = t.slice(a, b + 1);
			try {
				JSON.parse(piece);
				return piece;
			} catch {}
		}
	}
	return null;
}

/** One call to the app (the chat's one-shot Claude): the text it answered. */
async function once(ask: BrainRequest, signal: AbortSignal | undefined, deadlineAt: number): Promise<string> {
	if (signal?.aborted) throw new CancelledError();
	const remainingMs = deadlineAt - Date.now();
	if (remainingMs <= 0) throw new StudioError(BRAIN_SLOW, { key: "brain.timeout" });
	if (g.__gaziyavBrainTest) return g.__gaziyavBrainTest(ask);
	const p = port();
	if (!p) throw new StudioError(BRAIN_OFF);
	const s = state();
	const ready = s.connected === true || (await brainReady(Math.min(20000, remainingMs), signal));
	if (signal?.aborted) throw new CancelledError();
	if (!ready) throw new StudioError(BRAIN_OFF);
	const waitMs = deadlineAt - Date.now();
	if (waitMs <= 0) throw new StudioError(BRAIN_SLOW, { key: "brain.timeout" });
	const id = `b${Date.now().toString(36)}${(s.seq++).toString(36)}`;
	return new Promise<string>((resolve, reject) => {
		const done = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
		};
		const stopWork = (reason: Error) => {
			s.pending.delete(id);
			done();
			try { p.postMessage({ type: "ai-text-cancel", id, ...(ask.jobId ? { jobId: ask.jobId } : {}) }); } catch {}
			reject(reason);
		};
		const stop = () => stopWork(new CancelledError());
		const timer = setTimeout(() => stopWork(new StudioError(BRAIN_SLOW, { key: "brain.timeout" })), waitMs);
		s.pending.set(id, {
			resolve: (t) => {
				done();
				resolve(t);
			},
			reject: (e) => {
				done();
				reject(e);
			},
		});
		signal?.addEventListener("abort", stop, { once: true });
		try {
			p.postMessage({ type: "ai-text-request", ...ask, id });
		} catch {
			s.pending.delete(id);
			done();
			reject(new StudioError(BRAIN_OFF));
		}
	});
}

export const BRAIN_SLOW = "Gaziyav AI took too long — nothing was changed.";
export const BRAIN_MISS = "Gaziyav AI didn't manage this — nothing was changed.";

/**
 * One answer as text. `json`: the JSON alone, whatever came around it; an answer with no JSON that parses is asked
 * again once under the same logical job ID, deadline and shared attempt budget, and failing that is one human line
 * (BRAIN_MISS), never «unreadable».
 */
export async function brainAsk(r: BrainRequest, { signal, timeout = 240 }: { signal?: AbortSignal; timeout?: number } = {}): Promise<string> {
	if (signal?.aborted) throw new CancelledError();
	const suppliedCount = Array.isArray(r.images) ? r.images.length : 0;
	const expectedCount =
		typeof r.expectedImages === "number" && Number.isInteger(r.expectedImages) && r.expectedImages > 0
			? r.expectedImages
			: r.requireImages === true
				? Math.max(1, suppliedCount)
				: r.requireImages !== false && suppliedCount > 0
					? suppliedCount
					: 0;
	const imagesRequired = r.allowTextOnlyFallback !== true && (r.requireImages === true || expectedCount > 0);
	const { valid: validatedImages, rejected } = validateBrainImages(r.images);
	if (imagesRequired && (suppliedCount < expectedCount || rejected.length > 0 || validatedImages.length < expectedCount)) {
		throw new StudioError(BRAIN_IMAGES_INVALID, { key: "brain.images-invalid" });
	}
	const s = state();
	const jobId = r.jobId || `j${Date.now().toString(36)}${(s.seq++).toString(36)}`;
	const deadlineAt = typeof r.deadlineAt === "number" && Number.isFinite(r.deadlineAt) ? r.deadlineAt : Date.now() + timeout * 1000;
	const maxAttempts = typeof r.maxAttempts === "number" && Number.isInteger(r.maxAttempts) && r.maxAttempts > 0 ? Math.min(3, r.maxAttempts) : 3;
	const ask: BrainRequest = {
		task: r.task || "text",
		...(r.system ? { system: r.system } : {}),
		prompt: r.prompt,
		json: !!r.json,
		jobId,
		deadlineAt,
		maxAttempts,
		...(r.lang ? { lang: r.lang } : {}),
		...(r.model ? { model: r.model } : {}),
		...(validatedImages.length ? { images: validatedImages } : {}),
		...(imagesRequired ? { requireImages: true, expectedImages: expectedCount } : r.requireImages === false ? { requireImages: false } : {}),
		...(r.allowTextOnlyFallback === true ? { allowTextOnlyFallback: true } : {}),
	};
	const text = (await once(ask, signal, deadlineAt)).trim();
	if (!ask.json) {
		if (!text) throw new StudioError(BRAIN_MISS);
		return text;
	}
	const got = jsonIn(text);
	if (got) return got;
	if (signal?.aborted) throw new CancelledError();
	const again = (
		await once(
			{ ...ask, prompt: `${ask.prompt}\n\nYour previous answer was not valid JSON. Answer again with the JSON alone: no words, no code fences.` },
			signal,
			deadlineAt,
		)
	).trim();
	const fixed = jsonIn(again);
	if (fixed) return fixed;
	throw new StudioError(BRAIN_MISS);
}

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type Turn = { role: "system" | "user" | "assistant"; content: string | Part[] };

const words = (c: Turn["content"]) => (typeof c === "string" ? c : c.map((p) => (p.type === "text" ? p.text : "[the picture below]")).join("\n"));

function inspectMessageImages(messages: Turn[]): { valid: BrainImage[]; totalParts: number; rejectedCount: number } {
	const raw: BrainImage[] = [];
	let totalParts = 0;
	let rejectedCount = 0;
	for (const m of messages) {
		if (typeof m.content === "string") continue;
		for (const p of m.content) {
			if (p.type !== "image_url") continue;
			totalParts += 1;
			const hit = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([\s\S]+)$/i.exec(p.image_url.url);
			if (hit) raw.push({ mime: hit[1].toLowerCase().replace("jpg", "jpeg"), data: hit[2] });
			else rejectedCount += 1;
		}
	}
	const { valid, rejected } = validateBrainImages(raw);
	return { valid, totalParts: Math.min(totalParts, MAX_BRAIN_IMAGES), rejectedCount: rejectedCount + rejected.length };
}

/** The pictures of a conversation (data: URLs of image_url parts), in order. */
export function imagesOf(messages: Turn[]): BrainImage[] {
	return inspectMessageImages(messages).valid;
}

/** A conversation (system + turns) as the one-shot call's system prompt and one prompt. */
export function promptOf(messages: Turn[], json?: boolean): { system: string; prompt: string } {
	const system = messages.filter((m) => m.role === "system").map((m) => words(m.content)).join("\n\n");
	const turns = messages.filter((m) => m.role !== "system");
	const talk =
		turns.length === 1 ? words(turns[0].content) : turns.map((m) => `${m.role === "user" ? "USER" : "YOU (earlier)"}:\n${words(m.content)}`).join("\n\n");
	return { system, prompt: [talk, json ? "Answer with one JSON object only, exactly in the shape the instructions give: no prose, no code fences." : ""].filter(Boolean).join("\n\n") };
}

/** The text features' old shape (system + messages): one brain behind it. */
export function brainChat(
	task: string,
	messages: Turn[],
	o: {
		json?: boolean;
		signal?: AbortSignal;
		timeout?: number;
		lang?: string;
		model?: string;
		requireImages?: boolean;
		expectedImages?: number;
		allowTextOnlyFallback?: boolean;
		jobId?: string;
		deadlineAt?: number;
		maxAttempts?: number;
	} = {},
) {
	const inspected = inspectMessageImages(messages);
	const expectedImages = o.expectedImages ?? (inspected.totalParts > 0 ? inspected.totalParts : undefined);
	const requireImages = o.requireImages ?? (inspected.totalParts > 0 ? true : undefined);
	if (o.allowTextOnlyFallback !== true && requireImages === true && inspected.rejectedCount > 0) {
		return Promise.reject(new StudioError(BRAIN_IMAGES_INVALID, { key: "brain.images-invalid" }));
	}
	return brainAsk(
		{
			task,
			...promptOf(messages, o.json),
			json: o.json,
			...(o.lang ? { lang: o.lang } : {}),
			...(o.model ? { model: o.model } : {}),
			...(o.jobId ? { jobId: o.jobId } : {}),
			...(o.deadlineAt !== undefined ? { deadlineAt: o.deadlineAt } : {}),
			...(o.maxAttempts !== undefined ? { maxAttempts: o.maxAttempts } : {}),
			...(requireImages !== undefined ? { requireImages } : {}),
			...(expectedImages !== undefined ? { expectedImages } : {}),
			...(o.allowTextOnlyFallback === true ? { allowTextOnlyFallback: true } : {}),
			images: inspected.valid,
		},
		{ signal: o.signal, timeout: o.timeout },
	);
}
