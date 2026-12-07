import { expect, test } from "bun:test";
import { generationFunds } from "../balance";

test("a historical variant checks only its own provider's funds", async () => {
	const realFetch = globalThis.fetch;
	const asked: [string, string | undefined, unknown][] = [];
	let spent: number | null = 0.125;
	globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
		const route = typeof input === "string" ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname;
		asked.push([route, init?.method, init?.body && JSON.parse(String(init.body))]);
		if (route === "/api/services/modal") return Response.json({ ready: true, limit: 0.8, spent });
		return Response.json({ balance: 0 });
	}, { preconnect: realFetch.preconnect });
	try {
		expect(await generationFunds("modal")).toBeCloseTo(0.675);
		expect(await generationFunds("wavespeed")).toBe(0);
		spent = 0.9;
		expect(await generationFunds("modal")).toBe(0);
		spent = null;
		expect(await generationFunds("modal")).toBeNull();
		expect(asked).toEqual([
			["/api/services/modal", "POST", { action: "check" }],
			["/api/services/wavespeed-account", undefined, undefined],
			["/api/services/modal", "POST", { action: "check" }],
			["/api/services/modal", "POST", { action: "check" }],
		]);
	} finally {
		globalThis.fetch = realFetch;
	}
});
