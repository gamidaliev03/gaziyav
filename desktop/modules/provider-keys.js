// Modal and search/stock keys: sealed by the Mac app, handed to the server as messages, never in its environment,
// never in clear files and never exposed to the page. The page only sets or clears a key through the `gz:` channels.
// Hooked up by one line in main.js, right after vpn.attachServer?.(server):
//   require("./modules/provider-keys").attachServer(server, { fromApp, test: TEST });
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { app, ipcMain, safeStorage } = require("electron");
const sealed = require("./seal").make({ userData: () => app.getPath("userData"), test: false, safeStorage });

// Media and search/stock credentials. Modal saves two independent tokens.
const PROVIDERS = { pexels: { file: "pexels-key", name: "Pexels" }, pixabay: { file: "pixabay-key", name: "Pixabay" } };
Object.assign(PROVIDERS, {
	"modal-token-id": { file: "modal-token-id", name: "Modal token ID", min: 8 },
	"modal-token-secret": { file: "modal-token-secret", name: "Modal token secret", min: 8 },
	wavespeed: { file: "wavespeed-key", name: "WaveSpeed", min: 8 },
	brave: { file: "brave-key", name: "Brave Search", min: 8 },
	tavily: { file: "tavily-key", name: "Tavily", min: 8 },
	keenable: { file: "keenable-key", name: "Keenable", min: 8 },
	// Optional author-gated weights only; never a second mandatory connection.
	huggingface: { file: "hf-key", name: "Hugging Face", min: 8 },
});

let server = null;
let options = { fromApp: () => false, test: false };
let registered = false;

const hasProvider = (id) => typeof id === "string" && Object.hasOwn(PROVIDERS, id);
const keyFile = (id) => {
	if (!hasProvider(id)) throw new Error("Unknown provider");
	return path.join(app.getPath("userData"), `${PROVIDERS[id].file}${options.test ? ".test.txt" : ".bin"}`);
};

// Sealed with modules/seal.js (not the Mac's Keychain): no password prompt on launch, and the keys survive updates.
function read(id) {
	try {
		const file = keyFile(id);
		if (options.test) return fs.readFileSync(file).toString("utf8").trim() || null;
		return sealed.read(file);
	} catch {
		return null;
	}
}

const pairingFile = () => path.join(app.getPath("userData"), options.test ? "modal-pairing.test.bin" : "modal-pairing.bin");
const MAX_DAILY_LIMIT_CENTS = 100_000_000;
const validDailyLimit = (value) => {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || Object.is(value, -0)) return false;
	if (value === 0) return true;
	if (value < 0.01) return false;
	const cents = Math.round(value * 100);
	return Number.isSafeInteger(cents) && cents >= 1 && cents <= MAX_DAILY_LIMIT_CENTS && cents / 100 === value;
};
const parseDailyLimit = (value) => {
	if (typeof value === "object" && value !== null && !Array.isArray(value) && value.unlimited === true) return 0;
	return validDailyLimit(value) ? value : null;
};

function pairingData() {
	const file = pairingFile();
	if (!fs.existsSync(file)) return null;
	const data = sealed.read(file);
	if (!data) throw new Error("The local key store cannot be read.");
	return data;
}

function send(id) {
	try {
		server?.postMessage({ type: "provider-key", provider: id, key: (id === "modal-pairing" ? pairingData() : read(id)) ?? "" });
	} catch {}
}

function register() {
	if (registered) return;
	registered = true;
	ipcMain.handle("gz:modal:stage", (event, id, secret, dailyLimit) => {
		const normalizedLimit = parseDailyLimit(dailyLimit);
		if (!options.fromApp(event) || ![id, secret].every(value => typeof value === "string" && /^\S{8,400}$/.test(value)) || normalizedLimit === null) return { ok: false };
		const store = JSON.parse(pairingData() ?? '{"pairs":{}}');
		const pending = randomUUID();
		store.pairs[pending] = { id, secret, dailyLimit: normalizedLimit };
		store.pending = pending;
		sealed.write(pairingFile(), JSON.stringify(store));
		send("modal-pairing");
		return { ok: true, pending };
	});
	ipcMain.handle("gz:modal:stage-limit", (event, pending, dailyLimit) => {
		const normalizedLimit = parseDailyLimit(dailyLimit);
		if (!options.fromApp(event) || typeof pending !== "string" || normalizedLimit === null) return { ok: false };
		const store = JSON.parse(pairingData() ?? '{"pairs":{}}');
		if (store.pending !== pending || !Object.hasOwn(store.pairs, pending)) return { ok: false };
		store.pairs[pending].dailyLimit = normalizedLimit;
		sealed.write(pairingFile(), JSON.stringify(store));
		send("modal-pairing");
		return { ok: true };
	});
	ipcMain.handle("gz:modal:clear", (event) => {
		if (!options.fromApp(event)) return { ok: false };
		fs.rmSync(pairingFile(), { force: true });
		send("modal-pairing");
		return { ok: true };
	});
	ipcMain.handle("gz:keys:set", (event, id, value) => {
		if (!options.fromApp(event) || !hasProvider(id)) return { ok: false, error: "Refused" };
		const key = String(value ?? "").trim().replace(/^Bearer\s+/i, "");
		if (!key || /\s/.test(key) || key.length < (PROVIDERS[id].min ?? 16) || key.length > 400) return { ok: false, error: `That doesn't look like a whole ${PROVIDERS[id].name} key. Copy it again.` };
		try {
			if (options.test) fs.writeFileSync(keyFile(id), key, { mode: 0o600 });
			else sealed.write(keyFile(id), key);
			fs.chmodSync(keyFile(id), 0o600);
		} catch (error) {
			return { ok: false, error: `The key couldn't be saved: ${String(error?.message ?? error)}` };
		}
		send(id);
		return { ok: true };
	});
	ipcMain.handle("gz:keys:clear", (event, id) => {
		if (!options.fromApp(event) || !hasProvider(id)) return { ok: false };
		fs.rmSync(keyFile(id), { force: true });
		send(id);
		return { ok: true };
	});
}

/** The server was started (again): it gets the keys now and whenever it asks. */
function attachServer(next, opts) {
	options = { ...options, ...opts };
	server = next;
	register();
	next.on("message", (m) => {
		if (m?.type === "modal-pair-promoted" && typeof m.pending === "string") {
			try {
				const store = JSON.parse(pairingData() ?? "{}");
				if (store.pending === m.pending && store.pairs && Object.hasOwn(store.pairs, m.pending)) {
					store.pairs = { [m.pending]: store.pairs[m.pending] };
					delete store.pending;
					sealed.write(pairingFile(), JSON.stringify(store));
					for (const id of ["modal-token-id", "modal-token-secret"]) {
						fs.rmSync(keyFile(id), { force: true });
						send(id);
					}
					send("modal-pairing");
				}
			} catch { /* The committed pointer already selects the correct pair. */ }
		}
		if (m?.type === "provider-key-request" && (hasProvider(m.provider) || m.provider === "modal-pairing")) send(m.provider);
	});
	for (const id of [...Object.keys(PROVIDERS), "modal-pairing"]) send(id);
}

module.exports = { attachServer, validDailyLimit, parseDailyLimit };
