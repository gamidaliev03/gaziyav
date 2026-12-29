// Export keys deliberately use conservative *literal substring* membership, not a schema-specific
// reference parser. Grouping IDs by UTF-16 length lets large libraries scan small canonical strings
// once per length, without changing which IDs match (including overlaps and unusual legacy IDs).
// For smaller groups or long text, keep the direct includes() path. Results retain input ID order.
export function makeLiteralIdMatcher(
	ids: readonly string[],
	pace?: () => Promise<void> | undefined,
): (text: string) => Promise<string[]> {
	const groups = new Map<number, Set<string>>();
	const order = new Map<string, number>();
	for (const id of ids) {
		if (order.has(id)) continue;
		order.set(id, order.size);
		let group = groups.get(id.length);
		if (!group) {
			group = new Set();
			groups.set(id.length, group);
		}
		group.add(id);
	}
	let work = 0;
	return async (text) => {
		const found = new Set<string>();
		for (const [length, group] of groups) {
			if (length === 0) { found.add(""); continue; }
			const windows = Math.max(0, text.length - length + 1);
			if (group.size <= windows) {
				for (const id of group) {
					if ((++work & 255) === 0) { const wait = pace?.(); if (wait) await wait; }
					if (text.includes(id)) found.add(id);
				}
			} else {
				for (let i = 0; i < windows; i++) {
					if ((++work & 255) === 0) { const wait = pace?.(); if (wait) await wait; }
					const value = text.slice(i, i + length);
					if (group.has(value)) found.add(value);
				}
			}
		}
		return [...found].sort((a, b) => order.get(a)! - order.get(b)!);
	};
}
