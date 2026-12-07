import { spawn } from "node:child_process";
import { MODAL_BACKEND_VERSION } from "@/ai/generation-backend";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { StudioError } from "@/studio/server/errors";
import { studioHome } from "@/studio/server/settings";
import type { ModalTokenPair } from "./connection";

interface DeployOptions {
	dayCapUsd?: number;
	onStatus?: (line: string) => void;
	existingKey?: string;
}

let deploying: { identity: string; result: Promise<{ baseUrl: string; studioKey: string }> } | null = null;

function backendDir(): string {
	const candidates = [
		process.env.MODAL_BACKEND_DIR,
		path.join(process.cwd(), "modal-backend"),
		path.join(process.cwd(), "..", "..", "modal-backend"),
		(process as unknown as { resourcesPath?: string }).resourcesPath ? path.join((process as unknown as { resourcesPath: string }).resourcesPath, "modal-backend") : undefined,
	].filter((x): x is string => !!x);
	const found = candidates.find((dir) => fs.existsSync(path.join(dir, "app.py")) && fs.existsSync(path.join(dir, "studio", "modal_app.py")));
	if (!found) throw new StudioError("The bundled Modal backend is missing. Reinstall Gaziyav.");
	return found;
}

export function pythonCandidates(): string[] {
	const resourcesPath = (process as unknown as { resourcesPath?: string }).resourcesPath;
	return [
		process.env.MODAL_PYTHON,
		resourcesPath ? path.join(resourcesPath, "modal-runtime", "bin", "python3") : undefined,
		path.join(studioHome(), "modal-runtime", "bin", "python3"),
		"/usr/bin/python3",
		"/usr/local/bin/python3",
		"/opt/homebrew/bin/python3",
		"python3",
	].filter((x): x is string => !!x);
}

async function run(command: string, args: string[], o: { env?: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number; onLine?: (line: string) => void } = {}): Promise<string> {
	return new Promise((resolve, reject) => {
		const env = {
			...process.env,
			...o.env,
			PYTHONDONTWRITEBYTECODE: "1",
			PYTHONPYCACHEPREFIX: path.join(studioHome(), "Cache", "modal-python"),
		};
		const child = spawn(command, args, { cwd: o.cwd, env, stdio: ["ignore", "pipe", "pipe"] });
		let output = "";
		let settled = false;
		const push = (chunk: unknown) => {
			const text = String(chunk);
			output = `${output}${text}`.slice(-24_000);
			for (const line of text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) o.onLine?.(line);
		};
		child.stdout.on("data", push);
		child.stderr.on("data", push);
		const timer = setTimeout(() => {
			if (settled) return;
			child.kill("SIGTERM");
			finish(new Error("timeout"));
		}, o.timeoutMs ?? 120_000);
		const finish = (error?: Error) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (error) reject(error);
			else resolve(output.trim());
		};
		child.on("error", (error) => finish(error));
		child.on("close", (code) => finish(code === 0 ? undefined : new Error(`Command failed (${code}): ${output.slice(-3000)}`)));
	});
}

async function firstPython(): Promise<string> {
	const resources = (process as unknown as { resourcesPath?: string }).resourcesPath;
	const packaged = process.env.MODAL_PYTHON || (resources && path.join(resources, "modal-runtime", "bin", "python3"));
	for (const candidate of packaged ? [packaged] : pythonCandidates()) {
		try {
			const answer = await run(candidate, ["-c", "import sys; print(sys.version_info >= (3, 10))"], { timeoutMs: 10_000 });
			if (answer.trim() === "True") return candidate;
		} catch {}
	}
	if (packaged) throw new StudioError("The bundled Modal runtime could not start. Reinstall Gaziyav and try again.");
	throw new StudioError("Python 3.10+ is needed to prepare Modal. Gaziyav could not find it on this Mac.");
}

