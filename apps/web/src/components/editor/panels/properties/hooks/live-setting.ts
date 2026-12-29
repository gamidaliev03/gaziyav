/**
 * A setting shown live while a control moves (no undo step per move) and saved once at the end. The saved
 * step has to start from the value before the gesture: the live changes had already overwritten it, so ⌘Z
 * "restored" the last value shown and the colour stayed. A commit that changes nothing (the colour field
 * commits again when it loses focus) adds no step.
 */
export function createLiveSetting<T>({
	read,
	write,
	isSame,
	isOwnerCurrent = () => true,
}: {
	read: () => T;
	write: (args: { value: T; pushHistory: boolean }) => void;
	isSame: (args: { a: T; b: T }) => boolean;
	/** A retained control cannot change settings after its editor/project session is replaced. */
	isOwnerCurrent?: () => boolean;
}) {
	let start: { value: T; latest: T } | null = null;
	return {
		preview(value: T) {
			if (!isOwnerCurrent()) { start = null; return; }
			const current = read();
			// If a different control changed the value meanwhile, its value
			// (not our stale start) owns the next reversible preview.
			if (!start || !isSame({ a: current, b: start.latest })) start = { value: current, latest: value };
			else start.latest = value;
			write({ value, pushHistory: false });
		},
		commit(value: T) {
			const pending = start;
			start = null;
			if (!isOwnerCurrent()) return;
			const current = read();
			const from = pending && isSame({ a: current, b: pending.latest }) ? pending.value : current;
			if (!isSame({ a: current, b: from })) write({ value: from, pushHistory: false });
			if (!isSame({ a: from, b: value })) write({ value, pushHistory: true });
		},
		cancel() {
			const pending = start;
			start = null;
			if (!pending || !isOwnerCurrent()) return;
			const current = read();
			// Only restore the value if this transaction still owns it.
			if (isSame({ a: current, b: pending.latest }) && !isSame({ a: current, b: pending.value })) {
				write({ value: pending.value, pushHistory: false });
			}
		},
	};
}
