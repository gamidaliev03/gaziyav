export interface AudioFxRequest {
	elementId: string;
	name: string;
	key: string;
	source: string;
	chain: string;
	render: () => Promise<File>;
}

export interface AudioFxRender {
	key: string;
	file: File;
}

interface ActiveRender {
	request: AudioFxRequest;
	playing: AudioFxRender | null;
	timer?: ReturnType<typeof setTimeout>;
}

/** The cache is shared by preview and export. Only the live preview request may publish a clip's sound or status. */
export class AudioFxPreview {
	private readonly active = new Map<string, ActiveRender>();
	private readonly pending = new Map<string, Promise<AudioFxRender>>();
	private readonly ready = new Map<string, AudioFxRender>();

	constructor(
		private readonly status: (request: AudioFxRequest, applying: boolean, error?: unknown) => void,
		private readonly rendered: () => void,
		private readonly debounceMs = 300,
	) {}

	render(request: AudioFxRequest): Promise<AudioFxRender> {
		const cached = this.ready.get(request.key);
		if (cached) return Promise.resolve(cached);
		const pending = this.pending.get(request.key);
		if (pending) return pending;
		const job = Promise.resolve().then(request.render).then(
			(file) => {
				const result = { key: request.key, file };
				this.ready.set(request.key, result);
				this.pending.delete(request.key);
				this.settle(request.key, result);
				return result;
			},
			(error) => {
				this.pending.delete(request.key);
				this.settle(request.key, null, error);
				throw error;
			},
		);
		this.pending.set(request.key, job);
		return job;
	}

	isReady(key: string): boolean {
		return this.ready.has(key);
	}

	playing(elementId: string, key?: string): AudioFxRender | null {
		const state = this.active.get(elementId);
		if (key === undefined) return state?.playing ?? null;
		return this.ready.get(key) ?? (state?.request.key === key ? state.playing : null);
	}

	sync(requests: AudioFxRequest[]): void {
		const wanted = new Set(requests.map((request) => request.elementId));
		for (const [elementId, state] of this.active) {
			if (wanted.has(elementId)) continue;
			clearTimeout(state.timer);
			this.active.delete(elementId);
			this.status(state.request, false);
		}
		for (const request of requests) {
			const previous = this.active.get(request.elementId);
			if (previous?.request.key === request.key) continue;
			clearTimeout(previous?.timer);
			const cached = this.ready.get(request.key);
			const previousSound = previous?.request.source === request.source && previous.request.chain === request.chain ? previous.playing : null;
			const state: ActiveRender = { request, playing: cached ?? previousSound };
			this.active.set(request.elementId, state);
			this.status(request, !cached);
			if (cached) continue;

			const start = () => {
				state.timer = undefined;
				void this.render(request).catch(() => {});
			};
			if (previous && !this.pending.has(request.key)) state.timer = setTimeout(start, this.debounceMs);
			else start();
		}
	}

	private settle(key: string, result: AudioFxRender | null, error?: unknown): void {
		let changed = false;
		for (const state of this.active.values()) {
			if (state.request.key !== key) continue;
			clearTimeout(state.timer);
			state.timer = undefined;
			if (result) {
				state.playing = result;
				changed = true;
			}
			this.status(state.request, false, error);
		}
		if (changed) this.rendered();
	}
}
