import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { JobRow } from "@/settings/jobs";
import { useServices } from "@/settings/services-store";
import {
	DEFAULT_MODAL_DAILY_LIMIT,
	MODAL_TOKEN_ID_KEY,
	MODAL_TOKEN_SECRET_KEY,
	modalLimitDraft,
	modalSpendView,
	parseModalDailyLimit,
} from "@/settings/modal-shared";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-modal-settings-test-"));
process.env.LIPSYNC_HOME = home;
process.env.STUDIO_TEST = "1";
delete process.env.MODAL_TEST_URL;
delete process.env.MODAL_TEST_KEY;
delete process.env.MODAL_DAILY_CAP_USD;
// Zustand uses its initial snapshot for server rendering. Supply the fixture
// there and restore it so other suites still exercise the real services client.
const initial = useServices.getInitialState();
const originalState = initial.state;
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
afterEach(() => { initial.state = originalState; });

const service = (id: string, start: string) => ({
	id,
	name: id,
	needs: null,
	usable: true,
	start,
});
const option = (id: string, api?: string) => ({
	id,
	title: id,
	needs: null,
	usable: true,
	free: true,
	...(api ? { api } : {}),
});
const image: JobRow = {
	id: "image",
	title: "Pictures",
	services: [service("modal", "modal/a"), service("legacy", "legacy/b")],
	service: "modal",
	projectService: null,
	options: [option("modal/a", "modal"), option("modal/b", "modal")],
	app: "modal/a",
	project: null,
};
const search: JobRow = {
	id: "web-search",
	title: "Web search",
	services: [service("gaziyav", "gaziyav"), service("brave", "brave:web")],
	service: "gaziyav",
	projectService: null,
	options: [option("gaziyav"), option("brave:web")],
	app: "gaziyav",
	project: null,
};

function givenJobs(): void {
	initial.state = { keyRows: [], jobs: [image, search], project: null, live: {} };
}

