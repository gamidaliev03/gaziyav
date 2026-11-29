// «My machine» end to end on this Mac, real sockets (docs/OWN-GPU.md §14.2): the REAL worker started as on a PC
// (gaziyav-gpu-worker, `--fake --my-machine`, through GaziyavShell/test/fake-gpu-worker.mjs; its stand-in in fake-vast.mjs
// when this Mac has no Python 3.9+), its invite line pasted into the manual host, the pinned road, the controller:
// a picture made there, nothing rented, nothing billed, and the computer still running after the app let go of it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFakeMyMachine } from "../../../../../../GaziyavShell/test/fake-gpu-worker.mjs";
import { HostBook } from "../host/hostbook";
import { parseInvite } from "../host/invite";
import { ManualHost } from "../host/manual";
import { hello, send, sendJson } from "../transport/client";
import { download, upload } from "../transport/files";
import { realClock } from "./clock";
import { Controller, DEFAULT_PREFS, type Road } from "./controller";
import { G } from "./guards";
import { Ledger } from "./ledger";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-my-loop-"));
const np = () => null;
const road: Road = {
	hello: (a, t, o) => hello(a, t, { ...o, proxy: np }),
	json: (l, m, p, b, o) => sendJson(l, m, p, b, { ...o, proxy: np }),
	send: (l, m, p, o) => send(l, m, p, { ...o, proxy: np }),
	upload: (l, f, s, o) => upload(l, f, s, { ...o, proxy: np }),
	download: (l, j, n, d, o) => download(l, j, n, d, { ...o, proxy: np }),
};

let pc: Awaited<ReturnType<typeof startFakeMyMachine>>;
const saved = { ...G };
beforeAll(async () => {
	Object.assign(G, { pollHostMs: 150, pollHealthMs: 100, leaseEveryMs: 400 });
	pc = await startFakeMyMachine({ mode: { jobMs: 400 } });
});
afterAll(async () => {
	Object.assign(G, saved);
	await pc?.close();
	fs.rmSync(dir, { recursive: true, force: true });
});

describe("My machine on the real worker", () => {
	test("a picture made there; $0; no bundle; the computer keeps running after the app lets go", async () => {
		const invite = parseInvite(pc.invite);
		expect(invite?.addrs[0]).toEqual({ host: "127.0.0.1", port: pc.port });
		const host = new ManualHost({ invite: () => invite });
		const ledger = new Ledger(path.join(dir, "l.json"));
		const c = new Controller({ host, ledger, book: new HostBook(null), clock: realClock, road, bundle: () => ({ file: "/nonexistent", sha256: "0".repeat(64), image: "", boot: "" }), prefs: () => DEFAULT_PREFS });
		await c.ensureMachine({ model: "own/z-image-turbo", cls: "fast", packs: ["z-image-turbo"], downloadGb: 12 });
		expect(c.phase).toBe("ready");
		expect(c.view().usdHour).toBe(0);
		expect(c.view().card).toBeTruthy();
		const job = (await (await c.own("/v1/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "own/z-image-turbo", input: { prompt: "a lighthouse at dusk" }, key: "my-1" }) })).json()) as { id: string };
		c.jobStarted(job.id);
		let out = "";
		try {
			for (let i = 0; i < 200; i++) {
				const s = (await (await c.own(`/v1/jobs/${job.id}`)).json()) as { status: string; outputs?: Array<{ n: number; sha256: string }> };
				if (s.status === "done") {
					out = path.join(dir, "made.png");
					await c.fetchResult(job.id, s.outputs?.[0]?.n ?? 0, out, { expect: s.outputs?.[0]?.sha256 });
					break;
				}
				if (s.status === "failed") throw new Error("the job failed");
				await new Promise((r) => setTimeout(r, 100));
			}
		} finally {
			c.jobEnded(job.id, 0.4);
		}
		expect(out ? fs.statSync(out).size : 0).toBeGreaterThan(0);
		await c.release("user");
		expect(c.phase).toBe("off");
		expect(ledger.today(Date.now())).toBe(0);
		// nothing destroyed itself: the worker on «the PC» still answers its handshake
		const again = await hello({ host: "127.0.0.1", port: pc.port }, invite?.token ?? "", { proxy: np, timeoutMs: 5000 });
		expect(again.fp).toBe(invite?.fp ?? "");
	}, 60_000);
});
