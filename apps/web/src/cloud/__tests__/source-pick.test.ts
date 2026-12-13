import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, MISSING_REFERENCE, resolveSourceUpload, type Source, sourceKey, SourcePick } from "../components/source-pick";

test("references to different pieces of the same Media file upload separately", () => {
	const asset: Source = { from: "media", id: "clip" };
	const first: Source = { ...asset, trim: { from: 1.001, length: 5 } };
	const next: Source = { ...asset, trim: { from: 1.006, length: 5 } };
	const longer: Source = { ...first, trim: { from: 1.001, length: 5.001 } };
	const keys = [asset, first, next, longer].map(sourceKey);
	expect(new Set(keys).size).toBe(4);
	expect(sourceKey({ ...first })).toBe(keys[1]);
});

test("the same timeline piece is reused across handover and explicit selection", () => {
	const trim = { from: 1.001, length: 5 };
	const row: Source = { from: "clip", elementId: "element", mediaId: "clip", name: "clip.mp4", type: "video", trim };
	const handed: Source = { from: "media", id: "clip", trim };
	expect(sourceKey(row)).toBe(sourceKey(handed));
	expect(sourceKey({ ...row, trim: { ...trim, from: 1.004 } })).not.toBe(sourceKey(row));
});

const editor = {
	media: { getAssets: () => [{ id: "clip", type: "video", duration: 5 }] },
} as Parameters<typeof describe>[0];

test("a saved timeline frame keeps its source time and picture identity", () => {
	const frame: Source = { from: "frame", mediaId: "clip", name: "Piece · 1.50s.png", at: 1.5 };
	const restored = JSON.parse(JSON.stringify(frame)) as Source;
	expect(describe(editor, restored, "image")).toEqual({ name: frame.name });
	expect(describe(editor, restored, "video")).toBeNull();
	expect(describe(editor, { ...frame, at: 5 }, "image")).toBeNull();
	expect(sourceKey(restored)).toBe(sourceKey(frame));
	expect(sourceKey({ ...frame, at: 1.75 })).not.toBe(sourceKey(frame));
});

test("old drafts with a serialized File ask for a replacement before upload", async () => {
	const picked: Source = { from: "file", file: new File(["frame"], "frame.png", { type: "image/png" }), timelineFrame: true };
	const restored = JSON.parse(JSON.stringify(picked)) as Source;
	expect(describe(editor, picked, "image")?.name).toBe("frame.png");
	expect(describe(editor, restored, "image")).toBeNull();
	expect(sourceKey(restored)).toBe("");
	await expect(resolveSourceUpload(editor, restored, MISSING_REFERENCE)).rejects.toThrow(MISSING_REFERENCE);
});

test("SourcePick preserves data-source-* hooks on classic and renders single-+ compact variant cleanly", () => {
	const classicHtml = renderToStaticMarkup(
		createElement(SourcePick, {
			type: "image",
			value: null,
			onChange: () => {},
			placeholder: "Start frame",
			field: "start",
		}),
	);
	expect(classicHtml).toContain('data-source-pick="start"');
	expect(classicHtml).toContain('data-source-media="start"');
	expect(classicHtml).toContain('data-source-timeline="start"');
	expect(classicHtml).toContain('data-source-file="start"');

	const compactEmpty = renderToStaticMarkup(
		createElement(SourcePick, {
			type: "image",
			value: null,
			onChange: () => {},
			placeholder: "Start frame",
			field: "start",
			variant: "compact",
		}),
	);
	expect(compactEmpty).toContain('data-source-pick="start"');
	expect(compactEmpty).toContain("data-attachment-add");
	expect(compactEmpty).not.toContain("data-reference-dropzone");
	expect(compactEmpty).not.toContain('data-source-media="start"');

	const file = new File(["img"], "frame.png", { type: "image/png" });
	const compactFilled = renderToStaticMarkup(
		createElement(SourcePick, {
			type: "image",
			value: { from: "file", file },
			onChange: () => {},
			placeholder: "Start frame",
			field: "start",
			variant: "compact",
		}),
	);
	expect(compactFilled).toContain('data-reference-preview=""');
	expect(compactFilled).toContain("frame.png");
	expect(compactFilled).toContain('data-source-replace="start"');
	expect(compactFilled).toContain("data-remove-reference");
	expect(compactFilled).not.toContain("<video");
});
