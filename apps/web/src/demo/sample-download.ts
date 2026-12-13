// All of the example's assets are same-site ISO BMFF files. Do not open a
// project until all of them have arrived, so failure and cancellation are safe.
export const SAMPLE_FILES = [
	{ file: "clip-1.mp4", kind: "video" },
	{ file: "clip-2.mp4", kind: "video" },
	{ file: "clip-3.mp4", kind: "video" },
	{ file: "voice-{lang}.m4a", kind: "audio" },
	{ file: "music.m4a", kind: "audio" },
] as const;

type Options = {
	ru: boolean;
	signal?: AbortSignal;
	onStep: (done: number, total: number, label: string) => void;
};
type Fetch = (url: string, options: RequestInit) => Promise<Response>;

const pause = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve, reject) => {
		signal.throwIfAborted();
		const abort = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", abort);
			resolve();
		}, ms);
		signal.addEventListener("abort", abort, { once: true });
	});

export async function downloadSample(
	{ ru, signal, onStep }: Options,
	request: Fetch = fetch,
	backoff = [400, 1200],
	timeout = 16000,
): Promise<File[]> {
	const batch = new AbortController();
	const stop = () => batch.abort();
	const label = ru ? "Загружаем пример…" : "Loading the sample…";
	const retry = ru ? "Повторяем загрузку…" : "Retrying download…";
	const total = SAMPLE_FILES.length * 2 + 1;
	let done = 0;
	signal?.throwIfAborted();
	signal?.addEventListener("abort", stop, { once: true });

	async function read(name: string) {
		for (let i = 0; i <= backoff.length; i++) {
			batch.signal.throwIfAborted();
			if (i) {
				onStep(done, total, retry);
				await pause(backoff[i - 1], batch.signal);
			}
			batch.signal.throwIfAborted();
			const controller = new AbortController();
			const abort = () => controller.abort();
			const timer = setTimeout(abort, timeout);
			batch.signal.addEventListener("abort", abort, { once: true });
			try {
				const response = await request(
					"sample/" + name + (i ? "?retry=" + i : ""),
					{ signal: controller.signal, cache: i ? "reload" : "default" },
				);
				if (!response.ok) {
					void response.body?.cancel().catch(() => {});
					if (response.status < 500 && response.status !== 408) break;
					continue;
				}
				const blob = await response.blob();
				if (blob.size < 16 || (await blob.slice(4, 8).text()) !== "ftyp") continue;
				batch.signal.throwIfAborted();
				onStep(++done, total, label);
				return new File([blob], name, {
					type: name.endsWith(".mp4") ? "video/mp4" : "audio/mp4",
				});
			} catch {
				batch.signal.throwIfAborted();
			} finally {
				clearTimeout(timer);
				batch.signal.removeEventListener("abort", abort);
			}
		}
		throw new Error(ru
			? "Не удалось загрузить пример. Проверьте интернет и откройте его ещё раз или выберите свои файлы."
			: "Couldn’t load the sample. Check your connection and try again or choose your own files.");
	}

	try {
		onStep(0, total, label);
		return await Promise.all(SAMPLE_FILES.map(({ file }) =>
			read(file.replace("{lang}", ru ? "ru" : "en"))));
	} finally {
		signal?.removeEventListener("abort", stop);
		stop();
	}
}
