/**
 * Only tile previews are queued. The player and timeline request the shared
 * waveform cache directly, including when a tile for that file is still queued.
 * Removing a tile never cancels work that another consumer could be using.
 */
type Start = () => Promise<void>;
type Pool = {
	observer: IntersectionObserver;
	waiting: Map<Element, Start>;
};

const pools = new WeakMap<Element, Pool>();
const queue = new Set<Start>();
const TILE_LIMIT = 2;
let active = 0;

function pump() {
	while (active < TILE_LIMIT && queue.size) {
		const next = queue.values().next().value!;
		queue.delete(next);
		active++;
		const done = () => {
			active--;
			pump();
		};
		void next().then(done, done);
	}
}

function poolFor(root: Element): Pool {
	const existing = pools.get(root);
	if (existing) return existing;
	const waiting = new Map<Element, Start>();
	const observer = new IntersectionObserver((entries) => {
		for (const entry of entries) {
			const start = waiting.get(entry.target);
			if (!start) continue;
			if (entry.isIntersecting) queue.add(start);
			else queue.delete(start);
		}
		pump();
	}, { root, rootMargin: "128px 0px" });
	const pool = { observer, waiting };
	pools.set(root, pool);
	return pool;
}

export function requestTileWaveform(tile: Element, load: Start): () => void {
	const root = tile.closest("[data-panel-scroll]");
	const pool = root && typeof IntersectionObserver !== "undefined" ? poolFor(root) : null;
	const remove = () => {
		queue.delete(start);
		if (!pool || !root || pool.waiting.get(tile) !== start) return;
		pool.waiting.delete(tile);
		pool.observer.unobserve(tile);
		if (!pool.waiting.size) {
			pool.observer.disconnect();
			pools.delete(root);
		}
	};
	const start = async () => {
		remove();
		await load();
	};
	if (pool) {
		pool.waiting.set(tile, start);
		pool.observer.observe(tile);
	} else {
		queue.add(start);
		pump();
	}
	return remove;
}
