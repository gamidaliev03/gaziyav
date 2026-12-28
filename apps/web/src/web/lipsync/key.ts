// Browser-local WaveSpeed API key & LLM model selection (BYOK).
// Stored only in the visitor's browser localStorage and sent strictly over HTTPS to https://api.wavespeed.ai.
export const KEY_SLOT = "gz-web-wavespeed-key";
const LLM_SLOT = "gz-web-wavespeed-llm";

export const DEFAULT_BROWSER_LLM = "deepseek/deepseek-v4.1-flash";

export const BROWSER_LLM_MODELS = [
	{ id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", short: "DeepSeek V4.1", note: "Fast & affordable, strong Russian" },
	{ id: "qwen/qwen3.8-flash", label: "Qwen 3.8 Flash", short: "Qwen 3.8", note: "Quick & concise" },
	{ id: "anthropic/claude-sonnet-4.5", label: "Claude Sonnet 4.5", short: "Claude 4.5", note: "Best complex edits & animation" },
	{ id: "openai/gpt-5.4-mini", label: "GPT-5.4 Mini", short: "GPT-5.4 Mini", note: "Balanced speed & accuracy" },
	{ id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", short: "Gemini 2.5", note: "Fast multimodal reasoning" },
] as const;

type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): KV | null => {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
};

const listeners = new Set<() => void>();
const notify = () => {
	for (const fn of listeners) fn();
};

export function onKeyChange(fn: () => void): () => void {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

export function readKey(kv: KV | null = store()): string | null {
	try {
		const raw = kv?.getItem(KEY_SLOT)?.trim() ?? "";
		return raw.length >= 8 ? raw : null;
	} catch {
		return null;
	}
}

export function saveKey(raw: string, kv: KV | null = store()): boolean {
	const key = raw.trim();
	if (!kv || key.length < 8 || /\s/.test(key)) return false;
	try {
		kv.setItem(KEY_SLOT, key);
		if (kv.getItem(KEY_SLOT) !== key) return false;
		notify();
		return true;
	} catch {
		return false;
	}
}

export function forgetKey(kv: KV | null = store()): boolean {
	if (!kv) return false;
	try {
		kv.removeItem(KEY_SLOT);
		if (kv.getItem(KEY_SLOT) !== null) return false;
		notify();
		return true;
	} catch {
		return false;
	}
}

export function keyHint(key: string | null): string | null {
	if (!key || key.length < 8) return null;
	return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export function readBrowserLlm(kv: KV | null = store()): string {
	try {
		const saved = kv?.getItem(LLM_SLOT)?.trim() ?? "";
		return /^[\w.-]+\/[\w.:-]+$/.test(saved) ? saved : DEFAULT_BROWSER_LLM;
	} catch {
		return DEFAULT_BROWSER_LLM;
	}
}

export function saveBrowserLlm(modelId: string, kv: KV | null = store()): void {
	const clean = modelId.trim();
	if (!/^[\w.-]+\/[\w.:-]+$/.test(clean)) return;
	try {
		kv?.setItem(LLM_SLOT, clean);
		notify();
	} catch {}
}
