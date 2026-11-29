import { describe, expect, test } from "bun:test";
import { isDeep, isInterlaced, parseMediaProbe, pixelAlpha, pixelBits, pixelChroma } from "../probe";

// Shapes as the bundled ffprobe 9 prints them (`-show_streams -show_format -of json`) for generated files (E5, 28.11).
const prores4444 = {
	streams: [
		{ index: 0, codec_name: "prores", profile: "4444", codec_type: "video", width: 1280, height: 720, pix_fmt: "yuva444p12le", color_range: "tv", field_order: "progressive", r_frame_rate: "25/1", avg_frame_rate: "25/1", bits_per_raw_sample: "12", tags: { timecode: "01:00:00:00" } },
		{ index: 1, codec_name: "pcm_s24le", codec_type: "audio", sample_rate: "44100", channels: 1, channel_layout: "mono", bits_per_raw_sample: "24" },
		{ index: 2, codec_type: "data", tags: { timecode: "01:00:00:00" } },
	],
	format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "2.000000", tags: { "com.apple.quicktime.make": "Apple", "com.apple.quicktime.model": "iPhone 15 Pro" } },
};

const avchd = {
	streams: [
		{ index: 0, codec_name: "h264", profile: "High", codec_type: "video", width: 1920, height: 1080, pix_fmt: "yuv420p", field_order: "tt", r_frame_rate: "25/1", avg_frame_rate: "25/1" },
		{ index: 1, codec_name: "ac3", codec_type: "audio", sample_rate: "48000", channels: 6, channel_layout: "5.1(side)" },
	],
	format: { format_name: "mpegts", duration: "2.005800" },
};

const iphoneDV = {
	streams: [
		{
			index: 0, codec_name: "hevc", profile: "Main 10", codec_type: "video", width: 3840, height: 2160, pix_fmt: "yuv420p10le",
			color_range: "tv", color_space: "bt2020nc", color_transfer: "arib-std-b67", color_primaries: "bt2020", field_order: "progressive",
			r_frame_rate: "30/1", avg_frame_rate: "2997/100",
			side_data_list: [{ side_data_type: "DOVI configuration record", dv_profile: 8, dv_bl_signal_compatibility_id: 4 }, { side_data_type: "Display Matrix", rotation: -90 }],
		},
		{ index: 1, codec_name: "aac", codec_type: "audio", sample_rate: "44100", channels: 2, channel_layout: "stereo" },
	],
	format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "5" },
};

const opAtom = {
	streams: [{ index: 0, codec_name: "dnxhd", profile: "DNXHR HQ", codec_type: "video", width: 1280, height: 720, pix_fmt: "yuv422p", field_order: "progressive", r_frame_rate: "25/1", avg_frame_rate: "25/1" }],
	format: { format_name: "mxf", duration: "2", tags: { operational_pattern_ul: "060e2b34.04010102.0d010201.10030000", timecode: "00:00:00:00" } },
};
const op1a = { ...opAtom, format: { ...opAtom.format, tags: { operational_pattern_ul: "060e2b34.04010101.0d010201.01010900" } } };

describe("parseMediaProbe", () => {
	test("ProRes 4444: 12-bit 4:4:4 with alpha, timecode, 24-bit PCM, the camera", () => {
		const p = parseMediaProbe(prores4444);
		expect(p).toMatchObject({ codec: "prores", profile: "4444", bitDepth: 12, chroma: "444", alpha: true, range: "tv", fieldOrder: "progressive", timecodeStart: "01:00:00:00", make: "Apple", model: "iPhone 15 Pro", hdr: null, opAtom: false });
		expect(p.primaries).toBeNull(); // not tagged: nothing guessed
		expect(p.audioTracks).toEqual([{ index: 1, codec: "pcm_s24le", channels: 1, layout: "mono", sampleRate: 44100, bitDepth: 24, lossless: true }]);
		expect(isDeep(p)).toBe(true);
	});
	test("AVCHD 1080i: interlaced top field first, 5.1 AC-3 (lossy)", () => {
		const p = parseMediaProbe(avchd);
		expect(p.fieldOrder).toBe("tff");
		expect(isInterlaced(p)).toBe(true);
		expect(p.bitDepth).toBe(8);
		expect(p.chroma).toBe("420");
		expect(p.audioTracks[0]).toMatchObject({ codec: "ac3", channels: 6, lossless: false, bitDepth: null });
		expect(isDeep(p)).toBe(false);
	});
	test("iPhone Dolby Vision 8.4: HLG base, rotation applied, VFR seen", () => {
		const p = parseMediaProbe(iphoneDV);
		expect(p.hdr).toBe("dv84");
		expect([p.width, p.height, p.rotation]).toEqual([2160, 3840, 90]);
		expect(p.vfr).toBe(false); // 29.97 against 30: under 1 %
		expect(p.transfer).toBe("arib-std-b67");
	});
	test("HLG and PQ from the transfer tag; Dolby Vision 5 is its own kind", () => {
		const base = iphoneDV.streams[0];
		const plain = (extra: Record<string, unknown>) => parseMediaProbe({ streams: [{ ...base, side_data_list: [], ...extra }], format: iphoneDV.format });
		expect(plain({}).hdr).toBe("hlg");
		expect(plain({ color_transfer: "smpte2084" }).hdr).toBe("pq");
		expect(plain({ color_transfer: "bt709" }).hdr).toBeNull();
		expect(plain({ side_data_list: [{ side_data_type: "DOVI configuration record", dv_profile: 5, dv_bl_signal_compatibility_id: 0 }] }).hdr).toBe("dv");
	});
	test("MXF: OP-Atom told from OP1a by its pattern", () => {
		expect(parseMediaProbe(opAtom).opAtom).toBe(true);
		expect(parseMediaProbe(op1a).opAtom).toBe(false);
		expect(parseMediaProbe(opAtom).chroma).toBe("422");
	});
	test("cover art is not the picture; an empty answer is no picture", () => {
		const p = parseMediaProbe({ streams: [{ index: 0, codec_name: "mjpeg", codec_type: "video", disposition: { attached_pic: 1 } }, { index: 1, codec_name: "mp3", codec_type: "audio", channels: 2 }], format: { format_name: "mp3", duration: "3" } });
		expect(p.hasVideo).toBe(false);
		expect(p.codec).toBeNull();
		expect(parseMediaProbe({}).hasVideo).toBe(false);
	});
});

describe("pixel formats", () => {
	test("bits", () => {
		expect([pixelBits("yuv420p"), pixelBits("yuv422p"), pixelBits("yuv420p10le"), pixelBits("p010le"), pixelBits("yuva444p12le"), pixelBits("gbrp10le"), pixelBits("rgb48le"), pixelBits("nv12"), pixelBits(null)]).toEqual([8, 8, 10, 10, 12, 10, 16, 8, null]);
	});
	test("chroma and alpha", () => {
		expect([pixelChroma("yuv420p10le"), pixelChroma("yuv422p10le"), pixelChroma("yuva444p12le"), pixelChroma("gbrp"), pixelChroma("gray")]).toEqual(["420", "422", "444", "444", "400"]);
		expect([pixelAlpha("yuva444p12le"), pixelAlpha("rgba"), pixelAlpha("yuv420p"), pixelAlpha("gbrap10le")]).toEqual([true, true, false, true]);
	});
});