async function modalRequest(
	method: "GET" | "POST",
	body?: unknown,
): Promise<Response> {
	const route = await import("@/app/api/services/[[...path]]/route");
	const request = new Request("http://localhost/api/services/modal", {
		method,
		headers: {
			host: "localhost",
			origin: "http://localhost",
			"x-studio": "1",
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const context = { params: Promise.resolve({ path: ["modal"] }) };
	return method === "GET"
		? route.GET(request, context)
		: route.POST(request, context);
}

test("the secure channel uses two explicit key ids, never one JSON credential", () => {
	expect(MODAL_TOKEN_ID_KEY).toBe("modal-token-id");
	expect(MODAL_TOKEN_SECRET_KEY).toBe("modal-token-secret");
	expect(MODAL_TOKEN_ID_KEY).not.toBe("modal");
	expect(MODAL_TOKEN_SECRET_KEY).not.toBe("modal");
});

test("daily limit parsing and stats never confuse all-time spend with today's", () => {
	expect(parseModalDailyLimit("2.345")).toBe(2.35);
	expect(parseModalDailyLimit(0)).toBe(0);
	expect(parseModalDailyLimit("")).toBeNull();
	expect(parseModalDailyLimit(-0.01)).toBeNull();
	expect(modalSpendView({ today_usd: 1.25, daily_cap_usd: 3 }, 0.8)).toEqual({
		spent: 1.25,
		limit: 3,
	});
	expect(
		modalSpendView({ today: { cost_usd: 0.4 }, daily: { dayCapUsd: 2 } }, 0.8),
	).toEqual({ spent: 0.4, limit: 2 });
	expect(modalSpendView(null, DEFAULT_MODAL_DAILY_LIMIT)).toEqual({
		spent: null,
		limit: 0.8,
	});
});

test("ModalConnection renders two password fields and its lifecycle controls without exposing credentials", async () => {
	const { ModalConnection } = await import("@/settings/modal-connection");
	const html = renderToStaticMarkup(createElement(ModalConnection));
	expect(html).toContain("data-modal-connection");
	expect(html).toContain("data-modal-token-id");
	expect(html).toContain("data-modal-token-secret");
	expect(html.match(/type="password"/g)?.length).toBe(2);
	expect(html).toContain("data-modal-limit");
	expect(html).toContain("data-modal-connect");
	expect(html).toContain('data-modal-state="checking"');
});

test("Defaults are model-only for MODEL_JOBS; search keeps its service picker", async () => {
	const { DefaultsList } = await import("@/settings/defaults-list");
	givenJobs();
	const html = renderToStaticMarkup(
		createElement(DefaultsList, { scope: "app" }),
	);
	expect(html).toContain('data-default-trigger="image"');
	expect(html).not.toContain('data-default-service="image"');
	expect(html).not.toContain('data-default-service-option="legacy"');
	expect(html).not.toContain('data-service-now="modal"');
	expect(html).toContain('data-default-service="web-search"');
	expect(html).toContain('data-default-service-option="brave"');
});

test("project model overrides follow a model, not a provider; search still follows a service", async () => {
	const { DefaultsList } = await import("@/settings/defaults-list");
	givenJobs();
	const html = renderToStaticMarkup(
		createElement(DefaultsList, { scope: "project" }),
	);
	expect(html).not.toContain('data-default-service="image"');
	expect(html).toContain("As in Settings: modal/a");
	expect(html).toContain('data-default-service="web-search"');
});

test("generator windows render no provider switch while the search switch is unchanged", async () => {
	const { ServiceSwitch } = await import("@/settings/service-switch");
	givenJobs();
	expect(
		renderToStaticMarkup(createElement(ServiceSwitch, { job: "image" })),
	).toBe("");
	const html = renderToStaticMarkup(
		createElement(ServiceSwitch, { job: "web-search" }),
	);
	expect(html).toContain('data-service-switch="web-search"');
	expect(html).toContain('data-service-now="gaziyav"');
	// Dropdown items stay closed during SSR; the mounted trigger is the compatibility contract here.
});

test("services Modal lifecycle persists a cap without accepting or returning tokens", async () => {
	const response = await modalRequest("POST", {
		action: "limit",
		dailyLimit: 2.35,
		id: "must-not-be-used",
		secret: "must-not-be-returned",
	});
	expect(response.status).toBe(200);
	const view = (await response.json()) as Record<string, unknown>;
	expect(view.limit).toBe(2.35);
	expect(view.ready).toBe(false);
	expect(view.credentials).toBe(false);
	expect(JSON.stringify(view)).not.toContain("must-not-be");
	const stored = JSON.parse(
		fs.readFileSync(path.join(home, "modal-preferences.json"), "utf8"),
	) as { dailyLimit: number };
	expect(stored.dailyLimit).toBe(2.35);
	const bad = await modalRequest("POST", { action: "limit", dailyLimit: -1 });
	expect(bad.status).toBe(400);
});

test("Disconnect removes the local deployment pointer and returns no connection secret", async () => {
	const file = path.join(home, "modal-connection.json");
	fs.writeFileSync(
		file,
		JSON.stringify({
			baseUrl: "https://fake.modal.run",
			studioKey: "fake-studio-key",
		}),
	);
	const before = await (await modalRequest("GET")).json();
	expect(before.configured).toBe(true);
	const response = await modalRequest("POST", { action: "disconnect" });
	expect(response.status).toBe(200);
	const view = (await response.json()) as Record<string, unknown>;
	expect(view.configured).toBe(false);
	expect(view.credentials).toBe(false);
	expect(fs.existsSync(file)).toBe(false);
	expect(JSON.stringify(view)).not.toContain("fake-studio-key");
	expect(JSON.stringify(view)).not.toContain("fake.modal.run");
});

test("an offline pending setup restores its own cap, and a legacy pending setup never inherits the active cap", async () => {
	const { saveModalConnection, clearModalConnection } = await import("@/modal/connection");
	const { setServiceKeysForTests } = await import("@/studio/server/providers/services");
	const old = "8dfea986-348f-4f9d-b21f-51c97fb83442";
	const pending = "d7c4d123-a90f-4480-816a-fc31694ac26e";
	const fake = (dailyLimit?: number) => setServiceKeysForTests({ "modal-pairing": JSON.stringify({ pending, pairs: {
		[old]: { id: "old-token-id", secret: "old-token-secret" },
		[pending]: { id: "candidate-token-id", secret: "candidate-token-secret", dailyLimit },
	} }) });
	saveModalConnection({ baseUrl: "https://fake.modal.run", studioKey: "old-studio-key" }, old, 0);
	try {
		fake(0.25);
		const resumed = await (await modalRequest("GET")).json();
		expect(resumed).toMatchObject({ limit: 0, pendingPairing: pending, pendingDailyLimit: 0.25 });
		expect(modalLimitDraft(resumed)).toBe("0.25");
		expect(JSON.stringify(resumed)).not.toContain("candidate-token-secret");
		fake(0);
		expect(modalLimitDraft(await (await modalRequest("GET")).json())).toBe("0");
		fake();
		const legacy = await (await modalRequest("GET")).json();
		expect(legacy).toMatchObject({ limit: 0, pendingPairing: pending });
		expect(modalLimitDraft(legacy)).toBe("");
		const refused = await modalRequest("POST", { action: "pair", pending });
		expect(refused.status).toBe(400);
		expect((await refused.json()).error).toBe("Confirm the daily spend limit to finish Modal setup.");
	} finally {
		setServiceKeysForTests(null);
		clearModalConnection();
	}
});

test("a delayed billing reply still names its original account after Settings switches workspace", async () => {
	const { saveModalConnection, clearModalConnection } = await import("@/modal/connection");
	const { setServiceKeysForTests } = await import("@/studio/server/providers/services");
	const route = await import("@/app/api/services/[[...path]]/route");
	const manager = await import("@/modal/manager");
	setServiceKeysForTests({ "modal-pairing": JSON.stringify({ pairs: {
		accountA: { id: "mock-id-a", secret: "mock-secret-a" },
		accountB: { id: "mock-id-b", secret: "mock-secret-b" },
	} }) });
	const started = Promise.withResolvers<void>();
	const oldBill = Promise.withResolvers<{ metered: number; billed: number }>();
	const billing = spyOn(manager, "modalWorkspaceBilling").mockImplementation(pair => {
		if (pair.id === "mock-id-b") return Promise.resolve({ metered: 3, billed: 2 });
		started.resolve();
		return oldBill.promise;
	});
	const readBilling = async () => (await route.GET(new Request("http://localhost/api/services/modal-billing", {
		headers: { host: "localhost", origin: "http://localhost", "x-studio": "1" },
	}), { params: Promise.resolve({ path: ["modal-billing"] }) })).json();
	try {
		saveModalConnection({ baseUrl: "https://old.modal.run", studioKey: "old-studio-key" }, "accountA", 0.25);
		const oldView = await (await modalRequest("GET")).json();
		const delayed = readBilling();
		await started.promise;
		saveModalConnection({ baseUrl: "https://new.modal.run", studioKey: "new-studio-key" }, "accountB", 0.5);
		const newView = await (await modalRequest("GET")).json();
		expect(newView.billingAccount).not.toBe(oldView.billingAccount);
		expect(await readBilling()).toEqual({ account: newView.billingAccount, metered: 3, billed: 2 });
		oldBill.resolve({ metered: 9, billed: 8 });
		expect(await delayed).toEqual({ account: oldView.billingAccount, metered: 9, billed: 8 });
	} finally {
		oldBill.resolve({ metered: 0, billed: 0 });
		billing.mockRestore();
		setServiceKeysForTests(null);
		clearModalConnection();
	}
});

test("connect/check verifies health and catalog and returns today's spend and cap", async () => {
	process.env.MODAL_TEST_URL = "https://fake.modal.run";
	process.env.MODAL_TEST_KEY = "fake-test-key";
	const realFetch = globalThis.fetch;
	const asked: string[] = [];
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = String(input);
		asked.push(url);
		if (url.endsWith("/api/health"))
			return Response.json({ ok: true, version: "test-v1" });
		if (url.endsWith("/api/catalog"))
			return Response.json({ models: [
				{ id: "a", title: "Model A", gpu_label: "L4", weight_cache: "cached", internal: "private-detail" },
				{ id: "b", weight_cache: "first-run" },
			] });
		if (url.endsWith("/api/spend-summary")) return new Response(null, { status: 404 });
		if (url.endsWith("/api/stats"))
			return Response.json({ today_usd: 1.23, daily_cap_usd: 2.35 });
		throw new Error(`Unexpected URL ${url}`);
	}) as typeof fetch;
	try {
		const response = await modalRequest("POST", {
			action: "connect",
			redeploy: true,
			dailyLimit: 2.35,
		});
		expect(response.status).toBe(200);
		const view = (await response.json()) as Record<string, unknown>;
		expect(view.ready).toBe(true);
		expect(view.spent).toBe(1.23);
		expect(view.limit).toBe(2.35);
		expect(view.version).toBe("test-v1");
		expect(view.models).toBe(2);
		expect(view.modelReadiness).toEqual([
			{ id: "a", title: "Model A", gpu: "L4", weights: "cached" },
			{ id: "b", title: "b", weights: "first-run" },
		]);
		expect(JSON.stringify(view)).not.toContain("private-detail");
		expect(view).not.toHaveProperty("baseUrl");
		expect(JSON.stringify(view)).not.toContain("fake-test-key");
		expect(asked.some((url) => url.endsWith("/api/health"))).toBe(true);
		expect(asked.some((url) => url.endsWith("/api/catalog"))).toBe(true);
		expect(asked.some((url) => url.endsWith("/api/stats"))).toBe(true);
	} finally {
		globalThis.fetch = realFetch;
		delete process.env.MODAL_TEST_URL;
		delete process.env.MODAL_TEST_KEY;
	}
});

test("changing the cap updates the existing backend without a health-check deploy", async () => {
	process.env.MODAL_TEST_URL = "https://fake.modal.run";
	process.env.MODAL_TEST_KEY = "fake-test-key";
	const realFetch = globalThis.fetch;
	const asked: string[] = [];
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = String(input);
		asked.push(url);
		if (url.endsWith("/api/daily-cap"))
			return Response.json({ spent_today_usd: 0.42, daily_cap_usd: 3.21 });
		throw new Error(`Unexpected URL ${url}`);
	}) as typeof fetch;
	try {
		const response = await modalRequest("POST", { action: "limit", dailyLimit: 3.21 });
		expect(response.status).toBe(200);
		const view = (await response.json()) as Record<string, unknown>;
		expect(view.ready).toBe(true);
		expect(view.limit).toBe(3.21);
		expect(view.spent).toBe(0.42);
		expect(asked).toEqual(["https://fake.modal.run/api/daily-cap"]);
	} finally {
		globalThis.fetch = realFetch;
		delete process.env.MODAL_TEST_URL;
		delete process.env.MODAL_TEST_KEY;
	}
});

