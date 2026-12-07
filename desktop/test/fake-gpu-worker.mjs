// The REAL own-card worker (gaziyav-gpu-worker, docs/OWN-GPU.md §9) in its --fake mode on this Mac, for tests:
// the same TLS server, handshake, lease, dead-man clock, files and jobs as on a rented card; no GPU, no ComfyUI; the
// models answer with small canned PNG / MP4 / WAV files after a short delay; the machine «returns itself» by POSTing
// GZ_FAKE_DESTROY_URL and exiting.
//
//   import { startFakeGpuWorker } from "./fake-gpu-worker.mjs";
//   const w = await startFakeGpuWorker({ env: { GZ_FAKE_DESTROY_URL }, port: 0 });
//   w.address  → "https://127.0.0.1:<port>"   w.port, w.host, w.token (GZ_TOKEN, made here unless env has one)
//   await w.close()  (alias w.stop())
//
// With env.GZ_BUNDLE_SHA256 (what fake-vast.mjs passes from the app's create call) it starts bootstrap.py, exactly as a
// host does: the app must then PUT /bundle its worker.tgz, and the bootstrap hands over to it. Without it, the worker
// itself starts (worker.main --fake) and answers /v1/* at once.
// Needs python3 ≥ 3.9 from the system (macOS: /usr/bin/python3 of the Command Line Tools is 3.9; GZ_PYTHON picks
// another). On a Mac without it this throws «python3 3.9+ is needed …» before anything starts; nothing is installed.
// `mode` from fake-vast.mjs: readyMs / jobMs / packMs set the fake delays; a fault knob (wrongMac, dropPut, dropOut,
// noReady, destroy, oom) hands the instance to fake-vast's own stand-in, since the real worker injects no faults.
// startFakeMyMachine(): the same worker as «My machine» (§14.2), with its invite line.
// CLI: node fake-gpu-worker.mjs   → prints {address, token} and runs until Ctrl-C.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER_DIR = process.env.GZ_WORKER_DIR || path.resolve(HERE, "..", "..", "gaziyav-gpu-worker");
export const realWorkerAvailable = () => fs.existsSync(path.join(WORKER_DIR, "bootstrap.py"));

const FAULTS = ["wrongMac", "dropPut", "dropOut", "noReady", "destroy", "oom"];

/** bootstrap.py runs only for the app's real bundle (its hash in worker-bundle.json); a test's dummy bytes go to the worker itself, which checks the hash too. */
function realBundleSha() {
	try {
		return JSON.parse(fs.readFileSync(process.env.GZ_WORKER_MANIFEST || path.resolve(HERE, "..", "..", "apps", "web", "public", "own-gpu", "worker-bundle.json"), "utf8")).sha256;
	} catch {
		return "";
	}
}

function python() {
	const py = process.env.GZ_PYTHON || "python3";
	try {
		const out = execFileSync(py, ["-c", "import sys;print(int(sys.version_info>=(3,9)))"], { encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "ignore"] }).trim();
		if (out === "1") return py;
	} catch {}
	throw new Error(`python3 3.9+ is needed for the fake own-card worker (tried «${py}»; set GZ_PYTHON to another)`);
}

