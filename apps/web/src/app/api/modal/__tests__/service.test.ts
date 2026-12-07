import { describe, expect, test } from "bun:test";
import type { Answer, Output } from "@/ai/provider";
import type { RunOptions } from "@/fal/server";
import { createModalProxy, ModalProxyError, type ModalProxyDeps } from "../service";

const answer: Answer = { audio: { url: "modal-result:remote-job/0" }, usd: 0.012 };

function deps(runImpl?: (endpoint: string, input: Record<string, unknown>, output: Output, options?: RunOptions) => Promise<Answer>) {
	const calls: Array<{ endpoint: string; input: Record<string, unknown>; output: Output; options?: RunOptions }> = [];
	const saved: Array<{ url: unknown; dest: string }> = [];
	const d: ModalProxyDeps = {
		hasKey: () => true,
		check: async () => ({ ok: true }),
		upload: async (file) => `modal-file:${file}`,
		run: async (endpoint, input, output, options) => {
			calls.push({ endpoint, input, output, options });
			if (runImpl) return runImpl(endpoint, input, output, options);
			options?.onSubmitted?.({ endpoint, requestId: "remote-job", statusUrl: "secret-backend-status", responseUrl: "secret-backend-answer", cancelUrl: "secret-backend-cancel" });
			options?.onProgress?.(0.5);
			return answer;
		},
		save: async (url, dest) => {
			saved.push({ url, dest });
			return dest;
		},
	};
	return { d, calls, saved };
}

const until = async (check: () => boolean) => {
	for (let i = 0; i < 100; i++) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 1));
	}
	throw new Error("condition was not reached");
};

describe("same-origin Modal proxy service", () => {
	test("the same idempotency key returns one local job; remote urls never cross the seam", async () => {
		const { d, calls } = deps();
		const proxy = createModalProxy(d);
		expect(proxy.connection()).toEqual({ connected: true, name: "Gaziyav Modal" });
		const first = proxy.submit("modal/qwen3-tts-clone", { text: "hello" }, "audio", "browser-job:speech");
		const second = proxy.submit("modal/qwen3-tts-clone", { text: "hello" }, "audio", "browser-job:speech");
		expect(second).toEqual(first);
		expect(first.request_id).toMatch(/^web-/);
		expect(first.status_url).toBe(`/api/modal/jobs/${first.request_id}/status`);
		expect(JSON.stringify(first)).not.toContain("secret-backend");
		await until(() => proxy.status(first.request_id).status === "COMPLETED");
		expect(calls).toHaveLength(1);
		expect(calls[0].options?.resumeKey).toBe("browser-job:speech");
		expect(proxy.answer(first.request_id)).toEqual(answer);
		expect(proxy.status(first.request_id).progress).toBe(1);
	});

	test("progress is exposed and cancel aborts runModal's own lifecycle", async () => {
		let options: RunOptions | undefined;
		const { d, calls } = deps((_endpoint, _input, _output, o) => {
			options = o;
			o?.onSubmitted?.({ endpoint: "modal/tbdub-teacher", requestId: "remote-cancel", statusUrl: "hidden", responseUrl: "hidden", cancelUrl: "hidden" });
			o?.onStatus?.("rendering");
			o?.onProgress?.(0.35);
			return new Promise<Answer>((_resolve, reject) => {
				o?.signal?.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
			});
		});
		const proxy = createModalProxy(d);
		const req = proxy.submit("modal/tbdub-teacher", { video: "modal-file:v", audio: "modal-file:a" }, "video", "cancel-me");
		await until(() => proxy.status(req.request_id).progress === 0.35);
		expect(proxy.status(req.request_id)).toMatchObject({ status: "IN_PROGRESS", progress: 0.35, stage: "rendering" });
		expect(await proxy.cancel(req.request_id)).toBe(true);
		expect(options?.signal?.aborted).toBe(true);
		expect(proxy.status(req.request_id).status).toBe("CANCELLED");
		expect(calls).toHaveLength(1);
	});

	test("disconnected submit is refused and result download delegates to the Modal provider", async () => {
		const { d, saved } = deps();
		const proxy = createModalProxy({ ...d, hasKey: () => false });
		expect(() => proxy.submit("modal/h3-image-quick", { prompt: "cat" }, "image", "no-connection")).toThrow(ModalProxyError);
		const connected = createModalProxy(d);
		expect(await connected.download("modal-result:remote-job/0", "/tmp/result.wav")).toBe("/tmp/result.wav");
		expect(saved).toEqual([{ url: "modal-result:remote-job/0", dest: "/tmp/result.wav" }]);
	});
});
