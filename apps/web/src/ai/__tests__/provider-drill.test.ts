import { afterEach, beforeEach, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveGenerationBackend } from "@/ai/backend-settings";
import { provider } from "@/ai/provider";
import { setServiceKeysForTests } from "@/studio/server/providers/services";
import {
	addWavespeedSpend,
	checkWavespeedKey,
	reconcileWavespeedSpend,
	wavespeedAccountMark,
	wavespeedSpent,
} from "@/wavespeed/server";

const KEY_A = "ws-isolated-account-A-key";
const KEY_B = "ws-isolated-account-B-key";

let home: string;
let fakeWs: ReturnType<typeof Bun.serve>;
let fakeModal: ReturnType<typeof Bun.serve>;
let modalCalls: number;
let wsHandler: (req: Request) => Response | Promise<Response>;
let prevEnv: Record<string, string | undefined>;
const envKeys = ["LIPSYNC_HOME", "STUDIO_TEST", "STUDIO_FAKE_NET", "MODAL_TEST_URL", "MODAL_TEST_KEY"];

beforeEach(() => {
	prevEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
	home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-provider-drill-"));
	process.env.LIPSYNC_HOME = home;
	process.env.STUDIO_TEST = "1";
	modalCalls = 0;
	fakeModal = Bun.serve({
		port: 0,
		fetch: () => {
			modalCalls++;
			return new Response("modal must not be called", { status: 500 });
		},
	});
	process.env.MODAL_TEST_URL = fakeModal.url.href.replace(/\/$/, "");
	process.env.MODAL_TEST_KEY = "modal-unused-key";
	wsHandler = () => new Response("unexpected ws call", { status: 500 });
	fakeWs = Bun.serve({ port: 0, fetch: (req) => wsHandler(req) });
	process.env.STUDIO_FAKE_NET = fakeWs.url.href;
	saveGenerationBackend("wavespeed");
	setServiceKeysForTests({ wavespeed: KEY_A });
});

afterEach(() => {
	try { fs.chmodSync(home, 0o755); } catch {}
	setServiceKeysForTests(null);
	fakeWs.stop(true);
	fakeModal.stop(true);
	fs.rmSync(home, { recursive: true, force: true });
	for (const k of envKeys) {
		if (prevEnv[k] === undefined) delete process.env[k];
		else process.env[k] = prevEnv[k];
	}
});

