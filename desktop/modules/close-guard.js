"use strict";

// Resolve exactly once. A save that finishes after its deadline cannot approve this
// close (or a later retry), but its rejection must still be observed.
function within(operation, ms, timers) {
	return new Promise((resolve) => {
		let settled = false;
		let timer;
		const finish = (result) => {
			if (settled) return;
			settled = true;
			timers.clearTimeout(timer);
			resolve(result);
		};
		timer = timers.setTimeout(() => finish({ kind: "timeout" }), ms);
		Promise.resolve().then(operation).then(
			(value) => finish({ kind: "result", value }),
			() => finish({ kind: "error" }),
		);
	});
}

/**
 * One close transaction per window. A renderer must explicitly acknowledge
 * durability; unavailable/failed/timed-out saves need a deliberate native choice.
 * Dependencies keep the policy testable without Electron or any real project.
 */
function createCloseGuard({
	save,
	choose,
	cancelJobs,
	close,
	keepOpen,
	isDestroyed = () => false,
	saveTimeoutMs = 2500,
	cancelTimeoutMs = 2000,
	timers = { setTimeout, clearTimeout },
}) {
	let allowed = false;
	let disposed = false;
	let flight = null;
	const alive = () => !disposed && !isDestroyed();

	const finishClose = () => {
		if (!alive()) return false;
		allowed = true;
		close();
		return true;
	};

	const attempt = async () => {
		let cleanupAttempted = false;
		const cleanup = async () => {
			// Cancellation is best effort, but never precedes close permission.
			await within(cancelJobs, cancelTimeoutMs, timers);
			cleanupAttempted = true;
		};
		while (alive()) {
			const saved = await within(save, saveTimeoutMs, timers);
			if (!alive()) return false;
			if (saved.kind === "result" && saved.value === true) {
				if (!cleanupAttempted) {
					await cleanup();
					// The editor could accept another edit while cloud cleanup waited.
					// Revalidate with a fresh bounded save before permitting unload.
					continue;
				}
				return finishClose();
			}

			let choice = "keep-open";
			try {
				choice = await choose(saved.kind === "timeout" ? "timeout" : saved.kind === "error" ? "unavailable" : "failed");
			} catch {
				// A missing native response is never permission to discard.
			}
			if (!alive()) return false;
			if (choice === "retry") continue;
			if (choice === "discard") {
				if (!cleanupAttempted) await cleanup();
				return finishClose();
			}
			keepOpen();
			return false;
		}
		return false;
	};

	return {
		isAllowed: () => allowed,
		request() {
			if (!alive()) return Promise.resolve(false);
			if (allowed) return Promise.resolve(true);
			if (!flight) {
				flight = Promise.resolve().then(attempt).catch(() => {
					allowed = false;
					if (alive()) keepOpen();
					return false;
				}).finally(() => { flight = null; });
			}
			return flight;
		},
		dispose() {
			disposed = true;
			allowed = false;
		},
	};
}

module.exports = { createCloseGuard };
