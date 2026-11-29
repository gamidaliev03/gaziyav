import { describe, expect, test } from "bun:test";
import { apply3, convert, eetf, hlgInverseOetf, hlgOetf, hlgToNits, linearToSrgb, nitsToHlg, outputPlan, pqDecode, pqEncode, resolveStandard, shade, srgbToLinear } from "../colour";
import { displayLayout } from "../host";
import { parseCube, sampleLut, toHalf } from "../lut";
import { LAYOUTS } from "@/editor/panel-store";
import { uniformData, UNIFORM_BYTES } from "../wgsl";

const XDR = { hdr: { potential: 16, now: 1.2, reference: 0 } };
const SDR = { hdr: { potential: 1, now: 1, reference: 0 } };

describe("transfer functions", () => {
	test("PQ: 100 / 203 / 1000 cd/m² (ITU-R BT.2100, the numbers in engine-colour.md)", () => {
		expect(pqEncode(100)).toBeCloseTo(0.508078, 5);
		expect(pqEncode(203)).toBeCloseTo(0.580689, 5);
		expect(pqEncode(1000)).toBeCloseTo(0.751827, 5);
		for (const n of [0.5, 10, 203, 1000, 4000]) expect(pqDecode(pqEncode(n))).toBeCloseTo(n, 3);
	});
	test("HLG: 75 % signal is the reference white, 203 cd/m² on a 1000 cd/m² display (BT.2408)", () => {
		const grey = hlgToNits([0.75, 0.75, 0.75], 1000);
		expect(grey[0]).toBeGreaterThan(200);
		expect(grey[0]).toBeLessThan(206);
		for (const s of [0.1, 0.5, 0.75, 0.9]) expect(hlgOetf(hlgInverseOetf(s))).toBeCloseTo(s, 6);
		const back = nitsToHlg(hlgToNits([0.3, 0.6, 0.8], 1000), 1000);
		expect(back[0]).toBeCloseTo(0.3, 4);
		expect(back[2]).toBeCloseTo(0.8, 4);
	});
	test("sRGB round trip, sign kept for the extended range", () => {
		for (const v of [-0.4, 0, 0.02, 0.5, 1, 2.5]) expect(linearToSrgb(srgbToLinear(v))).toBeCloseTo(v, 6);
	});
	test("primaries: Rec.709 → Rec.2020 → P3 is Rec.709 → P3; white stays white", () => {
		const a = apply3(convert("rec709", "p3"), [0.2, 0.5, 0.9]);
		const b = apply3(convert("rec2020", "p3"), apply3(convert("rec709", "rec2020"), [0.2, 0.5, 0.9]));
		for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i], 6);
		const w = apply3(convert("rec709", "p3"), [1, 1, 1]);
		for (const v of w) expect(v).toBeCloseTo(1, 6);
		// the known matrix (SMPTE EG 432-1): first row of 709 → P3
		expect(convert("rec709", "p3")[0]).toBeCloseTo(0.8225, 3);
	});
	test("BT.2390 roll-off: untouched under the knee, never above the target, monotonic", () => {
		expect(eetf(100, 1000, 600)).toBeCloseTo(100, 1);
		let last = 0;
		for (let n = 0; n <= 1000; n += 25) {
			const v = eetf(n, 1000, 600);
			expect(v).toBeLessThanOrEqual(600.5);
			expect(v).toBeGreaterThanOrEqual(last - 1e-6);
			last = v;
		}
		expect(eetf(1000, 1000, 2000)).toBe(1000);
	});
});

