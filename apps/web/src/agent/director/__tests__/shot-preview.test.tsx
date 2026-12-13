import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { MediaAsset } from "@/media/types";
import { ShotPreview } from "../shot-preview";

function source(id: string, thumbnailUrl?: string): MediaAsset {
	return {
		id,
		type: "video",
		name: `Take ${id}.mp4`,
		file: new File([id], `${id}.mp4`),
		url: "blob:original-video",
		thumbnailUrl,
	};
}

function plan(assets: MediaAsset[]) {
	return {
		byId: new Map(assets.map((a) => [a.id, a])),
		fps: 30,
		sources: assets,
		plan: { shots: assets.map(({ id }, i) => ({ id, frames: 45, at: 45 * i, from: 30 * 59 })) },
	};
}

test("storyboard renders safe thumbnails and both cut and source time ranges", () => {
	const draft = plan([
		source("1", "blob:thumbnail"),
		source("2", "data:image/webp;base64,AAAA"),
		source("3", "https://invalid.example/image.jpg"),
		source("4", "data:image/svg+xml;base64,AAAA"),
		source("5", "data:video/mp4;base64,AAAA"),
	]);
	const html = renderToStaticMarkup(<ShotPreview draft={draft} ru />);
	expect(html.match(/<img /g)).toHaveLength(2);
	expect(html).toContain('src="blob:thumbnail"');
	expect(html).toContain('src="data:image/webp;base64,AAAA"');
	expect(html).not.toMatch(/invalid\.example|original-video|<video|svg\+xml|data:video/);
	expect(html).toContain("Раскадровка");
	expect(html).toContain("1.5 с");
	expect(html).toContain("0:00.00–0:01.50");
	expect(html).toContain("0:59.00–1:00.50");
});

test("new thumbnails belong to the original source file only", () => {
	const file = source("a");
	const draft = plan([file]);
	const late = { ...file, thumbnailUrl: "blob:late" };
	const preview = (asset: MediaAsset) => renderToStaticMarkup(<ShotPreview draft={draft} assets={[asset]} ru={false} />);
	expect(preview(late)).toContain('src="blob:late"');
	expect(preview(source("a", "blob:replacement"))).not.toContain("<img");
});

test("assistant source numbers survive reordering and a single frame stays visible", () => {
	const draft = plan([source("a"), source("b")]);
	draft.sources.reverse();
	draft.fps = 240;
	draft.plan.shots[0].frames = 1;
	const html = renderToStaticMarkup(<ShotPreview draft={draft} ru={false} />);
	expect(html).toContain('data-shot-source="2"');
	expect(html).toContain("0.004 s");
	expect(html).toContain("0:00.000–0:00.004");
});

test("long cuts keep every shot reachable with one tab stop and bounded initial image work", () => {
	const draft = plan(Array.from({ length: 120 }, (_, n) => source(String(n), "blob:thumbnail-" + n)));
	const html = renderToStaticMarkup(<ShotPreview draft={draft} ru={false} />);
	expect(html.match(/role="tab"/g)).toHaveLength(120);
	expect(html.match(/tabindex="0"/gi)).toHaveLength(1);
	expect(html.match(/<img /g)).toHaveLength(8);
	expect(html).toContain("Shot 120 of 120");
	expect(html).toContain("Storyboard");
	expect(html).toContain("1.5 s");
});