/** The Modal CLI/SDK shipped inside the app (Resources/modal-python-packages): a first connect needs no pip download. */
function bundledModalPackages(): string | undefined {
	const resourcesPath = (process as unknown as { resourcesPath?: string }).resourcesPath;
	const candidates = [
		process.env.MODAL_PYTHON_PACKAGES,
		resourcesPath ? path.join(resourcesPath, "modal-python-packages") : undefined,
		path.join(process.cwd(), "..", "modal-python-packages"),
	].filter((dir): dir is string => !!dir);
	return candidates.find((dir) => fs.existsSync(path.join(dir, "modal", "__init__.py")) && fs.existsSync(path.join(dir, "requests", "__init__.py")));
}

async function ensureModalPackage(python: string, backend: string): Promise<string> {
	const target = path.join(studioHome(), "modal-python-packages");
	const verify = (dir: string) => run(python, ["-c", "import modal, requests; import app; print(app.app.name)"], {
		env: { ...process.env, PYTHONPATH: dir },
		cwd: backend,
		timeoutMs: 30_000,
	});
	if (process.env.MODAL_PYTHON_PACKAGES || (process as unknown as { resourcesPath?: string }).resourcesPath) {
		const bundled = bundledModalPackages();
		if (bundled) {
			try {
				await verify(bundled);
				return bundled;
			} catch { /* A packaged desktop must never fall back to a pip install on the user's Mac. */ }
		}
		throw new StudioError("The bundled Modal SDK could not load. Reinstall Gaziyav and try again.");
	}
	for (const dir of [bundledModalPackages(), target]) {
		if (!dir || !fs.existsSync(dir)) continue;
		try {
			await verify(dir);
			return dir;
		} catch {}
	}
	fs.mkdirSync(target, { recursive: true });
	await run(python, ["-m", "pip", "install", "--disable-pip-version-check", "--upgrade", "--target", target, "modal>=1.2,<2", "requests==2.32.3"], { timeoutMs: 10 * 60_000 });
	await verify(target);
	return target;
}

const redact = (text: string, secrets: string[]) => secrets.reduce((out, secret) => secret ? out.split(secret).join("•••") : out, text).slice(-1600);

type WorkspaceDiscovery =
	| { state: "new" | "legacy" }
	| { state: "ready"; baseUrl: string; studioKey: string; secretName: string };

function readDiscovery(raw: string): WorkspaceDiscovery {
	const data = JSON.parse(raw.split("\n").at(-1) ?? "") as Partial<Record<"state" | "baseUrl" | "studioKey" | "secretName", unknown>>;
	if (data.state === "new" || data.state === "legacy") return { state: data.state };
	if (data.state === "ready" && typeof data.baseUrl === "string" && /^https:\/\/[\w.-]+\.modal\.run$/.test(data.baseUrl) &&
		typeof data.studioKey === "string" && /^gz1\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(data.studioKey) &&
		(data.secretName === "gaziyav-editor" || data.secretName === "studio-secrets")) {
		return { state: "ready", baseUrl: data.baseUrl, studioKey: data.studioKey, secretName: data.secretName };
	}
	throw new Error("Modal returned incomplete pairing information.");
}

