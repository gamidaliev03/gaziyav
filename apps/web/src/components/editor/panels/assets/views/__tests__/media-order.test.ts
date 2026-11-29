import { describe, expect, test } from "bun:test";
import { groupByTopic, topicSearchWords } from "../../topics";
import { groupByKind, groupWithPending, kindHeading } from "../media-groups";
import { mediaFieldsOf, spokenByMedia } from "../media-search-fields";
import { nextWebSelection } from "../web-selection";

describe("topics as headings inside the list (WISHES 109)", () => {
	const items = [
		{ id: "a", topics: ["fitness", "music"] },
		{ id: "b", topics: [] },
		{ id: "c", topics: ["music"] },
		{ id: "d", topics: ["weird"] },
		{ id: "e", topics: ["fitness"] },
	];
	const groups = groupByTopic(items, (i) => i.topics[0], ["music", "fitness"]);
	test("no-topic items first without a heading, then the topics in the given order, an unknown one after", () => {
		expect(groups.map((g) => g.topic)).toEqual([null, "music", "fitness", "weird"]);
	});
	test("an item stands once, under its first topic, in the list's own order", () => {
		expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([["b"], ["c"], ["a", "e"], ["d"]]);
		expect(groups.flatMap((g) => g.items).length).toBe(items.length);
	});
	test("a tile's topics are search words in both languages", () => {
		expect(topicSearchWords(["music"], (t) => "Music", (s) => (s === "Music" ? "Музыка" : s))).toEqual(["music", "Music", "Музыка"]);
	});
});

describe("Media by kind (WISHES 110)", () => {
	test("Video, Photos, Audio, then the other kinds; order kept inside", () => {
		const items = [
			{ n: 1, k: "audio" },
			{ n: 2, k: "image" },
			{ n: 3, k: "video" },
			{ n: 4, k: "image" },
			{ n: 5, k: "model3d" },
		];
		const groups = groupByKind(items, (i) => i.k);
		expect(groups.map((g) => g.kind)).toEqual(["video", "image", "audio", "model3d"]);
		expect(groups[1].items.map((i) => i.n)).toEqual([2, 4]);
		expect(groups.map((g) => kindHeading(g.kind))).toEqual(["Video", "Photos", "Audio", "Other"]);
	});
	test("an item on its way stands in its kind's group, even when that group has nothing else yet", () => {
		const groups = groupWithPending([{ id: "v", type: "video" }], [{ job: "pic", type: "image" }], (a) => a.type, (p) => p.type);
		expect(groups.map((g) => [g.kind, g.assets.length, g.pending.length])).toEqual([
			["video", 1, 0],
			["image", 0, 1],
		]);
	});
});

describe("what Media's search knows (WISHES 111)", () => {
	const tracks = {
		main: { elements: [{ id: "el1", type: "video", mediaId: "m1" }] },
		overlay: [
			{
				elements: [
					{ id: "c1", type: "text", params: { content: "Привет всем", "caption.source": "el1" } },
					{ id: "c2", type: "text", params: { content: "сегодня кофе", "caption.source": "el1" } },
					{ id: "t1", type: "text", params: { content: "Just a title" } },
				],
			},
		],
		audio: [],
	};
	test("the words of the captions heard in a clip belong to that clip's media", () => {
		const spoken = spokenByMedia([{ tracks }]);
		expect(spoken.get("m1")?.split(" ").sort()).toEqual(["всем", "кофе", "привет", "сегодня"]);
		expect(spoken.size).toBe(1);
	});
	test("an asset's fields: length only for clips, generated, web title, prompt", () => {
		const f = mediaFieldsOf({ id: "m1", name: "a.mp4", type: "video", duration: 12, origin: "result", attribution: { title: "Ocean" } }, new Map([["m1", "кофе"]]), () => "a calm sea");
		expect(f).toEqual({ name: "a.mp4", kind: "video", seconds: 12, generated: true, titles: ["Ocean"], prompt: "a calm sea", spoken: "кофе" });
		expect(mediaFieldsOf({ id: "p", name: "p.png", type: "image", duration: 5 }, new Map()).seconds).toBeUndefined();
	});
});

describe("found pictures select as Media tiles do (WISHES 112)", () => {
	const order = ["a", "b", "c", "d"];
	test("a click picks one, ⌘ adds and removes, ⇧ the run from the anchor", () => {
		let s = nextWebSelection({ order, picked: [], anchor: null, id: "b", toggle: false, range: false });
		expect(s).toEqual({ picked: ["b"], anchor: "b" });
		s = nextWebSelection({ order, picked: s.picked, anchor: s.anchor, id: "d", toggle: false, range: true });
		expect(s.picked).toEqual(["b", "c", "d"]);
		s = nextWebSelection({ order, picked: s.picked, anchor: s.anchor, id: "c", toggle: true, range: false });
		expect(s).toEqual({ picked: ["b", "d"], anchor: "c" });
		s = nextWebSelection({ order, picked: s.picked, anchor: s.anchor, id: "a", toggle: true, range: false });
		expect(s.picked).toEqual(["a", "b", "d"]);
		s = nextWebSelection({ order, picked: s.picked, anchor: s.anchor, id: "c", toggle: false, range: false });
		expect(s.picked).toEqual(["c"]);
	});
});
