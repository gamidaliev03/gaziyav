import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MODAL_BACKEND_VERSION } from "../../ai/generation-backend";
import { pythonCandidates, verifyModalCredentials } from "../manager";

test("managed deployments advertise the revision shipped with the Modal backend", () => {
	const backend = fs.readFileSync(new URL("../../../../../modal-studio/studio/modal_app.py", import.meta.url), "utf8");
	const version = backend.match(/^RELEASE_VERSION = os\.environ\.get\("STUDIO_VERSION", "([\d.]+)"\)/m)?.[1];
	expect(version).toBe(MODAL_BACKEND_VERSION);
});

test("the packaged Modal runtime is preferred before any system Python", () => {
	const previousResources = Object.getOwnPropertyDescriptor(process, "resourcesPath");
	const previousPython = process.env.MODAL_PYTHON;
	delete process.env.MODAL_PYTHON;
	Object.defineProperty(process, "resourcesPath", { value: "/tmp/Gaziyav Resources", configurable: true });
	try {
		const candidates = pythonCandidates();
		expect(candidates[0]).toBe(path.join("/tmp/Gaziyav Resources", "modal-runtime", "bin", "python3"));
		expect(candidates).toContain("/usr/bin/python3");
	} finally {
		if (previousResources) Object.defineProperty(process, "resourcesPath", previousResources);
		else delete (process as unknown as { resourcesPath?: string }).resourcesPath;
		if (previousPython === undefined) delete process.env.MODAL_PYTHON;
		else process.env.MODAL_PYTHON = previousPython;
	}
});

test("replacement verification only lists apps and gives an error without exposing either token", async () => {
	const app = fs.mkdtempSync(path.join(os.tmpdir(), "modal-token-verify-"));
	const names = ["MODAL_BACKEND_DIR", "MODAL_PYTHON", "MODAL_PYTHON_PACKAGES"];
	const saved = names.map((name) => [name, process.env[name]] as const);
	try {
		for (const dir of ["studio", "modal", "requests"]) fs.mkdirSync(path.join(app, dir));
		for (const file of ["app.py", "studio/modal_app.py", "modal/__init__.py", "requests/__init__.py"]) fs.writeFileSync(path.join(app, file), "");
		const shim = path.join(app, "python");
		fs.writeFileSync(shim, [
			"#!/bin/sh",
			'case "$*" in',
			'  *sys.version_info*) echo True ;;',
			'  *"import modal, requests"*) echo gaziyav-modal ;;',
			'  "-m modal app list --json --limit 1")',
			'    [ "$MODAL_TOKEN_ID" = "good-test-id" ] && [ "$MODAL_TOKEN_SECRET" = "good-test-secret" ] && exit 0',
			'    echo "$MODAL_TOKEN_ID $MODAL_TOKEN_SECRET"; exit 1 ;;',
			'  *) exit 81 ;;',
			'esac',
		].join("\n"), { mode: 0o700 });
		process.env.MODAL_BACKEND_DIR = app;
		process.env.MODAL_PYTHON_PACKAGES = app;
		process.env.MODAL_PYTHON = shim;
		await verifyModalCredentials({ id: "good-test-id", secret: "good-test-secret" });
		await expect(verifyModalCredentials({ id: "bad-test-id", secret: "bad-test-secret" })).rejects.toThrow(/^Modal could not verify the replacement tokens\. Check both tokens and try again\.$/);
	} finally {
		for (const [name, old] of saved) {
			if (old === undefined) delete process.env[name];
			else process.env[name] = old;
		}
		fs.rmSync(app, { recursive: true, force: true });
	}
});
