import { expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Job } from "../jobs";

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("after a restart a piece is recovered while an unaccepted piece stays unsubmitted", async () => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "studio-lipsync-piece-recovery-"));
	const modelId = "modal/tbdub-student";
	const source = path.join(directory, "clip.mp4");
	const audio = path.join(directory, "spoken.wav");
	const variant = "fixture-partial-recovery";
	const seconds = 24;
	const scopeUrl = "https://known-lipsync.test";
	const changes = { STUDIO_TEST: "1", STUDIO_TEST_LIP: "{\"pieces\":true,\"composite\":false,\"pack\":false}", LIPSYNC_HOME: directory, STUDIO_DATA_DIR: directory, MODAL_TEST_URL: scopeUrl, MODAL_TEST_KEY: "test" };
	const previous = Object.fromEntries(Object.keys(changes).map((key) => [key, process.env[key]]));
	Object.assign(process.env, changes);
	let fetchMock: ReturnType<typeof spyOn> | undefined;
	try {
		execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=c=gray:s=160x128:r=25:d=${seconds}`, "-pix_fmt", "yuv420p", "-c:v", "libx264", source]);
		execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `aevalsrc=if(between(t\\,1\\,4)+between(t\\,15\\,18)\\,0.4*sin(2*PI*440*t)\\,0):s=24000:d=${seconds}`, audio]);
		const { falModel } = await import("@/fal/models");
		const { paidMap } = await import("@/ai/paid-jobs");
		const { modalResultScope } = await import("@/modal/results");
		const { fileHash, cachedPath } = await import("../cache");
		const { analyse, lipSettings, planFor, runPieces } = await import("../lip-run");
		const { LIPSYNC_TAIL_SECONDS } = await import("@/studio/shared/models");
		const opts = { source, start: 0, pieceSeconds: seconds, audio, fit: "loop" as const, dir: directory };
		const a = await analyse({ ...opts, scan: true, chroma444: false, build: true });
		const plan = planFor(a, falModel(modelId)!, lipSettings());
		expect(plan.requests).toHaveLength(2);
		const sha = (...values: Array<string | number>) => crypto.createHash("sha256").update(values.join("|")).digest("hex");
		const key = sha(await fileHash(source), "0.000", seconds.toFixed(3), await fileHash(a.lengths.audio), variant, "p2");
		const requestKey = sha(key, JSON.stringify(plan.requests[0].segments.map((piece) => [piece.from, piece.to])), LIPSYNC_TAIL_SECONDS, a.picture.how, a.picture.pixFmt, String(plan.fps));
		const scope = modalResultScope(scopeUrl);
		paidMap<{ id: string; at: number; scope?: string }>("modal").set(`${scope}:${requestKey}`, {
			id: "paid-piece", at: Date.now(), scope,
		});
		const calls: string[] = [];
		fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			const method = init?.method ?? "GET";
			calls.push(`${method} ${url.pathname}`);
			if (method === "GET" && url.pathname === "/api/jobs/paid-piece") return Response.json({
				id: "paid-piece", status: "done", cost_usd: 0.036, outputs: [{ kind: "video", rel: "out/piece.mp4" }],
			});
			if (method === "GET" && url.pathname === "/api/files/out/piece.mp4") return new Response(new Uint8Array([10, 20, 30]));
			return new Response("No other request permitted", { status: 503 });
		}) as typeof fetch);
		const charges: number[] = [];
		const controller = new AbortController();
		const job = {
			step: (_stage: string, run: (signal: AbortSignal) => Promise<unknown>) => run(controller.signal),
			detail: () => {}, data: () => {}, progress: () => {}, charge: (amount: number) => charges.push(amount),
		} as unknown as Job;
		await expect(runPieces(job, { ...opts, modelId, variant, options: {}, mode: "full", fresh: false, maxUsd: 0.08, recoverOnly: true }))
			.rejects.toThrow("Check the price to start the remaining lipsync pieces");
		expect(charges).toEqual([0.036]);
		expect(fs.readFileSync(cachedPath(requestKey)!)).toEqual(Buffer.from([10, 20, 30]));
		expect(calls).toContain("GET /api/jobs/paid-piece");
		expect(calls.every((call) => call.startsWith("GET "))).toBe(true);
	} finally {
		fetchMock?.mockRestore();
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		fs.rmSync(directory, { recursive: true, force: true });
	}
});
