// The own card's hooks in the main process (docs/OWN-GPU.md §7): the rented machine lives in the editor's server
// (apps/web/src/owngpu); this only tells the server what the Mac does, on the channel the keys already use.
//   - after each server start: one local request to /api/own/wake (loads the controller: the sweep of leftovers by label,
//     the take-back of a machine after a server restart);
//   - ⌘Q: when a machine exists, the quit waits — the server cancels the own jobs and gives the card back — up to 5 s,
//     then the app quits as before (an unconfirmed return is swept at the next start; the machine's lease is the backstop);
//   - the Mac sleeps: the card is given back at once when no job runs; it wakes: the server asks the host what is left;
//   - while own jobs run the Mac does not idle-sleep (a power-save blocker, like the Dock progress bar's).
// Hooked up by one line in main.js, right after provider-keys' attachServer:
//   require("./modules/own-gpu").attachServer(server, { origin: ORIGIN, test: TEST, log: studioLog });
const http = require("node:http");
const { app, BrowserWindow, Notification, powerMonitor, powerSaveBlocker } = require("electron");

// the card destroyed, the models' volume deleted and both confirmed before the app exits (the owner, 28.11)
const QUIT_WAIT_MS = 20000;
let server = null;
let options = { origin: "", test: false, log: () => {} };
let registered = false;
let handedOff = false;
let blocker = null;
const state = { exists: false, busy: false };
const waiting = new Map(); // event → resolve

function hold(busy) {
	if (busy && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
	else if (!busy && blocker !== null) {
		powerSaveBlocker.stop(blocker);
		blocker = null;
	}
}

function tell(event) {
	try {
		server?.postMessage({ type: "own-gpu", event });
		return true;
	} catch {
		return false;
	}
}

/** Sends `event` and waits for the server's «done», at most `ms`. */
function ask(event, ms) {
	return new Promise((resolve) => {
		const t = setTimeout(() => {
			waiting.delete(event);
			resolve(false);
		}, ms);
		waiting.set(event, () => {
			clearTimeout(t);
			waiting.delete(event);
			resolve(true);
		});
		if (!tell(event)) {
			clearTimeout(t);
			waiting.delete(event);
			resolve(false);
		}
	});
}

function post(pathname) {
	return new Promise((resolve) => {
		const req = http.request(`${options.origin}${pathname}`, { method: "POST", headers: { "X-Studio": "1", "Content-Type": "application/json", "Content-Length": 2 } }, (res) => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
		req.on("error", () => resolve(0));
		req.setTimeout(10_000, () => {
			req.destroy();
			resolve(0);
		});
		req.end("{}");
	});
}

function get(pathname) {
	return new Promise((resolve) => {
		const req = http.get(`${options.origin}${pathname}`, (res) => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
		req.on("error", () => resolve(0));
		req.setTimeout(1500, () => {
			req.destroy();
			resolve(0);
		});
	});
}

/** Once the server answers: the wake ping that loads the controller (and sweeps). */
async function pingWhenUp(target) {
	for (let i = 0; i < 180 && server === target; i++) {
		const code = await get("/api/health");
		if (code && code < 500) {
			const answer = await post("/api/own/wake");
			if (answer !== 200) options.log?.(`[own-gpu] wake answered ${answer}`);
			return;
		}
		await new Promise((r) => setTimeout(r, 1000));
	}
}

function register() {
	if (registered) return;
	registered = true;
	app.on("before-quit", (event) => {
		if (handedOff || !server || !state.exists) return;
		// the card exists: the quit waits for its return (at most 5 s), then goes on
		event.preventDefault();
		handedOff = true;
		options.log?.("[own-gpu] quit: giving the card back");
		void ask("quit", QUIT_WAIT_MS).then((ok) => {
			if (!ok) options.log?.("[own-gpu] quit: the return was not confirmed in 5 s (the sweep and the lease remain)");
			hold(false);
			app.quit();
		});
	});
	app.on("will-quit", () => hold(false));
	// a self-test's copy does not follow the real Mac's sleep (workspace.js has the same rule)
	if (!options.test) {
		powerMonitor.on("suspend", () => {
			if (state.exists) tell("sleep");
		});
		powerMonitor.on("resume", () => tell("wake"));
	}
}

/** The server was started (again). */
function attachServer(next, opts) {
	options = { ...options, ...opts };
	server = next;
	state.exists = false;
	state.busy = false;
	hold(false);
	register();
	next.on("message", (m) => {
		if (m?.type === "own-gpu-state") {
			state.exists = !!m.exists;
			state.busy = !!m.busy;
			hold(state.busy);
		} else if (m?.type === "own-gpu-remind") {
			// the card stands idle while ON (the owner, 28.11): a macOS notification when Gaziyav is in the background;
			// a click brings Gaziyav forward, the row's card has «Выключить» / «Ещё работаю»
			const front = BrowserWindow.getFocusedWindow();
			if (front || options.test || !Notification.isSupported()) return;
			try {
				const n = new Notification({ title: "Gaziyav", body: String(m.body ?? ""), silent: false });
				n.on("click", () => {
					const w = BrowserWindow.getAllWindows()[0];
					if (w) {
						if (w.isMinimized()) w.restore();
						w.show();
						w.focus();
					}
				});
				n.show();
			} catch {}
		} else if (m?.type === "own-gpu-done") waiting.get(m.event)?.();
	});
	next.on("exit", () => {
		if (server === next) {
			server = null;
			hold(false);
		}
	});
	void pingWhenUp(next);
}

/** Self-tests: what the shell believes (exists / busy) and whether the blocker is on. */
function testState() {
	return { ...state, blocking: blocker !== null, handedOff };
}

module.exports = { attachServer, testState };
