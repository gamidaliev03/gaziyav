const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createCloseGuard } = require("../modules/close-guard");
const root = path.resolve(__dirname, "../..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

async function drain() {
	for (let i = 0; i < 80; i++) await Promise.resolve();
}

function deferred() {
	let resolve, reject;
	const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
	return { promise, resolve, reject };
}

function clock() {
	let now = 100_000;
	let next = 0;
	const tasks = new Map();
	const timers = {
		setTimeout(callback, ms = 0) {
			const id = ++next;
			tasks.set(id, { at: now + ms, callback });
			return id;
		},
		clearTimeout(id) { tasks.delete(id); },
	};
	return {
		...timers,
		Date: class extends Date { static now() { return now; } },
		get now() { return now; },
		get pending() { return tasks.size; },
		async tick(ms) {
			const end = now + ms;
			for (;;) {
				const due = [...tasks].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
				if (!due) break;
				tasks.delete(due[0]);
				now = due[1].at;
				due[1].callback();
				await drain();
			}
			now = end;
			await drain();
		},
	};
}

function event() {
	return { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
}

function between(source, first, last) {
	const start = source.indexOf(first);
	assert.notEqual(start, -1, "source anchor: " + first);
	const end = source.indexOf(last, start);
	assert.notEqual(end, -1, "source anchor: " + last);
	return source.slice(start, end);
}

// Executes the production close/navigation/quit bindings, with Electron replaced
// by event emitters. No native process, window, file persistence, or network.
function mainFixture({ save = async () => true, choose = async () => 0, cancelJobs = async () => ({}), renderer, source = read("desktop/main.js"), timers = clock(), navigate = true, crashed = false, guardFactory = createCloseGuard } = {}) {
	const win = new EventEmitter();
	const wc = new EventEmitter();
	const app = new EventEmitter();
	let destroyed = false;
	let terminated = false;
	const calls = { save: 0, dialogs: [], cancel: 0, close: 0, quit: 0, beforeUnload: 0 };
	const context = vm.createContext({
		win, wc, app, serverReady: true, quitting: false, boundsTimer: undefined,
		clearTimeout: timers.clearTimeout, setTimeout: timers.setTimeout,
		ORIGIN: "http://synthetic.invalid", AbortSignal: { timeout: () => undefined },
		rememberBounds() {}, studioLog() {}, L: (text) => text,
		isInternal: (url) => url.startsWith("http://synthetic.invalid/"),
		createCloseGuard: (options) => guardFactory({ ...options, timers }),
		dialog: { async showMessageBox(_win, options) { calls.dialogs.push(options); return { response: await choose(options) }; } },
		fetch: async () => { calls.cancel++; return cancelJobs(); },
	});
	wc.isCrashed = () => crashed;
	wc.executeJavaScript = (script) => {
		calls.save++;
		return renderer ? renderer.execute(script) : save();
	};
	win.isDestroyed = () => destroyed;
	win.close = () => {
		calls.close++;
		const close = event();
		win.emit("close", close);
		if (close.defaultPrevented || destroyed) return;
		const unload = event();
		if (renderer) {
			calls.beforeUnload++;
			renderer.beforeUnload(unload);
		}
		if (unload.defaultPrevented) {
			const prevented = event();
			wc.emit("will-prevent-unload", prevented);
			if (!prevented.defaultPrevented) return;
		}
		renderer?.pageHide();
		destroyed = true;
		win.emit("closed");
	};
	app.quit = () => {
		calls.quit++;
		const quitting = event();
		app.emit("before-quit", quitting);
		if (quitting.defaultPrevented) return;
		win.close();
		if (destroyed) terminated = true;
	};
	const modern = source.includes("const closeGuard = createCloseGuard(");
	if (modern) {
		vm.runInContext(between(source, "\tlet editorNavigationStarted = false;", "\n\twatchFreezes(win);"), context);
		vm.runInContext(between(source, "\tconst closeGuard = createCloseGuard(", "\n\n\t// in Safari/Chrome"), context);
	} else {
		vm.runInContext(between(source, "\tlet closeState = \"open\";", "\n\n\t// in Safari/Chrome"), context);
	}
	vm.runInContext(between(source, "app.on(\"before-quit\"", "\n\napp.on(\"will-quit\""), context);
	const navigation = (url = "http://synthetic.invalid/editor/synthetic", isMainFrame = true, legacy = false) => {
		wc.emit("did-start-navigation", legacy ? {} : { url, isMainFrame }, url, false, isMainFrame);
	};
	if (navigate) navigation();
	return {
		win, wc, app, calls, context, timers, navigation,
		get destroyed() { return destroyed; },
		get terminated() { return terminated; },
		get quitting() { return context.quitting; },
		destroy() { destroyed = true; win.emit("closed"); },
	};
}

let ts;
function evaluateTs(source, context, filename) {
	ts ??= require("../../apps/web/node_modules/typescript");
	const result = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
	return vm.runInContext(result.outputText, context, { filename });
}

function loadTs(file, globals, dependencies) {
	const exports = {};
	const context = vm.createContext({ ...globals, exports, module: { exports }, require(name) {
		assert.ok(name in dependencies, "unexpected fixture import " + name);
		return dependencies[name];
	} });
	evaluateTs(read(file), context, file);
	return exports;
}

// Real SaveManager, recovery receipt/mirror code, native beforeClose callback,
// and desktop beforeunload/pagehide callbacks. Only persistence boundaries and
// the minimum editor project interface are deterministic synthetic fixtures.
function rendererFixture({ timers = clock(), mode = "failure", localWorks = false, backupWorks = true } = {}) {
	const local = new Map();
	const logs = [];
	const calls = { diskWrites: 0, mirror: 0, backup: 0 };
	const current = { metadata: { id: "close-regression-only", name: "UNSAVED_NEW_CUT" }, scenes: [{ id: "scene", tracks: [{ id: "track", elements: [{ id: "edit" }] }] }] };
	let disk = { metadata: { ...current.metadata, name: "OLDER_SAVED_CUT" } };
	const pendingSave = deferred();
	const globals = {
		Date: timers.Date, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
		console: { error: (...args) => logs.push(args.map(String).join(" ")), warn() {}, log() {} },
		window: { studioApp: {} }, TextEncoder,
		localStorage: {
			getItem: (key) => local.get(key) ?? null,
			setItem: (key, value) => { if (!localWorks) throw new Error("synthetic quota failure"); local.set(key, value); },
			removeItem: (key) => local.delete(key),
		},
		fetch: async () => { calls.mirror++; return { ok: false, status: 503 }; },
	};
	const recovery = loadTs("apps/web/src/services/storage/recovery.ts", globals, { "./indexeddb-adapter": { IndexedDBAdapter: class {} } });
	const { SaveManager } = loadTs("apps/web/src/core/managers/save-manager.ts", globals, { "@/nodes/store": { useNodesStore: { getState: () => ({ projectId: null }) } } });
	const editor = {
		project: {
			getActiveOrNull: () => current,
			getSessionRevision: () => 1,
			getIsLoading: () => false,
			getMigrationState: () => ({ isMigrating: false }),
			discardIfEmpty: async () => false,
			refreshCard: async () => {},
			writeRecoveryJournalNow: ({ reason }) => recovery.writeRecoveryJournal({ serialized: current, reason }),
			saveCurrentProject: async () => {
				calls.diskWrites++;
				if (mode === "hung") await pendingSave.promise;
				if (mode === "failure") {
					recovery.writeRecoveryJournalWithReceipt({ serialized: current, reason: "save-failed" });
					throw new Error("synthetic disk write failure");
				}
				disk = structuredClone(current);
			},
		},
	};
	editor.save = new SaveManager({ editor });
	editor.save.markDirty();
	const context = vm.createContext({
		...globals, editor,
		flushPendingDiskCopies: async () => { calls.backup++; return backupWorks; },
		flushPendingDiskCopy: async () => { calls.backup++; return backupWorks; },
	});
	const native = read("apps/web/src/components/editor/native-bridge.tsx");
	evaluateTs(between(native, "const beforeClose = async () => {", "\n\t\tw.__studioBeforeClose = beforeClose;") + "\nglobalThis.beforeClose = beforeClose;", context, "actual-before-close.ts");
	context.window.__studioBeforeClose = context.beforeClose;
	const provider = read("apps/web/src/components/providers/editor-provider.tsx");
	evaluateTs(between(provider, 'const isDesktopApp = "studioApp" in window;', '\n\t\twindow.addEventListener("beforeunload"') +
		"\nglobalThis.beforeUnload = handleBeforeUnload; globalThis.pageHide = handlePageHide;", context, "actual-unload.ts");
	let result = "pending";
	return {
		editor, timers, calls, logs, pendingSave,
		get mode() { return mode; }, set mode(value) { mode = value; },
		execute(script) {
			return Promise.resolve(vm.runInContext(script, context)).then((value) => { result = value; return value; });
		},
		beforeUnload: context.beforeUnload, pageHide: context.pageHide,
		snapshot() {
			return {
				callbackResult: result, dirty: editor.save.getIsDirty(), disk: disk.metadata.name,
				localRecovery: local.size > 0,
				mirrorAcknowledged: recovery.getRecoveryJournalState(current.metadata.id).acknowledgedMirrorAt > 0,
				...calls,
			};
		},
	};
}

module.exports = { root, read, drain, deferred, clock, event, mainFixture, rendererFixture };
