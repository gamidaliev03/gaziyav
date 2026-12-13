import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { BRAIN_IMAGES_INVALID, brainAsk, brainChat, resetBrainForTests, setBrainForTests } from "../brain";
import { StudioError } from "../errors";

const VALID_PNG_B64 = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]).toString("base64");

const VALID_JPEG_B64 = Buffer.from([
	0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]).toString("base64");

interface PostedMessage {
	type: string;
	id?: string;
	task?: string;
	jobId?: string;
	deadlineAt?: number;
	maxAttempts?: number;
	requireImages?: boolean;
	expectedImages?: number;
	images?: Array<{ data: string; mime: string }>;
	prompt?: string;
}

class FakeParentPort extends EventEmitter {
	readonly sent: PostedMessage[] = [];
	postMessage(msg: PostedMessage) {
		this.sent.push(msg);
		this.emit("posted", msg);
	}
}

const proc = process as unknown as { parentPort?: FakeParentPort };
const originalParentPort = proc.parentPort;

afterEach(() => {
	setBrainForTests(null);
	resetBrainForTests();
	proc.parentPort = originalParentPort;
});

describe("brain.ts SVC-14 visual evidence & SVC-15 shared logical job budget", () => {
	test("blocks mandatory visual tasks with invalid MIME or corrupt bytes before posting any request", async () => {
		const fakePort = new FakeParentPort();
		proc.parentPort = fakePort;
		fakePort.on("posted", (m: PostedMessage) => {
			if (m.type === "ai-status-request") fakePort.emit("message", { type: "ai-status", connected: true });
		});

		await expect(
			brainAsk({
				task: "frame-compare",
				prompt: "Compare both frames",
				requireImages: true,
				expectedImages: 2,
				images: [
					{ data: VALID_PNG_B64, mime: "image/png" },
					{ data: Buffer.from("not-valid-jpeg").toString("base64"), mime: "image/jpeg" },
				],
			}),
		).rejects.toThrow(BRAIN_IMAGES_INVALID);

		await expect(
			brainChat("frame-compare", [
				{
					role: "user",
					content: [
						{ type: "text", text: "Compare" },
						{ type: "image_url", image_url: { url: `data:image/png;base64,${VALID_PNG_B64}` } },
						{ type: "image_url", image_url: { url: "data:image/svg+xml;base64,PHN2Zy8+" } },
					],
				},
			]),
		).rejects.toThrow(BRAIN_IMAGES_INVALID);

		const textRequests = fakePort.sent.filter((m) => m.type === "ai-text-request");
		expect(textRequests.length).toBe(0);
	});

	test("preserves ordered mixed PNG and JPEG attachments and declares expectedImages", async () => {
		const fakePort = new FakeParentPort();
		proc.parentPort = fakePort;
		fakePort.on("posted", (m: PostedMessage) => {
			if (m.type === "ai-status-request") fakePort.emit("message", { type: "ai-status", connected: true });
			if (m.type === "ai-text-request") {
				fakePort.emit("message", { type: "ai-text", id: m.id, ok: true, text: "Frame 1 PNG, Frame 2 JPEG" });
			}
		});

		const answer = await brainChat("frame-compare", [
			{
				role: "user",
				content: [
					{ type: "text", text: "Compare in order" },
					{ type: "image_url", image_url: { url: `data:image/png;base64,${VALID_PNG_B64}` } },
					{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${VALID_JPEG_B64}` } },
				],
			},
		]);

		expect(answer).toBe("Frame 1 PNG, Frame 2 JPEG");
		const req = fakePort.sent.find((m) => m.type === "ai-text-request");
		expect(req).toBeDefined();
		expect(req?.requireImages).toBe(true);
		expect(req?.expectedImages).toBe(2);
		expect(req?.images?.map((i) => i.mime)).toEqual(["image/png", "image/jpeg"]);
	});

	test("carries one stable logical jobId, shared deadlineAt and maxAttempts across initial call and JSON repair", async () => {
		const fakePort = new FakeParentPort();
		proc.parentPort = fakePort;
		let count = 0;
		fakePort.on("posted", (m: PostedMessage) => {
			if (m.type === "ai-status-request") fakePort.emit("message", { type: "ai-status", connected: true });
			if (m.type === "ai-text-request") {
				count += 1;
				if (count === 1) {
					fakePort.emit("message", { type: "ai-text", id: m.id, ok: true, text: "plain prose without json" });
				} else {
					fakePort.emit("message", { type: "ai-text", id: m.id, ok: true, text: '{"ok":true}' });
				}
			}
		});

		const result = await brainAsk({ task: "plan", prompt: "Build plan", json: true });
		expect(result).toBe('{"ok":true}');

		const reqs = fakePort.sent.filter((m) => m.type === "ai-text-request");
		expect(reqs.length).toBe(2);
		expect(reqs[0].id).not.toBe(reqs[1].id);
		expect(reqs[0].jobId).toBeTruthy();
		expect(reqs[1].jobId).toBe(reqs[0].jobId);
		expect(reqs[1].deadlineAt).toBe(reqs[0].deadlineAt);
		expect(reqs[0].maxAttempts).toBe(3);
		expect(reqs[1].maxAttempts).toBe(3);
	});

	test("propagates stable failure reason key and sends jobId on cancellation", async () => {
		const fakePort = new FakeParentPort();
		proc.parentPort = fakePort;
		fakePort.on("posted", (m: PostedMessage) => {
			if (m.type === "ai-status-request") fakePort.emit("message", { type: "ai-status", connected: true });
			if (m.type === "ai-text-request" && m.task === "fail-test") {
				fakePort.emit("message", {
					type: "ai-text",
					id: m.id,
					ok: false,
					error: "The selected AI service couldn't be reached. Check your internet connection.",
					reason: "offline",
				});
			}
		});

		let caught: unknown = null;
		try {
			await brainAsk({ task: "fail-test", prompt: "Hello" });
		} catch (e) {
			caught = e;
		}
		expect(caught).toBeInstanceOf(StudioError);
		expect((caught as StudioError).key).toBe("brain.offline");

		const ac = new AbortController();
		const pending = brainAsk({ task: "cancel-test", prompt: "Wait", jobId: "stable-cancel-job" }, { signal: ac.signal });
		await new Promise((r) => setTimeout(r, 10));
		ac.abort();
		await expect(pending).rejects.toThrow(/Cancelled/);

		const cancelMsg = fakePort.sent.find((m) => m.type === "ai-text-cancel");
		expect(cancelMsg).toBeDefined();
		expect(cancelMsg?.jobId).toBe("stable-cancel-job");
	});
});
