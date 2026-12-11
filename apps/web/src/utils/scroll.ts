/**
 * Whether the user has enabled `prefers-reduced-motion: reduce`.
 * Safe in SSR / headless environments where `window.matchMedia` is unavailable.
 */
export function prefersReducedMotion(): boolean {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
		return false;
	}
	try {
		return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	} catch {
		return false;
	}
}

/**
 * Resolves a ScrollBehavior while respecting `prefers-reduced-motion: reduce`.
 * Returns `"auto"` when reduced motion is active, otherwise `preferred` (default `"smooth"`).
 */
export function scrollBehavior(preferred: ScrollBehavior = "smooth"): ScrollBehavior {
	return prefersReducedMotion() ? "auto" : preferred;
}