/** @returns {Promise<{host: string, port: number, address: string, token: string, home: string, proc: import("node:child_process").ChildProcess, close: () => Promise<void>, stop: () => Promise<void>}>} */
export async function startFakeGpuWorker({ env = {}, port = 0, mode = {}, timeoutMs = 30_000 } = {}) {
	// fault injection (a wrong handshake, a cut upload…) is the stand-in's job, not the real worker's
	if (FAULTS.some((k) => mode?.[k] !== undefined && mode?.[k] !== false && mode?.[k] !== 0)) {
		const { startMiniWorker } = await import("./fake-vast.mjs");
		return startMiniWorker({ env, port, mode });
	}
	const py = python();
	if (!realWorkerAvailable()) throw new Error(`the worker is not at ${WORKER_DIR} (GZ_WORKER_DIR)`);
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-fake-worker-"));
	const token = env.GZ_TOKEN || crypto.randomBytes(32).toString("hex");
	const boot = Boolean(env.GZ_BUNDLE_SHA256) && (env.GZ_FAKE_BOOTSTRAP === "1" || env.GZ_BUNDLE_SHA256 === realBundleSha());
	const childEnv = { ...process.env };
	for (const k of Object.keys(childEnv)) if (k.startsWith("GZ_") || k.startsWith("CONTAINER_")) delete childEnv[k];
	const knobs = {};
	if (mode?.readyMs !== undefined) knobs.GZ_FAKE_BOOT = String(Number(mode.readyMs) / 1000);
	if (mode?.jobMs !== undefined) Object.assign(knobs, { GZ_FAKE_MIN: String(Number(mode.jobMs) / 1000), GZ_FAKE_MAX: String(Number(mode.jobMs) / 1000) });
	if (mode?.packMs !== undefined) knobs.GZ_FAKE_PACK_SPEED = String(Math.max(0.01, 1000 / Math.max(1, Number(mode.packMs))));
	// what the app asks of the worker, one JSON line per job (worker/jobs.py writes it in fake mode): the tests read it
	const jobsLog = path.join(home, "jobs.ndjson");
	Object.assign(childEnv, { GZ_FAKE_BOOT: "0.5", GZ_FAKE_SPEED: "0.02", GZ_FAKE_MIN: "0.8", GZ_FAKE_MAX: "4", GZ_FAKE_PACK_SPEED: "4", GZ_FAKE_JOBS_LOG: jobsLog }, knobs, env, {
		GZ_TOKEN: token,
		GZ_BUNDLE_SHA256: env.GZ_BUNDLE_SHA256 || "0".repeat(64),
		PYTHONDONTWRITEBYTECODE: "1",
	});
	const args = boot
		? [path.join(WORKER_DIR, "bootstrap.py"), "--fake", "--port", String(port), "--home", home]
		: ["-m", "worker.main", "--fake", "--port", String(port), "--home", home];
	const proc = spawn(py, args, { cwd: boot ? home : WORKER_DIR, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
	let errText = "";
	proc.stderr.on("data", (b) => {
		errText = (errText + b.toString("utf8")).slice(-4000);
		if (process.env.GZ_FAKE_WORKER_LOG) process.stderr.write(b);
	});
	const listen = await new Promise((resolve, reject) => {
		let out = "";
		const timer = setTimeout(() => reject(new Error(`the fake worker did not start: ${errText.slice(-500)}`)), timeoutMs);
		proc.stdout.on("data", (b) => {
			out += b.toString("utf8");
			const m = /GZ_LISTEN (\d+)/.exec(out);
			if (m) {
				clearTimeout(timer);
				resolve(Number(m[1]));
			}
		});
		proc.once("exit", (code) => {
			clearTimeout(timer);
			reject(new Error(`the fake worker ended (${code}): ${errText.slice(-500)}`));
		});
	});
	proc.stdout.resume();
	let closed = false;
	const close = async () => {
		if (closed) return;
		closed = true;
		if (proc.exitCode === null && proc.signalCode === null) {
			const gone = new Promise((r) => proc.once("exit", r));
			proc.kill("SIGTERM");
			const t = setTimeout(() => proc.kill("SIGKILL"), 3000);
			await gone;
			clearTimeout(t);
		}
		fs.rmSync(home, { recursive: true, force: true });
	};
	// the same shape as fake-vast's small stand-in (state.jobs: id → {model, input}), read from the worker's own log
	const state = {
		get jobs() {
			const rows = new Map();
			try {
				for (const line of fs.readFileSync(jobsLog, "utf8").split("\n")) if (line.trim()) { const j = JSON.parse(line); rows.set(j.id, j); }
			} catch {}
			return rows;
		},
	};
	return { host: "127.0.0.1", port: listen, address: `https://127.0.0.1:${listen}`, token, home, proc, close, stop: close, state };
}

/**
 * «My machine» (docs/OWN-GPU.md §14.2) on this Mac: the real worker started as on a PC by run-my-machine.sh
 * (`--fake --my-machine`: no bundle, no clock, nothing destroyed), its invite line read from its own output
 * («GZ_INVITE …», 127.0.0.1 first). Without a Python 3.9+ here, fake-vast's stand-in in its myMachine mode.
 * @returns {Promise<{invite: string, port: number, close: () => Promise<void>, stop: () => Promise<void>}>}
 */
export async function startFakeMyMachine({ mode = {}, timeoutMs = 30_000 } = {}) {
	let py;
	try {
		if (!realWorkerAvailable()) throw new Error("the own-card worker source is unavailable");
		py = python();
	} catch {
		const { startMiniWorker } = await import("./fake-vast.mjs");
		const w = await startMiniWorker({ env: { GZ_TOKEN: crypto.randomBytes(32).toString("hex") }, mode: { ...mode, myMachine: true } });
		return { ...w, stop: w.close };
	}
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-fake-my-"));
	const childEnv = { ...process.env };
	for (const k of Object.keys(childEnv)) if (k.startsWith("GZ_") || k.startsWith("CONTAINER_")) delete childEnv[k];
	Object.assign(childEnv, { GZ_FAKE_BOOT: "0.5", GZ_FAKE_SPEED: "0.02", GZ_FAKE_MIN: "0.8", GZ_FAKE_MAX: "3", GZ_FAKE_PACK_SPEED: "4", GZ_PUBLIC_HOST: "127.0.0.1", GZ_MY_MACHINE: "1", PYTHONDONTWRITEBYTECODE: "1" });
	if (mode?.jobMs !== undefined) Object.assign(childEnv, { GZ_FAKE_MIN: String(Number(mode.jobMs) / 1000), GZ_FAKE_MAX: String(Number(mode.jobMs) / 1000) });
	const proc = spawn(py, ["-m", "worker.main", "--fake", "--my-machine", "--port", "0", "--home", home], { cwd: WORKER_DIR, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
	let errText = "";
	proc.stderr.on("data", (b) => {
		errText = (errText + b.toString("utf8")).slice(-4000);
		if (process.env.GZ_FAKE_WORKER_LOG) process.stderr.write(b);
	});
	const got = await new Promise((resolve, reject) => {
		let out = "";
		const timer = setTimeout(() => reject(new Error(`the fake My machine did not start: ${errText.slice(-500)}`)), timeoutMs);
		proc.stdout.on("data", (b) => {
			out += b.toString("utf8");
			const m = /GZ_INVITE (\S+)/.exec(out);
			const l = /GZ_LISTEN (\d+)/.exec(out);
			if (m && l) {
				clearTimeout(timer);
				resolve({ invite: m[1], port: Number(l[1]) });
			}
		});
		proc.once("exit", (code) => {
			clearTimeout(timer);
			reject(new Error(`the fake My machine ended (${code}): ${errText.slice(-500)}`));
		});
	});
	proc.stdout.resume();
	let closed = false;
	const close = async () => {
		if (closed) return;
		closed = true;
		if (proc.exitCode === null && proc.signalCode === null) {
			const gone = new Promise((r) => proc.once("exit", r));
			proc.kill("SIGTERM");
			const t = setTimeout(() => proc.kill("SIGKILL"), 3000);
			await gone;
			clearTimeout(t);
		}
		fs.rmSync(home, { recursive: true, force: true });
	};
	return { ...got, proc, close, stop: close };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const w = await startFakeGpuWorker({});
	console.log(JSON.stringify({ address: w.address, token: w.token }));
	process.on("SIGINT", () => w.close().then(() => process.exit(0)));
}
