// A WaveSpeed model is read from its own schema (27.11): what each input is for, where the model is listed, the request
// exactly as the schema spells it. Held against the bundled snapshot of WaveSpeed's public pages — every model of it.
import { describe, expect, test } from "bun:test";
import { wsBuild, wsSnapshot } from "../gen-catalog";
import { type WsGenModel, type WsProp, type WsRaw, wsDefaults, wsFromGeneric, wsInput, wsLabel, wsLimits, wsListPrice, wsNormalize, wsPricedByMedia, wsProblem, wsRate, wsSizeFor, wsToGeneric } from "../schema";

const snap = wsSnapshot().models;
const all = wsBuild(snap);
const of = (id: string): WsGenModel => all.find((m) => m.id === id) ?? (() => { throw new Error(`no ${id}`); })();
const raw = (id: string) => snap.find((m) => m.model_id === id) as WsRaw;
const propsOf = (id: string): Record<string, WsProp> => raw(id).api_schema?.api_schemas?.[0]?.request_schema?.properties ?? {};
const roles = (m: WsGenModel) => Object.fromEntries(m.fields.map((f) => [f.name, `${f.role}${f.required ? "*" : ""}`]));

describe("the snapshot: every picture and video generator WaveSpeed lists", () => {
	test("all of them are offered, none dropped by its name; the uncensored ones are the 18 of 27.11", () => {
		expect(snap.length).toBeGreaterThanOrEqual(800);
		expect(all.length).toBe(snap.length);
		expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
		expect(all.filter((m) => m.spicy).map((m) => m.id).sort()).toEqual(snap.filter((m) => /spicy/i.test(m.model_id)).map((m) => m.model_id).sort());
		expect(all.filter((m) => m.spicy).length).toBe(18);
		expect(all.filter((m) => m.kind === "image").length).toBeGreaterThan(250);
		for (const mode of ["text", "image", "frames", "reference", "motion", "edit", "avatar", "extend"]) expect(all.some((m) => m.mode === mode)).toBe(true);
		// nearly every model has a list price (the rest are listed last)
		expect(all.filter((m) => !(m.usd > 0)).length).toBeLessThan(10);
	});

	test("an input is read by what it is for", () => {
		expect(roles(of("kwaivgi/kling-v2-ai-avatar-standard"))).toEqual({ image: "image*", audio: "audio*", prompt: "prompt*" });
		expect(of("kwaivgi/kling-v2-ai-avatar-standard").mode).toBe("avatar");
		expect(roles(of("kwaivgi/kling-v2.6-std/motion-control"))).toMatchObject({ image: "image*", video: "video*", character_orientation: "option", keep_original_sound: "option" });
		expect(of("google/veo3.1-lite/start-end-to-video").mode).toBe("frames");
		expect(of("bytedance/seedance-2.0-mini/image-to-video").mode).toBe("image");
		expect(roles(of("bytedance/seedance-2.0/reference-to-video"))).toMatchObject({ prompt: "prompt*", reference_images: "images", reference_videos: "videos", reference_audios: "audios", duration: "duration", generate_audio: "sound" });
		const lora = of("wavespeed-ai/wan-2.2-spicy/image-to-video-lora");
		expect(lora.spicy).toBe(true);
		expect(lora.fields.filter((f) => f.role === "loras").map((f) => f.name)).toEqual(["loras", "high_noise_loras", "low_noise_loras"]);
		expect(roles(of("wavespeed-ai/qwen-image/edit-plus"))).toMatchObject({ prompt: "prompt*", images: "images*", size: "size" });
		expect(of("alibaba/wan-2.7/image-to-video-spicy").fields.find((f) => f.name === "prompt")?.required).toBe(false);
		expect(of("bytedance/seedance-2.0/image-to-video-spicy").title).toBe("Seedance 2.0 Spicy");
		expect(of("bytedance/seedance-2.0/image-to-video-spicy").maker).toBe("ByteDance");
	});

	test("a row that is not a picture or video generator is not one of ours; a name never seen becomes a plain setting or a file by its words", () => {
		expect(wsNormalize({ model_id: "x/tts", type: "text-to-speech", api_schema: { api_schemas: [{ request_schema: { properties: { text: { type: "string" } } } }] } })).toBeNull();
		const m = wsNormalize({ model_id: "new-lab/dream-9/image-to-video", name: "Dream 9 Image to Video", type: "image-to-video", base_price: 0.05, api_schema: { api_schemas: [{ request_schema: { properties: { prompt: { type: "string" }, portrait_photo: { type: "string", description: "The portrait." }, driving_clip: { type: "string", description: "URL of the video to follow." }, vibe: { type: "string", enum: ["calm", "wild"], default: "calm" }, image_size: { type: "string", enum: ["small", "big"] } }, required: ["portrait_photo"] } }] } }) as WsGenModel;
		expect(roles(m)).toEqual({ prompt: "prompt", portrait_photo: "image*", driving_clip: "video", vibe: "option", image_size: "option" });
		expect(m.title).toBe("Dream 9");
		expect(wsLabel(m.fields[3], m)).toBe("Vibe");
	});
});

