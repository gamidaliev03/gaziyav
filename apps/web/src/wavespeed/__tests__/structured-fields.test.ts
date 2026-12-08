import { expect, test } from "bun:test";
import { wsBuild, wsSnapshot } from "../gen-catalog";
import { wsDefaults, wsInput, wsProblem } from "../schema";
import { PIXVERSE_V6_REFERENCE } from "../structured-fields";

const models = wsBuild(wsSnapshot().models);
const model = (id: string) => {
	const found = models.find(row => row.id === id);
	if (!found) throw new Error(`Missing catalog model ${id}`);
	return found;
};
const picture = "https://fixtures.example/picture.png";

test("Vidu drama assets keep script, ordered IDs, types and matching reference links", () => {
	for (const id of ["vidu/q3/drama", "vidu/q3/drama-clip"]) {
		const m = model(id);
		const values = { ...wsDefaults(m), name: "A short drama", content: "Two friends walk into a café.", assets: [
			{ name: "Ari", description: "Blue coat", internal: "discard" },
			{ name: "Café", type: "scene" },
		] };
		const links = { "assets.0.image_uri": [picture], "assets.1.image_uri": ["https://fixtures.example/scene.jpg"] };
		expect(m.fields.find(field => field.name === "content")?.role).toBe("prompt");
		expect(wsProblem(m, values, { "assets.0.image_uri": 1, "assets.1.image_uri": 1 })).toBeNull();
		expect(wsProblem(m, values, { "assets.0.image_uri": 1 })?.vars).toMatchObject({ n: 2, field: "Asset picture" });
		expect(wsInput(m, values, links)).toMatchObject({ content: values.content, assets: [
			{ id: "01", name: "Ari", type: "character", image_uri: picture, description: "Blue coat" },
			{ id: "02", name: "Café", type: "scene", image_uri: "https://fixtures.example/scene.jpg" },
		] });
		expect(JSON.stringify(wsInput(m, values, links))).not.toContain("internal");
		expect(wsProblem(m, { ...values, assets: [] })?.text).toBe("Add at least one row for {group}.");
	}
});

test("Bria preserves product coordinates and requires each image and size", () => {
	const m = model("bria/embed-product");
	const product = { x: "0", y: "15", width: "120", height: "80" };
	const values = { ...wsDefaults(m), products: [product] };
	const have = { image: 1, "products.0.image": 1 };
	expect(wsProblem(m, values, have)).toBeNull();
	expect(wsInput(m, values, { image: [picture], "products.0.image": ["fixture:product"] }).products).toEqual([
		{ image: "fixture:product", x: 0, y: 15, width: 120, height: 80 },
	]);
	expect(wsProblem(m, { ...values, products: [{ ...product, width: 0 }] }, have)?.vars?.field).toBe("Width");
	expect(wsProblem(m, values, { ...have, "products.0.image": 2 })?.vars?.field).toBe("Product picture");
});

test("PixVerse keeps named picture rows and takes clip duration when there are clips", () => {
	const m = model(PIXVERSE_V6_REFERENCE);
	const values = { ...wsDefaults(m), prompt: "Start at @market.", images: [{ ref_name: "market", type: "background" }] };
	expect(wsProblem(m, { ...values, images: [] })?.text).toBe("Pick a reference picture or clip.");
	expect(wsProblem(m, { ...values, images: [{ ref_name: "two words" }] }, { "images.0.image": 1 })?.vars?.field).toBe("Reference name");
	expect(wsProblem(m, values, { "images.0.image": 1, videos: 1 })).toBeNull();
	expect(wsInput(m, values, { "images.0.image": [picture], videos: ["fixture:clip"] })).toMatchObject({
		images: [{ image: picture, type: "background", ref_name: "market" }], videos: ["fixture:clip"], duration: 0,
	});
});

test("Krea style strength, Kling voice IDs and Qwen glossary rows are typed and checked", () => {
	for (const id of ["wavespeed-ai/krea-v2-large/text-to-image", "wavespeed-ai/krea-v2-medium-turbo/text-to-image"]) {
		const m = model(id);
		const values = { ...wsDefaults(m), prompt: "A paper sculpture", reference: [{ strength: "-0.5" }, { image: picture }] };
		expect(wsProblem(m, values, { "reference.0.image": 1 })).toBeNull();
		expect(wsInput(m, values, { "reference.0.image": ["fixture:style"] }).reference).toEqual([
			{ image: "fixture:style", strength: -0.5 }, { image: picture, strength: 1 },
		]);
		expect(wsProblem(m, { ...values, reference: [{ image: picture, strength: 3 }] })?.vars?.field).toBe("Reference strength");
	}
	const kling = model("kwaivgi/kling-v2.6-pro/image-to-video");
	expect(wsInput(kling, { voice_list: [{ voice_id: "voice-123", other: "ignored" }] }).voice_list).toEqual([{ voice_id: "voice-123" }]);
	expect(wsProblem(kling, { ...wsDefaults(kling), prompt: "Speak", voice_list: [{}, {}, {}] }, { image: 1 })?.vars?.n).toBe(2);

	const qwen = model("alibaba/qwen-image/translate");
	const glossary = { ...wsDefaults(qwen), source_lang: "en", target_lang: "fr", terminologies: [{ src: "market", tgt: "marché" }] };
	expect(wsInput(qwen, glossary).terminologies).toEqual([{ src: "market", tgt: "marché" }]);
	expect(wsProblem(qwen, { ...glossary, terminologies: [{ src: "market" }] }, { image: 1 })?.vars?.field).toBe("Translated term");
});
