// Found web pictures select as Media tiles do (WISHES 112): click, ⌘-click, ⇧-click. Pure.

/**
 * The next selection after a click on `id`: a plain click picks only it, ⌘ (toggle) adds or takes it off, ⇧ (range)
 * picks the run from the anchor to it in the shown order. The anchor is where the next ⇧-click counts from.
 */
export function nextWebSelection({
	order,
	picked,
	anchor,
	id,
	toggle,
	range,
}: {
	order: readonly string[];
	picked: readonly string[];
	anchor: string | null;
	id: string;
	toggle: boolean;
	range: boolean;
}): { picked: string[]; anchor: string | null } {
	if (range && anchor && order.includes(anchor) && order.includes(id)) {
		const a = order.indexOf(anchor);
		const b = order.indexOf(id);
		const run = order.slice(Math.min(a, b), Math.max(a, b) + 1);
		const base = toggle ? picked.filter((p) => !run.includes(p)) : [];
		return { picked: order.filter((o) => base.includes(o) || run.includes(o)), anchor };
	}
	if (toggle) {
		const next = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id];
		return { picked: order.filter((o) => next.includes(o)), anchor: id };
	}
	return { picked: [id], anchor: id };
}
