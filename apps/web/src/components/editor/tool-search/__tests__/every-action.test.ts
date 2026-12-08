// ⌘K finds every command (register C1): each listed action of definitions.ts, typed by its Russian name (the ⌘/
// table's, without its note in brackets) or its English one, is among the hits — from the generated index.
import { beforeAll, describe, expect, test } from "bun:test";
import { ACTIONS } from "@/actions/definitions";
import { withoutNote } from "@/actions/names";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { ru } from "@/i18n/ru";

let ALL: typeof import("../tools").COMMANDS;
let findTools: typeof import("../tools").findTools;
beforeAll(async () => {
	await installOpenCutWasm();
	const m = await import("../tools");
	findTools = m.findTools;
	ALL = [...m.CLIP_TOOLS, ...m.PLACES, ...m.COMMANDS];
});

const listed = (Object.keys(ACTIONS) as Array<keyof typeof ACTIONS>).filter((a) => !(ACTIONS[a] as { hidden?: boolean }).hidden);
const hits = (q: string, action: string) => findTools(q, 12).some((t) => t.target.kind === "action" && t.target.action === action);

describe("⌘K: every action", () => {
	// one function, one row (w138 O5: «Lipsync» was listed twice): over every list ⌘K searches
	test("each listed action is a command once", () => {
		const ids = ALL.flatMap((t) => (t.target.kind === "action" ? [t.target.action] : []));
		for (const a of listed) expect(ids.filter((x) => x === a).length).toBe(1);
	});
	test("found by its Russian and its English name", () => {
		const missing: string[] = [];
		for (const a of listed) {
			const name = ACTIONS[a].description;
			if (!hits(withoutNote(ru(name)), a)) missing.push(`ru «${withoutNote(ru(name))}» → ${a}`);
			if (!hits(withoutNote(name), a)) missing.push(`en «${withoutNote(name)}» → ${a}`);
		}
		expect(missing).toEqual([]);
	}, 60_000);
	test("the words people type: разделить, удалить, экспорт, отменить, магнит, маркер, дублировать, обрезка, заморозить, сочетания", () => {
		const want: Array<[string, string]> = [["разделить", "split"], ["удалить", "delete-selected"], ["экспорт", "export-project"], ["отменить", "undo"], ["магнит", "toggle-ripple-editing"], ["маркер", "toggle-bookmark"], ["дублировать", "duplicate-selected"], ["обрезка", "trim-end-earlier"], ["заморозить", "freeze-frame"], ["сочетания", "show-shortcuts"]];
		expect(want.filter(([q, a]) => !hits(q, a))).toEqual([]);
	});
	test("the shared assistant commands have neutral labels and can still be found by Claude", () => {
		const stop = ALL.find((tool) => tool.id === "agent-stop");
		expect(stop).toMatchObject({ title: "Stop assistant", where: "Header · Editing assistant" });
		expect(ru(stop!.title)).toBe("Остановить помощника");
		expect(hits("stop claude", "agent-stop")).toBe(true);
	});
	// share, and the second names they once had, which no row may carry again
	test("one name for one thing: no second name in ⌘K", () => {
		const SECOND: Record<string, string> = { Blend: "Opacity", "Auto color": "AI color correction", Level: "Volume" };
		expect(ALL.filter((t) => SECOND[t.title]).map((t) => `${t.id}: «${t.title}» (say «${SECOND[t.title]}»)`)).toEqual([]);
		expect(ALL.find((t) => t.target.kind === "section" && t.target.sections.includes("opacity@basic"))?.title).toBe("Opacity");
		// a section is never offered twice under the same name
		const seen = new Map<string, number>();
		for (const t of ALL) if (t.target.kind === "section") seen.set(`${t.target.sections.join(",")}|${t.title}`, (seen.get(`${t.target.sections.join(",")}|${t.title}`) ?? 0) + 1);
		expect([...seen].filter(([, n]) => n > 1).map(([k]) => k)).toEqual([]);
	});
});
