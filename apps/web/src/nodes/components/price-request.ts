/** Only estimates use this deadline. Rendering jobs have their own lifecycle.
 * A late reply cannot restore the price of a previous board or displace Retry.
 */
export function requestPrice<T>(
	getPrice: () => Promise<T>,
	setPrice: (value: T | null) => void,
	debounceMs: number,
	timeoutMs = 30_000,
	page?: EventTarget & { readonly hidden: boolean },
) {
	let current = true;
	let deadline: ReturnType<typeof setTimeout> | undefined;
	const finish = (value: T | null) => {
		if (!current) return;
		current = false;
		clearTimeout(deadline);
		setPrice(value);
	};
	const start = async () => {
		if (!current) return;
		// The canvas can live on a second display. Only its document decides when to start the estimate.
		if (page?.hidden) {
			page.addEventListener("visibilitychange", start, { once: true });
			return;
		}
		deadline = setTimeout(() => finish(null), timeoutMs);
		try {
			finish(await getPrice());
		} catch {
			finish(null);
		}
	};
	const timer = setTimeout(start, debounceMs);
	return () => {
		current = false;
		clearTimeout(timer);
		page?.removeEventListener("visibilitychange", start);
		clearTimeout(deadline);
	};
}