test("a rejected backend cap does not overwrite the saved local cap", async () => {
	await modalRequest("POST", { action: "limit", dailyLimit: 2.35 });
	process.env.MODAL_TEST_URL = "https://fake.modal.run";
	process.env.MODAL_TEST_KEY = "fake-test-key";
	const realFetch = globalThis.fetch;
	try {
		for (const backendResponse of [
			Response.json({ detail: "temporary" }, { status: 500 }),
			Response.json({ daily_cap_usd: 2.35 }),
		]) {
			globalThis.fetch = (async () => backendResponse) as unknown as typeof fetch;
			const response = await modalRequest("POST", { action: "limit", dailyLimit: 9.99 });
			expect(response.status).toBe(400);
			const stored = JSON.parse(fs.readFileSync(path.join(home, "modal-preferences.json"), "utf8")) as { dailyLimit: number };
			expect(stored.dailyLimit).toBe(2.35);
		}
	} finally {
		globalThis.fetch = realFetch;
		delete process.env.MODAL_TEST_URL;
		delete process.env.MODAL_TEST_KEY;
	}
});

test("Settings shows the confirmed managed cap before a network check", async () => {
	const { saveModalConnection, clearModalConnection } = await import("@/modal/connection");
	saveModalConnection({ baseUrl: "https://fake.modal.run", studioKey: "fake-studio-key" }, undefined, 0.25);
	try {
		const view = await (await modalRequest("GET")).json();
		expect(view.configured).toBe(true);
		expect(view.limit).toBe(0.25);
		expect(view.spent).toBeNull();
	} finally {
		clearModalConnection();
	}
});

