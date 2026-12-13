import { useState } from "react";

/**
 * Returns a revision counter that stays `0` on initial mount (and when transitioning out of
 * an empty/loading state) and increments by 1 whenever `signature` changes to a new non-empty
 * value. Pair `key={rev}` with `rev > 0 && "gz-value-pulse"` on price/selection readouts so
 * D1's 180ms confirmation pulse fires once on user selection change (zero timers, zero idle
 * animation, automatically disabled under OS and in-app reduced motion).
 */
export function useChangePulse(signature: string): number {
	const [tracked, setTracked] = useState(() => ({ prev: signature, rev: 0 }));
	if (tracked.prev !== signature) {
		const shouldPulse = tracked.prev !== "" && signature !== "";
		setTracked({ prev: signature, rev: shouldPulse ? tracked.rev + 1 : tracked.rev });
	}
	return tracked.rev;
}
