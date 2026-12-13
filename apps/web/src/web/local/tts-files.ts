import type { VOICE } from "./tts-models";

export async function openSpeechCache() {
	try {
		return await globalThis.caches?.open("gaziyav-tts-v1");
	} catch {
		// Private windows and full storage must still allow a one-off render.
		return undefined;
	}
}

export const corruptFile = new Error("Файл озвучивания повреждён. Повторите загрузку.");

type FileRequest = {
	model: typeof VOICE;
	cache?: Pick<Cache, "match" | "put" | "delete">;
	report: (bytes: number) => void;
};

async function readVerified({ response, model, report }: FileRequest & { response: Response }) {
	if (!response.ok || !response.body) throw new Error("download");
	const reader = response.body.getReader();
	const bytes = new Uint8Array(model.bytes);
	let size = 0;
	let reported = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value.length > bytes.length - size) {
			await reader.cancel().catch(() => {});
			throw corruptFile;
		}
		bytes.set(value, size);
		size += value.length;
		if (size - reported >= 256 * 1024 && size < model.bytes) {
			report(size);
			reported = size;
		}
	}
	if (size !== model.bytes) throw corruptFile;
	const hash = await crypto.subtle.digest("SHA-256", bytes);
	const hex = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
	if (hex !== model.sha256) throw corruptFile;
	return bytes;
}

export async function loadSpeechFile({ model, cache, report }: FileRequest) {
	const saved = await cache?.match(model.url).catch(() => undefined);
	// A bad HTTP response can outlive a failed digest check. Only reuse verified Cache Storage entries.
	const response = saved ?? await fetch(model.url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
	const bytes = await readVerified({ response, model, report }).catch(async (error) => {
		if (saved) await cache?.delete(model.url).catch(() => {});
		throw error;
	});
	if (!saved) await cache?.put(model.url, new Response(bytes)).catch(() => {});
	report(bytes.length);
	return bytes;
}