describe("the request is exactly what the schema takes", () => {
	test("for every model of the snapshot: only its own names, lists and ranges respected, every file input filled", () => {
		const wrong: string[] = [];
		for (const m of all) {
			const props = propsOf(m.id);
			const links = Object.fromEntries(m.fields.filter((f) => f.media).map((f) => [f.name, Array.from({ length: f.many ? 20 : 1 }, (_, i) => `https://files.test/${f.name}-${i}`)]));
			const values = { ...wsDefaults(m, true), ...wsFromGeneric(m, { prompt: "a test", duration_seconds: 7, quality: "720p", aspect_ratio: "9:16", seed: 42, negative_prompt: "blur", generate_audio: true }).values };
			const input = wsInput(m, values, links);
			for (const [name, v] of Object.entries(input)) {
				const p = props[name];
				if (!p) wrong.push(`${m.id}: ${name} is not in the schema`);
				else if (p.enum && !p.enum.includes(v)) wrong.push(`${m.id}: ${name}=${String(v)} is not one of its options`);
				else if (typeof v === "number" && ((p.minimum !== undefined && v < p.minimum) || (p.maximum !== undefined && v > p.maximum))) wrong.push(`${m.id}: ${name}=${v} is out of range`);
				else if (Array.isArray(v) && p.maxItems && v.length > p.maxItems) wrong.push(`${m.id}: ${name} has ${v.length} of ${p.maxItems}`);
				else if (p.type === "array" ? !Array.isArray(v) : p.type === "boolean" ? typeof v !== "boolean" : p.type === "integer" || p.type === "number" ? typeof v !== "number" : typeof v !== "string") wrong.push(`${m.id}: ${name} is not ${p.type}`);
			}
			for (const f of m.fields) if (f.media && !(f.name in input)) wrong.push(`${m.id}: ${f.name} was not sent`);
		}
		expect(wrong.slice(0, 12)).toEqual([]);
	});

	test("a length the model doesn't make goes to its nearest; a shape becomes a size inside its limits; a blank seed isn't sent", () => {
		const spicy = of("alibaba/wan-2.7/image-to-video-spicy");
		expect(wsInput(spicy, { duration: 7 }).duration).toBe(5);
		expect(wsInput(spicy, { duration: 9 }).duration).toBe(10);
		expect(wsInput(of("bytedance/seedance-2.0-mini/image-to-video"), { duration: 7 }).duration).toBe(7);
		expect(wsInput(of("bytedance/seedance-2.0-mini/image-to-video"), { duration: 40 }).duration).toBe(15);
		const z = of("wavespeed-ai/z-image/turbo-lora");
		const size = z.fields.find((f) => f.role === "size");
		const [w, h] = String(wsSizeFor(size ?? {}, "9:16")).split("*").map(Number);
		expect(w / h).toBeCloseTo(9 / 16, 1);
		expect(Math.max(w, h)).toBeLessThanOrEqual(1536);
		expect(Math.min(w, h)).toBeGreaterThanOrEqual(256);
		expect(w % 16 + (h % 16)).toBe(0);
		expect(wsFromGeneric(z, { aspect_ratio: "16:9" }).values.size).toBe(wsSizeFor(size ?? {}, "16:9"));
		expect("seed" in wsInput(z, { prompt: "x" })).toBe(false);
		expect(wsInput(z, { prompt: "x", seed: 7, loras: [{ path: " my/lora ", scale: 0.8 }, { path: "" }] })).toMatchObject({ seed: 7, loras: [{ path: "my/lora", scale: 0.8 }] });
		// the words go as they are: nothing is added, cut or replaced
		expect(wsInput(spicy, { prompt: "  she dances, skin glistening  " }).prompt).toBe("she dances, skin glistening");
	});

	test("Gaziyav's own words fill a model's inputs by what they are for, and read back the same (the kie.ai fallback)", () => {
		const m = of("bytedance/seedance-2.0-mini/image-to-video");
		const { values, media } = wsFromGeneric(m, { prompt: "waves", duration_seconds: 6, quality: "1080p", aspect_ratio: "9:16", generate_audio: false, image_asset_ids: ["a"], end_image_asset_ids: ["b"] });
		expect(values).toEqual({ prompt: "waves", duration: 6, resolution: "1080p", aspect_ratio: "9:16", generate_audio: false });
		expect(media).toEqual({ image: ["a"], last_image: ["b"] });
		expect(wsToGeneric(m, values, media)).toEqual({ prompt: "waves", duration_seconds: 6, quality: "1080p", aspect_ratio: "9:16", generate_audio: false, image_asset_ids: ["a"], end_image_asset_ids: ["b"] });
		const ref = of("bytedance/seedance-2.0/reference-to-video");
		expect(wsFromGeneric(ref, { reference_asset_ids: ["r1", "r2"], video_asset_ids: ["v"], audio_asset_ids: ["s"] }).media).toEqual({ reference_images: ["r1", "r2"], reference_videos: ["v"], reference_audios: ["s"] });
		const edit = of("google/nano-banana-2/edit");
		expect(wsFromGeneric(edit, { image_asset_ids: ["p1", "p2"] }).media).toEqual({ images: ["p1", "p2"] });
		expect(wsToGeneric(edit, {}, { images: ["p1", "p2"] }).image_asset_ids).toEqual(["p1", "p2"]);
		const motion = of("kwaivgi/kling-v2.6-std/motion-control");
		expect(wsFromGeneric(motion, { character_orientation: "image", keep_sound: false }).values).toEqual({ character_orientation: "image", keep_original_sound: false });
	});
});

