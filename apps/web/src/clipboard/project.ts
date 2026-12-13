// Register once when each optional panel loads. Opening a project must not
// pull the colour grader, the mixer or the inspector into the startup bundle.
const clearPanels = new Set<() => void>();

export function registerProjectClipboard(clear: () => void): void {
	clearPanels.add(clear);
}

export function clearPanelClipboards(): void {
	for (const clear of clearPanels) clear();
}
