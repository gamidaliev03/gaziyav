import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { dragOutPath, dragOutReady } from "../drag-out";

// A Media item dragged out of the window lands in Finder (or a chat) as the file on disk, named as Media shows it.
// A renamed item must therefore get a copy of its own: the copy made under the old name is not the item any more.

const g = globalThis as unknown as { window?: unknown; fetch?: unknown };
let calls: string[] = [];
const realFetch = g.fetch;
const realWindow = g.window;

beforeEach(() => {
	calls = [];
	g.window = { studioApp: { startDrag: () => {} } };
	g.fetch = (async (url: string) => {
		calls.push(String(url));
		const name = new URL(String(url), "http://localhost").searchParams.get("name") ?? "";
		return { ok: true, json: async () => ({ path: `/tmp/drag/${name}` }) };
	}) as unknown as typeof fetch;
});

afterEach(() => {
	g.fetch = realFetch;
	g.window = realWindow;
});

describe("a Media item dragged out", () => {
	test("the copy is made once, under the name Media shows", async () => {
		const file = new File(["abc"], "clip.mp4");
		const item = { id: "asset-a", name: "sunset.mp4", file };
		expect(await dragOutReady(item)).toBe("/tmp/drag/sunset.mp4");
		expect(calls.length).toBe(1);
		// the next drag finds the copy that is already there
		expect(await dragOutReady(item)).toBe("/tmp/drag/sunset.mp4");
		expect(calls.length).toBe(1);
	});

	test("a renamed item gets its own copy: the drag out takes the new name", async () => {
		const file = new File(["abc"], "clip.mp4");
		const before = { id: "asset-b", name: "old.mp4", file };
		expect(await dragOutReady(before)).toBe("/tmp/drag/old.mp4");

		const renamed = { id: "asset-b", name: "new.mp4", file };
		expect(await dragOutReady(renamed)).toBe("/tmp/drag/new.mp4");
		expect(calls.length).toBe(2);
		// the new copy is what the drag out takes; the old one is not handed out any more
		expect(dragOutPath(renamed)).toBe("/tmp/drag/new.mp4");
		expect(dragOutPath(before)).toBeNull();
	});
});