describe("what is missing, the list price, the limits", () => {
	test("each needed input is asked for in the form's own words", () => {
		const i2v = of("bytedance/seedance-2.0-mini/image-to-video");
		expect(wsProblem(i2v, { prompt: "x" }, {})?.text).toBe("Pick the start frame.");
		expect(wsProblem(i2v, {}, { image: 1 })?.text).toBe("Describe what happens in the shot.");
		expect(wsProblem(i2v, { prompt: "x" }, { image: 1 })).toBeNull();
		expect(wsProblem(of("google/veo3.1-lite/start-end-to-video"), { prompt: "x" }, { image: 1 })?.text).toBe("Pick the last frame.");
		expect(wsProblem(of("kwaivgi/kling-v2-ai-avatar-standard"), { prompt: "x" }, { image: 1 })?.text).toBe("Pick the sound.");
		expect(wsProblem(of("alibaba/wan-2.7/video-edit"), { prompt: "x" }, {})?.text).toBe("Pick the clip to change.");
		expect(wsProblem(of("google/nano-banana-2/edit"), { prompt: "x" }, {})?.text).toBe("Pick at least one reference picture.");
		expect(wsProblem(of("bytedance/seedream-v5.5"), {}, {})?.text).toBe("Describe what to generate.");
		// an uncensored image-to-video model needs no words
		expect(wsProblem(of("alibaba/wan-2.7/image-to-video-spicy"), {}, { image: 1 })).toBeNull();
	});

	test("the list price: a per-second model by its seconds (asked, or the clip's own), a per-run model as it is", () => {
		const i2v = of("bytedance/seedance-2.0-mini/image-to-video");
		expect(i2v.unit).toBe("second");
		expect(wsListPrice(i2v, { duration: 8 })).toBeCloseTo(i2v.usd * 8, 6);
		expect(wsRate(i2v)).toBe(i2v.usd);
		const avatar = of("kwaivgi/kling-v2-ai-avatar-standard");
		expect(wsListPrice(avatar, {}, 7.4)).toBeCloseTo(avatar.usd * 8, 6);
		expect(wsPricedByMedia(avatar)).toBe(true);
		expect(wsPricedByMedia(i2v, { image: 1 })).toBe(false);
		const pic = of("bytedance/seedream-v5.5");
		expect(pic.unit).toBe("run");
		expect(wsListPrice(pic, {})).toBe(pic.usd);
		expect(wsRate(of("google/veo3.1-lite/start-end-to-video"))).toBeGreaterThan(0);
	});

	test("the limits Claude's tools read", () => {
		expect(wsLimits(of("bytedance/seedance-2.0-mini/image-to-video"))).toMatchObject({ max_reference_images: 1, supported_durations_seconds: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], supported_qualities: ["480p", "720p", "1080p", "4k"] });
		expect(wsLimits(of("alibaba/wan-2.7/image-to-video-spicy")).supported_durations_seconds).toEqual([5, 10, 15]);
		expect(wsLimits(of("google/nano-banana-2/edit")).max_reference_images).toBeGreaterThan(1);
	});
});

