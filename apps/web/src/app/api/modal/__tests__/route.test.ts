import { describe, expect, test } from "bun:test";
import { POST } from "../[...path]/route";

const ctx = { params: Promise.resolve({ path: ["jobs"] }) };
const request = (headers: Record<string, string>) =>
	new Request("http://127.0.0.1:47831/api/modal/jobs", {
		method: "POST",
		headers: { "Content-Type": "application/json", Host: "127.0.0.1:47831", ...headers },
		body: JSON.stringify({ endpoint: "modal/h3-image-quick", input: { prompt: "cat" }, output: "image" }),
	});

describe("Modal proxy route guard", () => {
	test("cross-origin and unmarked writes are refused before job submission", async () => {
		const cross = await POST(request({ Origin: "https://other.test", "X-Studio": "1" }), ctx);
		expect(cross.status).toBe(403);
		const unmarked = await POST(request({ Origin: "http://127.0.0.1:47831" }), ctx);
		expect(unmarked.status).toBe(403);
	});

	test("spoofed X-Forwarded-Host / X-Forwarded-Proto headers cannot bypass loopback Host and Origin check", async () => {
		const spoofed = await POST(
			request({
				Origin: "https://evil.test",
				"X-Forwarded-Proto": "https",
				"X-Forwarded-Host": "evil.test",
				"X-Studio": "1",
			}),
			ctx,
		);
		expect(spoofed.status).toBe(403);
		const badHost = await POST(
			new Request("http://evil.test/api/modal/jobs", {
				method: "POST",
				headers: { "Content-Type": "application/json", Host: "evil.test", Origin: "http://evil.test", "X-Studio": "1" },
				body: JSON.stringify({ endpoint: "modal/h3-image-quick", input: { prompt: "cat" }, output: "image" }),
			}),
			ctx,
		);
		expect(badHost.status).toBe(403);
	});

	test("browser-supplied Modal credentials are never accepted", async () => {
		const response = await POST(request({ Origin: "http://127.0.0.1:47831", "X-Studio": "1", "X-Studio-Key": "must-not-be-used" }), ctx);
		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: "Modal credentials are server-only" });
	});
});