async function deploy(pair: ModalTokenPair, options: DeployOptions): Promise<{ baseUrl: string; studioKey: string }> {
	const backend = backendDir();
	const python = await firstPython();
	const packagePath = await ensureModalPackage(python, backend);
	const env: NodeJS.ProcessEnv = {
		...process.env,
		MODAL_TOKEN_ID: pair.id,
		MODAL_TOKEN_SECRET: pair.secret,
		PYTHONPATH: packagePath,
		STUDIO_DAILY_CAP_USD: String(options.dayCapUsd ?? 0.8),
		STUDIO_VERSION: MODAL_BACKEND_VERSION,
		STUDIO_IDLE_SECONDS: process.env.MODAL_IDLE_SECONDS ?? "2",
		STUDIO_ENABLE_LIPSYNC: "1",
		STUDIO_APP_NAME: "gaziyav-modal",
		STUDIO_VOLUME: "studio-data",
		STUDIO_JOBS_DICT: "gaziyav-modal-jobs",
		STUDIO_STATS_DICT: "gaziyav-modal-stats",
	};
	options.onStatus?.("Preparing your private Modal deployment");
	try {
		const discover = async () => readDiscovery(await run(python, ["-m", "studio.provision", "discover"], { cwd: backend, env, timeoutMs: 120_000 }));
		const current = await discover();
		if (current.state === "ready" && !options.existingKey) return { baseUrl: current.baseUrl, studioKey: current.studioKey };
		env.STUDIO_SECRET_NAME = current.state === "ready" ? current.secretName : current.state === "legacy" ? "studio-secrets" : "gaziyav-editor";
		if (current.state === "new") {
			await run(python, ["-m", "studio.provision", "create-secret"], { cwd: backend, env, timeoutMs: 120_000 });
		}

		await run(python, ["-m", "modal", "deploy", "app.py"], {
			env,
			cwd: backend,
			timeoutMs: 45 * 60_000,
			onLine: (line) => { if (/created|deploy|building|image|mounted/i.test(line)) options.onStatus?.("Deploying Gaziyav models on Modal"); },
		});
		// Modal may keep the previous revision visible briefly during rollout.
		for (let attempt = 0; attempt < 8; attempt++) {
			const result = await discover();
			if (result.state === "ready") {
				options.onStatus?.("Modal is connected");
				return { baseUrl: result.baseUrl, studioKey: result.studioKey };
			}
			if (attempt < 7) await new Promise(resolve => setTimeout(resolve, 1500));
		}
		throw new Error("The workspace is deploying. Retry to finish connecting.");

	} catch (error) {
		throw new StudioError(`Modal could not be prepared: ${redact((error as Error).message.replace(/gz1\.[a-f0-9]{32}\.[a-f0-9]{64}/g, "•••"), [pair.id, pair.secret])}`);
	}
}

export async function deployModalStudio(pair: ModalTokenPair, options: DeployOptions = {}) {
	const identity = crypto.createHash("sha256").update(JSON.stringify([pair.id, pair.secret])).digest("hex");
	if (deploying) {
		if (deploying.identity !== identity) throw new StudioError("A Modal deployment is already in progress. Try again when it finishes.");
		return deploying.result;
	}
	const result = deploy(pair, options).finally(() => { deploying = null; });
	deploying = { identity, result };
	return result;
}

/** Verify access with an application list. This does not start or change a deployment. */
export async function verifyModalCredentials(pair: ModalTokenPair): Promise<void> {
	const backend = backendDir();
	const python = await firstPython();
	const packages = await ensureModalPackage(python, backend);
	try {
		await run(python, ["-m", "modal", "app", "list", "--json", "--limit", "1"], {
			cwd: backend,
			env: { NODE_ENV: process.env.NODE_ENV, MODAL_TOKEN_ID: pair.id, MODAL_TOKEN_SECRET: pair.secret, PYTHONPATH: packages },
			timeoutMs: 20_000,
		});
	} catch {
		throw new StudioError("Modal could not verify the replacement tokens. Check both tokens and try again.");
	}
}

export async function modalWorkspaceBilling(pair: ModalTokenPair): Promise<{ metered: number; billed: number }> {
	const backend = backendDir();
	const python = await firstPython();
	const packages = await ensureModalPackage(python, backend);
	const script = [
		"import json, modal",
		"summary = modal.Workspace.from_context().billing.summary()",
		"print(json.dumps({'metered': float(summary.metered_cost), 'billed': float(summary.billed_cost)}))",
	].join("\n");
	try {
		const output = await run(python, ["-c", script], {
			cwd: backend,
			env: { NODE_ENV: process.env.NODE_ENV, MODAL_TOKEN_ID: pair.id, MODAL_TOKEN_SECRET: pair.secret, PYTHONPATH: packages },
			timeoutMs: 25_000,
		});
		const figures = JSON.parse(output.split("\n").at(-1) ?? "") as { metered: unknown; billed: unknown };
		if (typeof figures.metered !== "number" || typeof figures.billed !== "number" ||
			!Number.isFinite(figures.metered) || !Number.isFinite(figures.billed)) throw new Error("Unusable billing figures");
		return { metered: figures.metered, billed: figures.billed };
	} catch {
		throw new StudioError("Workspace billing is unavailable through this Modal token. Open Modal billing.");
	}
}