test("Provider API and accounting drill: route selection, approval guard, cost reconciliation, and delivery verification", async () => {
	const ws = provider("wavespeed");
	expect(ws.id).toBe("wavespeed");
	expect(ws.hasKey()).toBe(true);

	// 1. Route the selection: 2 ordered images, 1 audio handle, 1 video handle, ZERO Modal calls
	const model = "wavespeed-ai/z-image/turbo";
	wsHandler = (req) => {
		const pathname = new URL(req.url).pathname;
		if (pathname.endsWith("/z-image/turbo")) {
			return Response.json({
				code: 200,
				data: { id: "img-job", status: "completed", outputs: ["https://files.example/img-1.png", "https://files.example/img-2.png"] },
			});
		}
		if (pathname.endsWith("/audio-model")) {
			return Response.json({
				code: 200,
				data: { id: "aud-job", status: "completed", outputs: ["https://files.example/voice.wav"] },
			});
		}
		if (pathname.endsWith("/video-model")) {
			return Response.json({
				code: 200,
				data: { id: "vid-job", status: "completed", outputs: ["https://files.example/clip.mp4"] },
			});
		}
		return new Response("not found", { status: 404 });
	};

	const imgAns = await ws.run(model, { prompt: "two images" }, "image", { resumeKey: "drill-img" });
	expect(imgAns.job).toBe("img-job");
	expect(imgAns.images).toEqual([{ url: "https://files.example/img-1.png" }, { url: "https://files.example/img-2.png" }]);

	const audAns = await ws.run("wavespeed-ai/audio-model", { text: "hello" }, "audio", { resumeKey: "drill-aud" });
	expect(audAns.job).toBe("aud-job");
	expect(audAns.audio).toEqual({ url: "https://files.example/voice.wav" });

	const vidAns = await ws.run("wavespeed-ai/video-model", { prompt: "motion" }, "video", { resumeKey: "drill-vid" });
	expect(vidAns.job).toBe("vid-job");
	expect(vidAns.video).toEqual({ url: "https://files.example/clip.mp4" });
	expect(modalCalls).toBe(0);

	// 2. Check approval: account A -> switch to account B before submit -> refused with 0 charged requests under B
	const accountA = wavespeedAccountMark()!;
	let chargedUnderB = 0;
	wsHandler = () => {
		chargedUnderB++;
		return Response.json({ code: 200, data: { id: "should-not-bill", status: "completed", outputs: ["https://files.example/x.png"] } });
	};
	setServiceKeysForTests({ wavespeed: KEY_B });
	await expect(
		ws.run(model, { prompt: "quoted on A" }, "image", { resumeKey: "drill-acct-switch", expectedAccount: accountA }),
	).rejects.toThrow("WaveSpeed API key changed");
	expect(chargedUnderB).toBe(0);

	// Missing key, 401 rejected credential, 429 rate limit produce distinct recovery instructions without leaking key
	setServiceKeysForTests({ wavespeed: "" });
	await expect(ws.run(model, { prompt: "no key" }, "image", { resumeKey: "drill-no-key" })).rejects.toThrow("Add a WaveSpeed API key");

	setServiceKeysForTests({ wavespeed: KEY_A });
	wsHandler = () => Response.json({ message: `bad ${KEY_A}` }, { status: 401 });
	const rejected = await checkWavespeedKey();
	expect(rejected.ok).toBe(false);
	if (!rejected.ok) {
		expect(rejected.status).toBe(401);
		expect(rejected.error).not.toContain(KEY_A);
		expect(rejected.error).toContain("API key");
	}

	wsHandler = () => Response.json({ message: `slow down ${KEY_A}` }, { status: 429 });
	const rateLimited = await checkWavespeedKey();
	expect(rateLimited.ok).toBe(false);
	if (!rateLimited.ok) {
		expect(rateLimited.status).toBe(429);
		expect(rateLimited.error).not.toContain(KEY_A);
		expect(rateLimited.error).toContain("request limit");
	}

	// 3. Reconcile cost: replay same completed job ($0.20) twice + distinct job ($0.30) -> $0.50;
	//    then corrupt ledger + failed write -> preserved snapshot + visible accounting warning
	ws.spend("image", 0.2, "rec-job-1");
	ws.spend("image", 0.2, "rec-job-1");
	ws.spend("video", 0.3, "rec-job-2");
	const healthy = wavespeedSpent();
	expect(healthy.health).toBe("healthy");
	expect(healthy.total).toBeCloseTo(0.5, 6);
	const spendFile = path.join(home, "wavespeed-spend.json");
	const lastValidBytes = fs.readFileSync(spendFile, "utf8");

	// Corrupt + failed replacement write
	const damaged = "{corrupted";
	fs.writeFileSync(spendFile, damaged, "utf8");
	fs.chmodSync(home, 0o555);
	const afterFail = addWavespeedSpend("audio", 0.1, "rec-job-3");
	expect(afterFail.persisted).toBe(false);
	expect(fs.readFileSync(spendFile, "utf8")).toBe(damaged);
	const warnView = wavespeedSpent();
	expect(warnView.total).toBeNull();
	expect(warnView.needsReconciliation).toBe(true);
	expect(warnView.warning).toBeTruthy();

	fs.chmodSync(home, 0o755);
	fs.writeFileSync(spendFile, lastValidBytes, "utf8");
	const restored = reconcileWavespeedSpend();
	expect(restored.health).toBe("healthy");
	expect(restored.total).toBeCloseTo(0.6, 6);

	// 4. Verify delivery: empty media list -> throws; broken media body -> throws; valid fixture -> exact checksum
	wsHandler = () => Response.json({ code: 200, data: { id: "empty-out", status: "completed", outputs: [] } });
	await expect(ws.run(model, { prompt: "empty" }, "image", { resumeKey: "drill-empty" })).rejects.toThrow("without a downloadable file");

	const outDir = path.join(home, "exports");
	fs.mkdirSync(outDir, { recursive: true });
	wsHandler = () => new Response("broken media body", { status: 400 });
	const badDest = path.join(outDir, "broken.png");
	await expect(ws.save("https://files.example/broken.png", badDest, AbortSignal.timeout(1000))).rejects.toThrow();
	expect(fs.existsSync(badDest)).toBe(false);

	const validFixture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
	const expectedSha = crypto.createHash("sha256").update(validFixture).digest("hex");
	wsHandler = () => new Response(validFixture, { status: 200 });
	const goodDest = path.join(outDir, "valid.png");
	await ws.save("https://files.example/valid.png", goodDest);
	expect(crypto.createHash("sha256").update(fs.readFileSync(goodDest)).digest("hex")).toBe(expectedSha);
	expect(modalCalls).toBe(0);
});
