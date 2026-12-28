// A background editing copy (engine plan E6) never runs while an export does: it does not start until the export has
// ended, and one in progress when an export starts is stopped and made again after it (an ffmpeg job can't be paused).
// The owner's exports of long films must not get heavier or slower because a copy is being made beside them.

export interface ExportWatch {
	isExporting(): boolean;
	subscribe(listener: () => void): () => void;
}

const cancelled = () => new DOMException("Cancelled", "AbortError");

/** Resolves at once when no export runs, else when it ends; rejects when `signal` is aborted. */
export function whenNoExport(watch: ExportWatch, signal: AbortSignal): Promise<void> {
	if (signal.aborted) return Promise.reject(cancelled());
	if (!watch.isExporting()) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const stop = watch.subscribe(() => {
			if (watch.isExporting()) return;
			done();
			resolve();
		});
		const onAbort = () => {
			done();
			reject(cancelled());
		};
		const done = () => {
			stop();
			signal.removeEventListener("abort", onAbort);
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

/** Runs `work` outside exports: after any running export, and again from the start when an export interrupts it. */
export async function runOutsideExports<T>(watch: ExportWatch, signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
	for (;;) {
		await whenNoExport(watch, signal);
		// The idle gate yielded: an export or Cancel can start before its continuation.
		if (signal.aborted) throw cancelled();
		if (watch.isExporting()) continue;
		const inner = new AbortController();
		const onAbort = () => inner.abort();
		signal.addEventListener("abort", onAbort, { once: true });
		let interrupted = false;
		const stop = watch.subscribe(() => {
			if (!watch.isExporting() || inner.signal.aborted) return;
			interrupted = true;
			inner.abort();
		});
		try {
			const result = await work(inner.signal);
			if (signal.aborted) throw cancelled();
			if (interrupted) continue;
			return result;
		} catch (error) {
			if (interrupted && !signal.aborted) continue;
			throw error;
		} finally {
			stop();
			signal.removeEventListener("abort", onAbort);
		}
	}
}