describe("the output plan of a display", () => {
	test("sRGB: the code values untouched (both screens show the same frame identically)", () => {
		const p = outputPlan("srgb", SDR);
		expect(p.canvas).toEqual({ colorSpace: "srgb", toneMapping: "standard" });
		expect(shade([0.25, 0.5, 0.75], p)).toEqual([0.25, 0.5, 0.75]);
	});
	test("Rec.709 2.4: darker mids than sRGB, white and black the same", () => {
		const p = outputPlan("rec709", SDR);
		const mid = shade([0.5, 0.5, 0.5], p)[0];
		expect(mid).toBeLessThan(0.5);
		expect(shade([1, 1, 1], p)[0]).toBeCloseTo(1, 5);
		expect(shade([0, 0, 0], p)[0]).toBeCloseTo(0, 6);
	});
	test("HDR PQ 1000 on the XDR: extended range, reference white at the display's SDR white, highlights above it", () => {
		const p = outputPlan("pq1000", XDR, "pq");
		expect(p.canvas).toEqual({ colorSpace: "display-p3", toneMapping: "extended" });
		expect(p.canvasWhite).toBe(203);
		expect(p.headroom).toBeCloseTo(1000 / 203, 4);
		const white = shade([pqEncode(203), pqEncode(203), pqEncode(203)], p)[0];
		expect(white).toBeCloseTo(1, 2);
		const peak = shade([pqEncode(1000), pqEncode(1000), pqEncode(1000)], p)[0];
		expect(peak).toBeGreaterThan(1.5); // > 1: brighter than SDR white (EDR); encoded with the sRGB curve
		expect(srgbToLinear(peak)).toBeCloseTo(1000 / 203, 1);
	});
	test("an SDR project in a PQ container: SDR white lands on reference white (as the HDR export puts it)", () => {
		const p = outputPlan("pq1000", XDR, "sdr");
		expect(shade([1, 1, 1], p)[0]).toBeCloseTo(1, 2);
	});
	test("HDR on a display with no headroom: the roll-off brings 1000 cd/m² into its SDR range", () => {
		const p = outputPlan("pq1000", SDR, "pq");
		expect(p.headroom).toBe(1);
		expect(p.canvas.toneMapping).toBe("standard");
		expect(shade([pqEncode(1000), pqEncode(1000), pqEncode(1000)], p)[0]).toBeLessThanOrEqual(1.0001);
	});
	test("a reference mode (EDR reference > 0): 1.0 is 100 cd/m²", () => {
		const p = outputPlan("pq1000", { hdr: { potential: 16, now: 16, reference: 10 } }, "pq");
		expect(p.canvasWhite).toBe(100);
		expect(srgbToLinear(shade([pqEncode(100), pqEncode(100), pqEncode(100)], p)[0])).toBeCloseTo(1, 2);
	});
	test("«Авто»: SDR project → the display's own SDR standard; HDR project on an HDR display → HDR", () => {
		expect(resolveStandard("auto", XDR, { hdr: null }, "srgb")).toBe("srgb");
		expect(resolveStandard("auto", SDR, { hdr: null }, "rec709")).toBe("rec709");
		expect(resolveStandard("auto", XDR, { hdr: "pq" })).toBe("pq1000");
		expect(resolveStandard("auto", XDR, { hdr: "hlg" })).toBe("hlg");
		expect(resolveStandard("auto", SDR, { hdr: "pq" }, "srgb")).toBe("srgb");
		expect(resolveStandard("p3d65", XDR, { hdr: null })).toBe("p3d65");
	});
	test("the uniform buffer has the WGSL layout's size", () => {
		expect(uniformData(outputPlan("rec709", SDR), { lutOn: false, lutSize: 2, lutMin: [0, 0, 0], lutMax: [1, 1, 1], falseColor: false, zebra: 0 }).byteLength).toBe(UNIFORM_BYTES);
	});
});

describe("calibration LUT (.cube)", () => {
	const identity = (n: number) => {
		const rows: string[] = [`TITLE "id"`, `LUT_3D_SIZE ${n}`];
		for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) rows.push(`${r / (n - 1)} ${g / (n - 1)} ${b / (n - 1)}`);
		return rows.join("\n");
	};
	test("a 3D LUT: read, red fastest, trilinear", () => {
		const lut = parseCube(identity(5));
		expect(lut?.size).toBe(5);
		const v = sampleLut(lut!, [0.3, 0.6, 0.9]);
		expect(v[0]).toBeCloseTo(0.3, 5);
		expect(v[1]).toBeCloseTo(0.6, 5);
		expect(v[2]).toBeCloseTo(0.9, 5);
	});
	test("a 1D LUT becomes a 3D one; a broken file is refused", () => {
		const lut = parseCube(["LUT_1D_SIZE 2", "0 0 0", "0.5 1 1"].join("\n"));
		expect(lut?.size).toBe(33);
		expect(sampleLut(lut!, [1, 1, 1])[0]).toBeCloseTo(0.5, 4);
		expect(parseCube("LUT_3D_SIZE 3\n0 0 0\n")).toBeNull();
	});
	test("half floats", () => {
		expect(toHalf(1)).toBe(0x3c00);
		expect(toHalf(0)).toBe(0);
		expect(toHalf(-2)).toBe(0xc000);
		expect(toHalf(0.5)).toBe(0x3800);
	});
});

describe("the main screen's arrangement without the panels on a second display", () => {
	test("«Монтаж» (player and inspector away): Media over the timeline", () => {
		const out = displayLayout(LAYOUTS.default, ["player", "details"]);
		expect(JSON.stringify(out)).not.toContain('"player"');
		expect(JSON.stringify(out)).not.toContain('"details"');
		expect(JSON.stringify(out)).toContain('"media"');
		expect(JSON.stringify(out)).toContain('"timeline"');
	});
	test("«Монитор» (player away) in the Vertical layout: the player's column goes, the rest is the layout's own rows", () => {
		const out = displayLayout(LAYOUTS.vertical, ["player"]);
		expect(JSON.stringify(out)).not.toContain('"player"');
		expect(out && "group" in out ? out.group : "").toBe("rows");
	});
	test("a group that lost an item gets its own id (its sizes kept apart)", () => {
		const out = displayLayout(LAYOUTS.default, ["player"]);
		expect(JSON.stringify(out)).toContain("top~player");
	});
	test("nothing away: the very same layout", () => {
		expect(displayLayout(LAYOUTS.media, [])).toBe(LAYOUTS.media);
	});
});
