// The wave strip of a sound row: it is always drawn (a quiet placeholder until the real bars are known), the played
// part is filled, the playhead says where the sound is, and the strip is its own drag source (so a press dragged along
// it scrubs instead of picking the row up).
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BARS, barsOf } from "@/library/bars";
import { barPath, WaveStrip } from "@/sounds/components/wave-strip";
import { waveFraction } from "@/sounds/components/wave-seek";

const swell = new Float32Array(4800);
for (let i = 0; i < swell.length; i++) swell[i] = Math.sin(i / 4) * Math.abs(Math.sin((3 * Math.PI * i) / swell.length));
const PEAKS = barsOf(swell);
const paths = (html: string) => [...html.matchAll(/<path d="([^"]+)" class="([^"]+)"/g)].map((m) => ({ bars: (m[1].match(/M/g) ?? []).length, cls: m[2], heights: new Set([...m[1].matchAll(/0v([\d.]+)a/g)].map((x) => x[1])).size }));

describe("the wave strip", () => {
	test("a row without bars yet: the strip is there, with the flat placeholder", () => {
		const html = renderToStaticMarkup(<WaveStrip peaks={null} />);
		expect(html).toContain('data-library-wave-seek=""');
		expect(html).toContain('data-library-wave="pending"');
		const p = paths(html);
		expect(p.length).toBe(1);
		expect(p[0].bars).toBe(BARS);
		expect(p[0].heights).toBe(1);
		expect(p[0].cls).toContain("fill-muted-foreground/25");
		expect(html).not.toContain("data-library-wave-playhead");
	});

	test("real bars: 48 of different heights, nothing filled while it is still", () => {
		const html = renderToStaticMarkup(<WaveStrip peaks={PEAKS} />);
		expect(html).toContain('data-library-wave="still"');
		const p = paths(html);
		expect(p.length).toBe(1);
		expect(p[0].bars).toBe(BARS);
		expect(p[0].heights).toBeGreaterThan(5);
		expect(p[0].cls).toContain("fill-muted-foreground/45");
	});

	test("playing: the played half is filled and the playhead stands at the point", () => {
		const html = renderToStaticMarkup(<WaveStrip peaks={PEAKS} progress={0.5} playing />);
		expect(html).toContain('data-library-wave="playing"');
		expect(html).toContain('data-library-wave-playhead="500"');
		expect(html).toContain("left:50%");
		const p = paths(html);
		expect(p.map((x) => x.bars)).toEqual([BARS / 2, BARS / 2]);
		expect(p[0].cls).toContain("fill-primary");
	});

	test("the placeholder fills and shows the playhead too (a sound plays before its bars are known)", () => {
		const html = renderToStaticMarkup(<WaveStrip peaks={null} progress={0.25} playing />);
		expect(html).toContain('data-library-wave="pending"');
		expect(html).toContain('data-library-wave-playhead="250"');
		expect(paths(html).map((x) => x.bars)).toEqual([12, 36]);
	});

	test("an unreadable wave is drawn as the placeholder, never as nothing", () => {
		const html = renderToStaticMarkup(<WaveStrip peaks={"not a wave !!"} />);
		expect(html).toContain('data-library-wave="pending"');
		expect(paths(html)[0].bars).toBe(BARS);
	});

	test("the strip is its own drag source (the row around it is not picked up from here)", () => {
		expect(renderToStaticMarkup(<WaveStrip peaks={null} />)).toContain('draggable="true"');
	});

	test("a progress outside 0…1 stays inside the strip", () => {
		expect(renderToStaticMarkup(<WaveStrip peaks={PEAKS} progress={7} playing />)).toContain('data-library-wave-playhead="1000"');
		expect(renderToStaticMarkup(<WaveStrip peaks={PEAKS} progress={-3} playing />)).toContain('data-library-wave-playhead="0"');
	});
});

describe("a bar and a point of the strip", () => {
	test("a bar is never lower than 2 of 24 and never taller than 22", () => {
		expect(barPath(0, 0)).toBe("M0 12a1 1 0 0 1 2 0v0a1 1 0 0 1-2 0z");
		expect(barPath(2, 1)).toBe("M6 2a1 1 0 0 1 2 0v20a1 1 0 0 1-2 0z");
		expect(barPath(2, 9)).toBe(barPath(2, 1));
	});

	test("where the pointer is, as a share of the sound", () => {
		expect(waveFraction(160, 100, 100)).toBeCloseTo(0.6);
		expect(waveFraction(50, 100, 100)).toBe(0);
		expect(waveFraction(900, 100, 100)).toBe(1);
		expect(waveFraction(10, 0, 0)).toBe(0);
	});
});
