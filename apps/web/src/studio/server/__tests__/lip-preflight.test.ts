import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveGenerationBackend } from "@/ai/backend-settings";
import { setLanguage, t } from "@/i18n";
import { translateText } from "@/i18n/lookup";
import { modalAccountMark, modalPairingMark } from "@/modal/connection";
import { MODAL_TBDUB } from "@/wavespeed/catalog";
import { PAID_SYNC_2 } from "@/wavespeed/paid-speech";
import { newFile, type StoredFile } from "../files";
import { preflight, startLipsync, startVoiceover } from "../pipeline";
import { setServiceKeysForTests } from "../providers/services";

const ffmpeg = Bun.which("ffmpeg");
const ffprobe = Bun.which("ffprobe");
const canRun = process.platform !== "win32" && Boolean(ffmpeg && ffprobe);
const exercised = test.skipIf(!canRun);
const cases = [
	{ model: MODAL_TBDUB, route: "/modal-test/api/quote", usd: 0.2082 },
	{ model: PAID_SYNC_2, route: "/api.wavespeed.ai/api/v3/model/price", usd: 0.20 },
] as const;
let directory: string;
let trace: string;
let video: StoredFile;
let audio: StoredFile;
let provider: ReturnType<typeof Bun.serve>;
let quotes: Array<{ route: string; query: string; body: unknown; at: number }> = [];
let rejected: string[] = [];

const envNames = ["LIPSYNC_HOME", "STUDIO_DATA_DIR", "STUDIO_BIN_DIR", "STUDIO_TEST", "STUDIO_TEST_LIP", "STUDIO_FAKE_NET", "MODAL_TEST_URL", "MODAL_TEST_KEY", "GZ_QA_FACE_MODE", "GZ_QA_FACE_TRACE"] as const;
let previous: Record<string, string | undefined>;

beforeAll(() => {
	if (!canRun || !ffmpeg || !ffprobe) return;
	previous = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
	directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-lipsync-preflight-"));
	const tools = path.join(directory, "bin");
	fs.mkdirSync(tools);
	fs.symlinkSync(ffmpeg, path.join(tools, "ffmpeg"));
	fs.symlinkSync(ffprobe, path.join(tools, "ffprobe"));
	trace = path.join(directory, "face.log");
	provider = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const route = url.pathname;
			if (request.method === "POST" && cases.some((entry) => entry.route === route)) {
				quotes.push({ route, query: url.search, body: await request.json(), at: performance.now() });
				if (route === cases[0].route) return Response.json({ cost_usd: 0.1388, cost_limit_usd: 0.2082, capabilities: { approved_max_usd: true } });
				return Response.json({ code: 200, data: { price: 0.05 } });
			}
			rejected.push(`${request.method} ${route}`);
			return new Response("Unexpected test request", { status: 400 });
		},
	});
	Object.assign(process.env, {
		LIPSYNC_HOME: directory,
		STUDIO_DATA_DIR: directory,
		STUDIO_BIN_DIR: tools,
		STUDIO_TEST: "1",
		STUDIO_FAKE_NET: provider.url.href,
		MODAL_TEST_URL: new URL("modal-test", provider.url).href,
		MODAL_TEST_KEY: "fixture-modal",
		GZ_QA_FACE_TRACE: trace,
	});
	setServiceKeysForTests({ wavespeed: "fixture-wave" });
	fs.writeFileSync(path.join(tools, "facecheck"), `#!/bin/sh
printf '%s %s\\n' "$2" "$3" >> "$GZ_QA_FACE_TRACE"
case "$GZ_QA_FACE_MODE" in
	timeout) sleep 15; exit 1 ;;
	unreadable) printf '%s\\n' '{"found":false,"frames":0,"faces":[]}'; exit 0 ;;
	missing) printf '%s\\n' '{"found":false,"frames":5,"faces":[]}'; exit 0 ;;
esac
printf '%s\\n' '{"found":true,"frames":5,"hits":4,"box":[0.1,0.1,0.3,0.3],"faces":[{"box":[0.1,0.1,0.3,0.3],"hits":4,"yaw":0.2,"roll":0,"conf":0.95}]}'
`, { mode: 0o755 });
	video = newFile("person.mp4");
	audio = newFile("speech.wav");
	execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=160x240:r=25:d=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", video.path]);
	execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=f=440:r=24000:d=3", audio.path]);
});

