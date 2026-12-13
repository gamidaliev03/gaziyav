import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

// Execute the static page handlers without a browser or a worker.
function openPage(rows) {
	const html = readFileSync(new URL("index.html", import.meta.url), "utf8");
	const elements = {};
	assert.match(html, /id="copy"[^>]*aria-describedby="note"/);
	assert.match(html, /id="note"/);
	const element = () => ({
		replaceChildren(...items) { this.children = items; },
		append(...items) { this.textContent = items.map(item => item.textContent).join(" "); },
		setAttribute() {}, removeAttribute() {}, focus() {}, scrollIntoView() {},
	});
	const document = {
		documentElement: {},
		getElementById: key => elements[key] ??= element(),
		createElement: element,
		querySelectorAll: () => [...html.matchAll(/<\w+[^>]*?\bid="(\w+)"[^>]*?\bdata-k="(\w+)"/g)].map(([, key, k]) => {
			const node = document.getElementById(key);
			node.dataset = { k };
			return node;
		}),
	};
	const source = readFileSync(new URL("page.js", import.meta.url), "utf8");
	runInNewContext(source + '\nfiles = batch.map(() => ({ name: "input.srt" })); results = batch; render();', {
		document, URLSearchParams, location: { protocol: "file:" }, Option: class {}, batch: rows, clearTimeout,
	});
	return elements;
}

test("copy note follows the selected file and language without changing the original count", () => {
	const overlap = { cue: 2, atMs: 2000, kind: "overlap", fixed: true };
	const repeat = { cue: 3, atMs: 4000, kind: "duplicate", fixed: false };
	const ui = openPage([
		{ count: 3, issues: [overlap, repeat], output: "copy" },
		{ count: 2, issues: [overlap], output: "copy" },
		{ count: 3, issues: [repeat], output: null },
	]);
	assert.equal(ui.info.textContent, "Реплик 3 · Замечаний 2");
	assert.equal(ui.note.hidden, false);
	assert.match(ui.note.textContent, /Исправлено в копии — 1\. Осталось замечаний — 1\./);
	ui.lang.onclick();
	assert.match(ui.note.textContent, /Fixed in the copy — 1\. Issues left — 1\./);
	ui.picker.onchange({ target: { value: "1" } });
	assert.match(ui.note.textContent, /Issues left — 0\./);
	ui.picker.onchange({ target: { value: "2" } });
	assert.equal(ui.note.hidden, true);
	assert.equal(ui.note.textContent, "");
	ui.picker.onchange({ target: { value: "0" } });
	ui.reset.onclick();
	assert.equal(ui.note.hidden, true);
	assert.equal(ui.note.textContent, "");
});

test("count every issue, including those past the first 40 and multiple issues on one cue", () => {
	const issues = Array.from({ length: 41 }, (_, i) => ({ cue: i + 1, atMs: i * 1000, kind: "fast", fixed: false }));
	issues.push({ cue: 41, atMs: 40000, kind: "overlap", fixed: true });
	const ui = openPage([{ count: 41, issues, output: "copy" }]);
	assert.equal(ui.rows.children.length, 40);
	assert.match(ui.note.textContent, /Исправлено в копии — 1\. Осталось замечаний — 41\./);
	ui.more.onclick();
	assert.equal(ui.rows.children.length, 42);
	assert.match(ui.note.textContent, /Осталось замечаний — 41\./);
});

test("issue hints identify the shortened cue and keep unresolved overlaps manual", () => {
	const overlap = { cue: 2, atMs: 2000, kind: "overlap", fixed: true };
	const outside = { cue: 2, atMs: 2000, kind: "outside", fixed: true };
	const ui = openPage([
		{ count: 2, issues: [overlap, outside], output: "copy" },
		{ count: 2, issues: [{ ...overlap, fixed: false }], output: null },
	]);
	assert.match(ui.rows.children[0].textContent, /#2 .*реплика №1/i);
	assert.match(ui.rows.children[1].textContent, /реплика №2/i);
	ui.lang.onclick();
	assert.match(ui.rows.children[0].textContent, /Cue #1 now ends earlier/);
	ui.picker.onchange({ target: { value: "1" } });
	assert.match(ui.rows.children[0].textContent, /Review manually/);
	assert.doesNotMatch(ui.rows.children[0].textContent, /ends earlier/);
});

test("preserve original SRT block numbers when a repair trims the previous cue", () => {
	const overlap = { cue: 2, atMs: 2000, kind: "overlap", fixed: true };
	const ui = openPage([{
		count: 2, format: "srt", issues: [overlap],
		output: "\uFEFF0020\r\n00:00:00,000 --> 00:00:02,000\r\nOne\r\n\r\n27\r\n00:00:02,000 --> 00:00:04,000\r\nTwo",
	}]);
	assert.match(ui.rows.children[0].textContent, /#27 .*реплика №0020/i);
	ui.lang.onclick();
	assert.match(ui.rows.children[0].textContent, /Cue #0020 now ends earlier/);
});

test("distinguish overlapping SRT blocks with the same number in both languages", () => {
	const ui = openPage([{
		count: 2, format: "srt", issues: [{ cue: 2, atMs: 2000, kind: "overlap", fixed: true }],
		output: "27\n00:00:00,000 --> 00:00:02,000\nOne\n\n27\n00:00:02,000 --> 00:00:04,000\nTwo",
	}]);
	assert.match(ui.rows.children[0].textContent, /#27 \(блок 2\).*№27 \(блок 1\)/);
	ui.lang.onclick();
	assert.match(ui.rows.children[0].textContent, /#27 \(block 2\).*Cue #27 \(block 1\)/);
});