describe("WaveSpeed's own list and the snapshot", () => {
	const some = snap.filter((m) => m.unit === "second" && Number(m.base_price) > 0).slice(0, 40);
	test("the API's price is read whatever its scale: dollars for a unit, the pages' millionths, or a default run", () => {
		const want = Object.fromEntries(wsBuild(some).map((m) => [m.id, m.usd]));
		const strip = (rows: WsRaw[]) => rows.map(({ unit: _unit, name: _name, ...r }) => r as WsRaw);
		const usd = wsBuild(strip(some));
		expect(Object.fromEntries(usd.map((m) => [m.id, m.usd]))).toEqual(want);
		// the pages' human names and units come with it by the id
		expect(usd[0].title).toBe(wsBuild(some)[0].title);
		expect(usd.every((m) => m.unit === "second")).toBe(true);
		const micro = wsBuild(strip(some).map((r) => ({ ...r, base_price: Math.round(Number(r.base_price) * 1e6) })));
		for (const m of micro) expect(m.usd).toBeCloseTo(want[m.id], 5);
		const perRun = wsBuild(strip(some).map((r) => ({ ...r, base_price: Number(r.base_price) * (Number(r.api_schema?.api_schemas?.[0]?.request_schema?.properties?.duration?.default) || 5) })));
		for (const m of perRun) expect(m.usd).toBeCloseTo(want[m.id], 5);
	});

	test("a model the snapshot has never seen is still offered, from the API's row alone", () => {
		const fresh = wsBuild([{ model_id: "new-lab/dream-9/text-to-video", name: "Dream 9 Text to Video", type: "text-to-video", base_price: 0.07, api_schema: { api_schemas: [{ request_schema: { properties: { prompt: { type: "string" }, duration: { type: "integer", enum: [5, 10], default: 5 } }, required: ["prompt"] } }] } }]);
		expect(fresh).toHaveLength(1);
		expect(fresh[0]).toMatchObject({ id: "new-lab/dream-9/text-to-video", title: "Dream 9", mode: "text", unit: "second", usd: 0.07 });
	});
});

describe("model-specific references", () => {
	test("every bundled model has distinct labels for each of its media roles", () => {
		for (const m of all) {
			const labels = m.fields.filter(f => f.media).map(f => wsLabel(f, m));
			expect(new Set(labels).size).toBe(labels.length);
		}
	});
	test("a portrait is never copied to the avatar background or an editing mask", () => {
		const avatar = of("heygen/avatar-iv");
		expect(wsFromGeneric(avatar, { image_asset_ids: ["portrait"], audio_asset_ids: ["speech"] }).media).toEqual({ image: ["portrait"], audio: ["speech"] });
		const edit = of("ideogram-ai/ideogram-v3-quality");
		expect(wsFromGeneric(edit, { image_asset_ids: ["original"] }).media).toEqual({ image: ["original"] });
	});
	test("two speakers receive separate soundtracks; one recording cannot impersonate both roles", () => {
		const dual = of("wavespeed-ai/infinitetalk/multi");
		expect(wsFromGeneric(dual, { audio_asset_ids: ["a", "b"] }).media).toEqual({ left_audio: ["a"], right_audio: ["b"] });
		const one = wsFromGeneric(dual, { audio_asset_ids: ["a"], image_asset_ids: ["portrait"] }).media;
		expect(one).not.toHaveProperty("right_audio");
		expect(wsProblem(dual, wsDefaults(dual), { image: 1, left_audio: 1 })?.vars?.name).toBe("Right speaker audio");
	});
	test("the interview API receives each explicitly chosen file in the named field", () => {
		const m = of("wavespeed-ai/copycat/interview");
		const fields = { presenter_image:["host.png"], guest_image:["guest.png"], presenter_audio:["host.wav"], guest_audio:["guest.wav"], background_music:["music.mp3"] };
		const body = wsInput(m, { prompt:"Interview" }, fields);
		for (const [k, value] of Object.entries(fields)) expect(body[k]).toBe(value[0]);
		expect(wsFromGeneric(m, { image_asset_ids:["product"], audio_asset_ids:["clip"] }).media).toEqual({ reference_images:["product"] });
	});
	test("Wan mixed references keep distinct image and video handles and apply its count limits", () => {
		for (const id of ["alibaba/wan-2.6/reference-to-video", "alibaba/wan-2.6/reference-to-video-flash"]) {
			const m = of(id);
			expect(m.fields.find(f => f.name === "reference_files")).toMatchObject({ imageOrVideo: true, maxItems: 5, maxVideoItems: 3 });
			const refs = wsFromGeneric(m, { reference_asset_ids:["im1", "im2"], video_asset_ids:["v1","v2","v3","v4"] }).media;
			expect(wsInput(m, {prompt:"A short sequence"}, refs).reference_files).toEqual(["im1","im2","v1","v2","v3"]);
		}
	});
});
