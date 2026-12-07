export type ScopeEntry = {
	hasSelection: () => boolean;
	clear: () => void;
	clearActive?: () => void;
};

// The scopes with something selected, newest last. Media and the timeline keep their own selections (CapCut): picking
// a file doesn't drop the selected clip, so the inspector keeps it. Esc empties the newest scope that has something;
// the one below keeps its selection until it is emptied in its turn (the Media's empty scope must not stop Esc from
// reaching the timeline's clip).
const scopes: ScopeEntry[] = [];

export function activateScope({ entry }: { entry: ScopeEntry }): () => void {
	scopes.push(entry);

	return () => {
		const index = scopes.indexOf(entry);
		if (index >= 0) {
			scopes.splice(index, 1);
		}
	};
}

export function clearActiveScope(): boolean {
	for (let i = scopes.length - 1; i >= 0; i--) {
		const scope = scopes[i];
		if (!scope.hasSelection()) continue;
		(scope.clearActive ?? scope.clear)();
		return true;
	}
	return false;
}
