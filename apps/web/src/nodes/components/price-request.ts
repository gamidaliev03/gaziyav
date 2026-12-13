/** Only estimates use this deadline. Rendering jobs have their own lifecycle.
 * A late reply cannot restore the price of a previous board or displace Retry.
 */
export function requestPrice<T>(
	getPrice: () => Promise<T>,
	setPrice: (value: T | null) => void,
	debounceMs: number,
	timeoutMs = 30_000,
) {
	let current = true;
	let deadline: ReturnType<typeof setTimeout> | undefined;
	const finish = (value: T | null) => {
		if (!current) return;
		current = false;
		clearTimeout(deadline);
		setPrice(value);
	};
	const timer = setTimeout(async () => {
		deadline = setTimeout(() => finish(null), timeoutMs);
		try {
			finish(await getPrice());
		} catch {
			finish(null);
		}
	}, debounceMs);
	return () => {
		current = false;
		clearTimeout(timer);
		clearTimeout(deadline);
	};
}
