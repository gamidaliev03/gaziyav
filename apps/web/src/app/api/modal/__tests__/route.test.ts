import { describe, expect, test } from "bun:test";
import { POST } from "../[...path]/route";

const ctx = { params: Promise.resolve({ path: ["jobs"] }) };
const request = (headers: Record<string, string>) => new Request("https://page.test/api/modal/jobs", {
	method: "POST",
	headers: { "Content-Type": "application/json", ...headers },
	body: JSON.stringify({ endpoint: "modal/h3-image-quick", input: { prompt: "cat" }, output: "image" }),
});

describe("Modal proxy route guard", () => {
	test("cross-origin and unmarked writes are refused before job submission", async () => {
		const cross = await POST(request({ Origin: "https://other.test", "X-Studio": "1" }), ctx);
		expect(cross.status).toBe(403);
		const unmarked = await POST(request({ Origin: "https://page.test" }), ctx);
		expect(unmarked.status).toBe(403);
	});

	test("browser-supplied Modal credentials are never accepted", async () => {
		const response = await POST(request({ Origin: "https://page.test", "X-Studio": "1", "X-Studio-Key": "must-not-be-used" }), ctx);
		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: "Modal credentials are server-only" });
	});
});
