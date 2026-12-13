import { create } from "zustand";

type Scope = { projectId: string; session: number };
type Step =
	| { stage: "checking" }
	| { stage: "importing"; name: string; current: number; total: number }
	| { stage: "stopping" };
type Progress = Scope & Step & { waiting: number };
type Batch = (signal: AbortSignal, update: (step: Step) => void) => Promise<void>;
type Run = Scope & { controller: AbortController; waiting: Batch[] };

/** The file picker and drops share a queue even when switching panels unmounts Media.
 * Only compare the next batch once the previous files have landed (or failed). */
export function createMediaImportQueue() {
	const useProgress = create<Progress | null>(() => null);
	let active: Run | undefined;

	function stop() {
		if (!active) return;
		active.waiting.length = 0;
		active.controller.abort();
		useProgress.setState({ projectId: active.projectId, session: active.session, stage: "stopping", waiting: 0 }, true);
	}

	async function enqueue(scope: Scope, batch: Batch, onError: (error: unknown) => void) {
		const attempt: Batch = async (signal, update) => {
			try {
				await batch(signal, update);
			} catch (error) {
				if (!signal.aborted) onError(error);
			}
		};
		if (active && active.projectId === scope.projectId && active.session === scope.session) {
			active.waiting.push(attempt);
			useProgress.setState({ waiting: active.waiting.length });
			return;
		}
		stop();
		const run: Run = { ...scope, controller: new AbortController(), waiting: [attempt] };
		active = run;
		const update = (step: Step) => {
			if (active === run && !run.controller.signal.aborted) {
				useProgress.setState({ ...scope, ...step, waiting: run.waiting.length }, true);
			}
		};
		try {
			while (run.waiting.length) {
				const next = run.waiting.shift()!;
				// A drop after Stop starts a new batch once the in-flight write has settled.
				if (run.controller.signal.aborted) run.controller = new AbortController();
				update({ stage: "checking" });
				await next(run.controller.signal, update);
			}
		} finally {
			if (active === run) {
				active = undefined;
				useProgress.setState(null, true);
			}
		}
	}

	return { enqueue, stop, useProgress };
}