test("a delayed cap response cannot write to a replacement account", async () => {
	const { saveModalConnection, clearModalConnection } = await import("@/modal/connection");
	const realFetch = globalThis.fetch;
	saveModalConnection({ baseUrl: "https://old.modal.run", studioKey: "old-key" }, undefined, 0.25);
	globalThis.fetch = (async (input: string | URL | Request) => {
		expect(String(input)).toBe("https://old.modal.run/api/daily-cap");
		saveModalConnection({ baseUrl: "https://new.modal.run", studioKey: "new-key" }, undefined, 1.25);
		return Response.json({ daily_cap_usd: 5 });
	}) as typeof fetch;
	try {
		const stale = await modalRequest("POST", { action: "limit", dailyLimit: 5 });
		expect(stale.status).toBe(400);
		const view = await (await modalRequest("GET")).json();
		expect(view.limit).toBe(1.25);
	} finally {
		globalThis.fetch = realFetch;
		clearModalConnection();
	}
});

test("every new Modal UI string has Russian", async () => {
	const { RU } = await import("@/i18n/ru");
	const words = [
		"Modal token ID",
		"Modal token secret",
		"Paste token ID",
		"Paste token secret",
		"Daily spend limit",
		"Spent today: {spent} / {limit}",
		"One private deployment for every AI model. Tokens are stored by the Mac app and are never shown.",
		"Not connected",
		"Deploying…",
		"Ready",
		"Connection error",
		"Connect",
		"Retry",
		"Disconnect",
		"Both Modal tokens are required.",
		"Enter 0 or a daily limit of at least $0.01.",
		"Modal could not be disconnected. Try again.",
		"The tokens were saved, but the Mac app has not shared them yet. Retry.",
		"Modal connected, but its health check failed.",
	];
	expect(words.filter((word) => !RU[word])).toEqual([]);
});