afterAll(() => {
	if (!canRun) return;
	provider.stop(true);
	setServiceKeysForTests(null);
	for (const [name, value] of Object.entries(previous)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	fs.rmSync(directory, { recursive: true, force: true });
});

function reset(mode: string, pieces: boolean) {
	quotes = [];
	rejected = [];
	fs.writeFileSync(trace, "");
	process.env.GZ_QA_FACE_MODE = mode;
	process.env.STUDIO_TEST_LIP = JSON.stringify({ pieces, pack: false });
}

const calls = () => fs.readFileSync(trace, "utf8").trim().split("\n").filter(Boolean);
const checksFace = (check: { text: string }) => /face found|face is small/i.test(check.text);

for (const fixture of cases) {
	exercised(`${fixture.model}: one scan of the kept range, the same plan and quote even if Vision times out`, async () => {
		const request = { model: fixture.model, video: { fileId: video.id, start: 1, length: 5 }, audioFileId: audio.id };
		const backend = fixture.model === PAID_SYNC_2 ? "wavespeed" : "modal";
		saveGenerationBackend(backend);
		reset("fast", true);
		const fast = await preflight(request);
		expect(calls()).toEqual(["1.000 3.000"]);
		expect(fast.blocking).toBeUndefined();
		expect(fast.plan?.requests).toBe(1);
		expect(fast.plan?.secondsSent).toBeCloseTo(3.8);
		expect(fast.usd).toBeCloseTo(fixture.usd);
		expect(fast.connection).toEqual({ backend, account: expect.stringMatching(/^[0-9a-f]{64}$/) });
		expect(fast.spend?.current?.account).toMatch(/^[a-f0-9]{64}$/);
		expect(fast.spend?.current?.account).toBe(fast.lipsyncAccount);
		expect(fast.spend?.current?.usd).toBe(fast.usd);
		expect(fast.spend?.fresh?.account).toMatch(/^[a-f0-9]{64}$/);
		expect(fast.spend?.fresh?.account).toBe(fast.lipsyncAccount);
		expect(fast.spend?.fresh?.usd).toBe(fast.plan?.freshUsd);
		expect(fast.checks.find(checksFace)?.level).toBe("ok");
		expect(fast.faces?.[0].main).toBe(true);
		expect(fast.recommended?.reason).not.toBe("no_face");
		const originalQuotes = quotes.map(({ at: _at, ...quote }) => quote);
		expect(originalQuotes.length).toBeGreaterThan(0);
		expect(rejected).toEqual([]);

		reset("timeout", true);
		const started = performance.now();
		const slow = await preflight(request);
		const finished = performance.now();
		expect(finished - started).toBeLessThan(8000);
		expect(calls()).toEqual(["1.000 3.000"]);
		expect(slow.plan).toEqual(fast.plan);
		expect(slow.usd).toBe(fast.usd);
		expect(slow.total).toBe(fast.total);
		expect(slow.lipsyncAccount).toBe(fast.lipsyncAccount);
		expect(slow.spend).toEqual(fast.spend);
		expect(slow.checks.some(checksFace)).toBe(false);
		expect(slow.faces).toBeUndefined();
		expect(slow.recommended).toBeUndefined();
		expect(slow.models?.some((model) => model.recommended)).toBe(false);
		expect(quotes.map(({ at: _at, ...quote }) => quote)).toEqual(originalQuotes);
		expect(quotes.some((quote) => quote.route === fixture.route && quote.at < finished - 800)).toBe(true);
		expect(rejected).toEqual([]);
	}, 12000);
}

exercised("whole clips scan only their kept source range, and incomplete scans leave no no-face warning", async () => {
	const request = { model: PAID_SYNC_2, video: { fileId: video.id, start: 1, length: 5 }, audioFileId: audio.id };
	reset("missing", false);
	const trimmed = await preflight(request);
	expect(calls()).toEqual(["1.000 3.000"]);
	expect(trimmed.checks.some((check) => check.text.startsWith("No face found"))).toBe(true);
	expect(trimmed.spend).toBeUndefined();
	reset("unreadable", false);
	const padded = await preflight({ ...request, fit: "pad" });
	expect(calls()).toEqual(["1.000 5.000"]);
	expect(padded.checks.some(checksFace)).toBe(false);
	expect(padded.blocking).toBeUndefined();
	expect(rejected).toEqual([]);
});

exercised("request admission refuses a rotated WaveSpeed key or changed service before any paid stage", async () => {
	saveGenerationBackend("wavespeed");
	reset("fast", true);
	const request = { model: PAID_SYNC_2, video: { fileId: video.id, start: 1, length: 5 }, audioFileId: audio.id };
	const quoted = await preflight(request);
	const approval = { expectedConnection: quoted.connection, expectedAccount: quoted.lipsyncAccount, maxUsd: quoted.usd };
	const check = () => {
		expect(() => startLipsync({ ...request, ...approval })).toThrow(/generation account changed/i);
		expect(() => startVoiceover({ text: "Local test", ...approval })).toThrow(/generation account changed/i);
	};
	reset("fast", true);
	setServiceKeysForTests({ wavespeed: "fixture-wave-rotated" });
	try {
		check();
	} finally {
		setServiceKeysForTests({ wavespeed: "fixture-wave" });
	}
	saveGenerationBackend("modal");
	check();
	expect(quotes).toEqual([]);
	expect(rejected).toEqual([]);
});

exercised("a new Modal key invalidates consent even when its billing workspace is unchanged", () => {
	reset("fast", true);
	saveGenerationBackend("modal");
	const billing = modalAccountMark();
	const expectedConnection = { backend: "modal", account: modalPairingMark() } as const;
	const previousKey = process.env.MODAL_TEST_KEY;
	process.env.MODAL_TEST_KEY = "different-fixture-modal-key";
	try {
		expect(modalAccountMark()).toBe(billing);
		expect(modalPairingMark()).not.toBe(expectedConnection.account);
		expect(() => startVoiceover({ text: "Local fixture", maxUsd: 0.4, expectedConnection, expectedAccount: billing ?? undefined })).toThrow(/generation account changed/i);
		expect(() => startLipsync({ model: MODAL_TBDUB, video: { fileId: video.id, start: 1, length: 5 }, audioFileId: audio.id, maxUsd: 1, expectedConnection, expectedAccount: billing ?? undefined })).toThrow(/generation account changed/i);
	} finally {
		if (previousKey === undefined) delete process.env.MODAL_TEST_KEY;
		else process.env.MODAL_TEST_KEY = previousKey;
	}
	expect(quotes).toEqual([]);
	expect(rejected).toEqual([]);
});

exercised("missing video, missing audio, and a disconnected service stop before face inspection and provider pricing", async () => {
	const request = { model: PAID_SYNC_2, video: { fileId: video.id, start: 1, length: 5 }, audioFileId: audio.id };
	reset("fast", true);
	expect((await preflight({ ...request, video: { ...request.video, fileId: audio.id } })).blocking).toMatch(/no video/);
	expect((await preflight({ ...request, audioFileId: video.id })).blocking).toBe("This file has no sound");
	expect((await preflight({ ...request, audioFileId: undefined })).blocking).toBe("Pick the clip and the speech to lipsync");
	setServiceKeysForTests({});
	try {
		expect((await preflight(request)).blocking).toMatch(/Connect WaveSpeed/);
	} finally {
		setServiceKeysForTests({ wavespeed: "fixture-wave" });
	}
	expect(calls()).toEqual([]);
	expect(quotes).toEqual([]);
	expect(rejected).toEqual([]);
});

exercised("UIST-111-06: disconnected Modal and WaveSpeed return structured blockingI18n in both estimate and full preflight with RU/EN localization and zero paid calls", async () => {
	reset("fast", true);
	const prevModalUrl = process.env.MODAL_TEST_URL;
	const prevModalKey = process.env.MODAL_TEST_KEY;
	delete process.env.MODAL_TEST_URL;
	delete process.env.MODAL_TEST_KEY;
	setServiceKeysForTests({});

	try {
		const disconnectedCases = [
			{ model: MODAL_TBDUB, label: "Modal" },
			{ model: PAID_SYNC_2, label: "WaveSpeed" },
		] as const;

		for (const { model, label } of disconnectedCases) {
			const estimatePf = await preflight({
				model,
				estimate: { seconds: 6, length: 6, side: 720, fps: 25 },
			});
			const fullPf = await preflight({
				model,
				video: { fileId: video.id, start: 1, length: 5 },
				audioFileId: audio.id,
			});

			for (const pf of [estimatePf, fullPf]) {
				const expectedEn = `Connect ${label} in Settings → Services`;
				const expectedRu = `Подключите ${label} в Настройки → Сервисы`;
				expect(pf.blocking).toBe(expectedEn);
				expect(pf.blockingI18n).toEqual({
					key: "Connect {api} in Settings → Services",
					params: { api: label },
				});
				expect(pf.checks[0]?.i18n).toEqual(pf.blockingI18n);

				setLanguage("ru");
				expect(t(pf.blockingI18n!.key, pf.blockingI18n!.params)).toBe(expectedRu);
				expect(t(pf.blocking!)).toBe(expectedRu);
				expect(translateText(pf.blocking!)).toBe(expectedRu);

				setLanguage("en");
				expect(t(pf.blockingI18n!.key, pf.blockingI18n!.params)).toBe(expectedEn);
				expect(t(pf.blocking!)).toBe(expectedEn);
				expect(translateText(pf.blocking!)).toBeNull();
			}
		}
	} finally {
		setLanguage("en");
		if (prevModalUrl === undefined) delete process.env.MODAL_TEST_URL;
		else process.env.MODAL_TEST_URL = prevModalUrl;
		if (prevModalKey === undefined) delete process.env.MODAL_TEST_KEY;
		else process.env.MODAL_TEST_KEY = prevModalKey;
		setServiceKeysForTests({ wavespeed: "fixture-wave" });
	}
	expect(calls()).toEqual([]);
	expect(quotes).toEqual([]);
	expect(rejected).toEqual([]);
});
