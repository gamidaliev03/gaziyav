/** Apply a wall-clock limit to fetch as well as the sleep between polls.
 * Once the service has accepted a job, stopping locally also requests remote cancellation once.
 * Never resubmit; a provider may still bill already-completed work.
 */
export async function withPredictionLifetime<T>(
	external: AbortSignal | undefined,
	timeoutMs: number,
	timeoutError: () => Error,
	run: (signal: AbortSignal, track: (cancel: (() => Promise<void>) | null) => void) => Promise<T>,
): Promise<T> {
	const ac = new AbortController();
	let remote: (() => Promise<void>) | null = null;
	let expired = false;
	const stop = () => {
		ac.abort();
		const cancel = remote;
		remote = null;
		if (cancel) void cancel().catch(() => {});
	};
	const track = (cancel: (() => Promise<void>) | null) => {
		remote = cancel;
		if (remote && ac.signal.aborted) stop();
	};
	const timer = setTimeout(() => {
		expired = true;
		stop();
	}, timeoutMs);
	external?.addEventListener("abort", stop, { once: true });
	try {
		if (external?.aborted) stop();
		ac.signal.throwIfAborted();
		const value = await run(ac.signal, track);
		ac.signal.throwIfAborted();
		return value;
	} catch (error) {
		if (expired) throw timeoutError();
		if (ac.signal.aborted) throw new DOMException("Cancelled", "AbortError");
		throw error;
	} finally {
		clearTimeout(timer);
		external?.removeEventListener("abort", stop);
		remote = null;
	}
}

export function predictionDelay(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		signal.throwIfAborted();
		const stop = () => {
			clearTimeout(timer);
			reject(new DOMException("Cancelled", "AbortError"));
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", stop);
			resolve();
		}, ms);
		signal.addEventListener("abort", stop, { once: true });
	});
}
