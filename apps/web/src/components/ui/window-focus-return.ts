// A floating window can outlive the menu or dialog that opened it. Keep its return target
// in a weak registry so a closing dialog can pass on its stable editor trigger.
type FocusTargetRef = { current: HTMLElement | null };
const windowReturnTargets = new WeakMap<HTMLElement, FocusTargetRef>();

export function openFocusWindows(): HTMLElement[] {
	if (typeof document === "undefined") return [];
	return [...document.querySelectorAll<HTMLElement>('[data-gz-surface="window"]')];
}

export function registerWindowReturnFocus(window: HTMLElement | null, target: FocusTargetRef): () => void {
	if (!window) return () => {};
	windowReturnTargets.set(window, target);
	return () => {
		if (windowReturnTargets.get(window) === target) windowReturnTargets.delete(window);
	};
}

/** Replace only a vanished opener; a connected control in another window keeps its own return path. */
export function inheritWindowReturnFocus(window: HTMLElement, target: HTMLElement): void {
	const reference = windowReturnTargets.get(window);
	if (reference && !reference.current?.isConnected) reference.current = target;
}
