// Modal and search/stock keys: sealed by the Mac app, handed to the server as messages, never in its environment,
// never in clear files and never exposed to the page. The page only sets or clears a key through the `gz:` channels.
// Hooked up by one line in main.js, right after vpn.attachServer?.(server):
//   require("./modules/provider-keys").attachServer(server, { fromApp, test: TEST });
const fs = require("node:fs");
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

const keyFile = (id) => path.join(app.getPath("userData"), `${PROVIDERS[id].file}${options.test ? ".test.txt" : ".bin"}`);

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

function send(id) {
	try {
		server?.postMessage({ type: "provider-key", provider: id, key: read(id) ?? "" });
	} catch {}
}

function register() {
	if (registered) return;
	registered = true;
	ipcMain.handle("gz:keys:set", (event, id, value) => {
		if (!options.fromApp(event) || !PROVIDERS[id]) return { ok: false, error: "Refused" };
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
		if (!options.fromApp(event) || !PROVIDERS[id]) return { ok: false };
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
		if (m?.type === "provider-key-request" && PROVIDERS[m.provider]) send(m.provider);
	});
	for (const id of Object.keys(PROVIDERS)) send(id);
}

module.exports = { attachServer };
