// The snapshot's builder (scripts/wavespeed-snapshot.mjs) reads WaveSpeed's public pages: the catalog page's ids, names
// and types, a model page's inputs, and the price its page states in words. Small samples in the pages' own format.
import { describe, expect, test } from "bun:test";

const { parseForAi, parseLlms, parsePrice, record, GEN_TYPES } = await import(new URL("../../../scripts/wavespeed-snapshot.mjs", import.meta.url).href);

const FOR_AI = `<section aria-labelledby="image"><ol><li><a href="/models/bytedance/seedream-v5.5"><strong>Seedream 5.5</strong></a> (<code>bytedance/seedream-v5.5</code>, <a href="/models/bytedance/seedream-v5.5/llms.txt">llms.txt</a>): text.<br/><span class="text-muted-foreground">Price:<!-- --> <!-- -->$0.019<!-- --> <!-- -->per image at default settings<!-- --> (list price <s>$0.02</s>, <!-- -->5<!-- -->% off)</span></li></ol></section><section aria-labelledby="all-models"><h2 id="all-models">All models by type</h2><div><h3 id="type-image-to-video" class="x">Image to Video<!-- --> (<!-- -->2<!-- -->)</h3><ul><li><a href="/models/alibaba/wan-2.7/image-to-video-spicy">Wan 2.7 Spicy Image-to-Video</a> <code>alibaba/wan-2.7/image-to-video-spicy</code></li><li><a href="/models/a/b">A &amp; B</a> <code>a/b</code></li></ul></div><div><h3 id="type-text-to-image">Text to Image (1)</h3><ul><li><a href="/models/bytedance/seedream-v5.5">Seedream 5.5</a> <code>bytedance/seedream-v5.5</code></li></ul></div><div><h3 id="type-text-to-speech">Text to Speech (1)</h3><ul><li><a href="/models/x/tts">TTS</a> <code>x/tts</code></li></ul></div></section>`;

const LLMS = `# alibaba/wan-2.7/image-to-video-spicy

> Wan 2.7 Spicy turns a picture into a clip. Ready-to-use REST inference API, best performance.

## Overview

- **Category**: image-to-video

## Pricing

### Billing Rules
- **720p rate:** $0.50 per 5 seconds
- **1080p rate:** $0.75 per 5 seconds (1.5× multiplier)

---

## API Information

### Input Schema

The API accepts the following input parameters:

- **\`image\`** (\`string\`, _required_):
  The first frame.

- **\`prompt\`** (\`string\`, _optional_):
  What happens.

- **\`reference_images\`** (\`array of string\`, _optional_):
  Reference pictures (up to 9).

- **\`resolution\`** (\`string\`, _optional_):
  The output resolution.
  - Default: \`"720p"\`
  - Options: "720p", "1080p"

- **\`duration\`** (\`integer\`, _optional_):
  Seconds.
  - Default: \`5\`
  - Range: \`4\` to \`15\`

- **\`enable_prompt_expansion\`** (\`boolean\`, _optional_):
  Expand it.
  - Default: \`false\`

**Required Parameters Example**:
`;

describe("the catalog page", () => {
	test("every model by its type with its human name; the featured prices after their discount", () => {
		const page = parseForAi(FOR_AI);
		expect(page.models).toEqual([
			{ id: "alibaba/wan-2.7/image-to-video-spicy", name: "Wan 2.7 Spicy Image-to-Video", type: "image-to-video" },
			{ id: "a/b", name: "A & B", type: "image-to-video" },
			{ id: "bytedance/seedream-v5.5", name: "Seedream 5.5", type: "text-to-image" },
			{ id: "x/tts", name: "TTS", type: "text-to-speech" },
		]);
		expect(page.prices).toEqual({ "bytedance/seedream-v5.5": { usd: 0.019, unit: "run" } });
		expect(GEN_TYPES).toContain("image-to-video");
		expect(GEN_TYPES).not.toContain("text-to-speech");
	});
});

describe("a model's page", () => {
	test("the inputs in their order, with what is needed, the lists, the ranges and the defaults", () => {
		const s = parseLlms(LLMS);
		expect(s.type).toBe("image-to-video");
		expect(s.note).toBe("Wan 2.7 Spicy turns a picture into a clip.");
		expect(s.order).toEqual(["image", "prompt", "reference_images", "resolution", "duration", "enable_prompt_expansion"]);
		expect(s.required).toEqual(["image"]);
		expect(s.properties.resolution).toMatchObject({ type: "string", default: "720p", enum: ["720p", "1080p"] });
		expect(s.properties.duration).toMatchObject({ type: "integer", default: 5, minimum: 4, maximum: 15 });
		expect(s.properties.reference_images).toMatchObject({ type: "array", items: { type: "string" }, maxItems: 9 });
		expect(s.properties.enable_prompt_expansion).toMatchObject({ type: "boolean", default: false });
	});

	test("the price in words becomes dollars per second or per run, struck-out list prices dropped", () => {
		const timed = { properties: { duration: { default: 5, minimum: 4, maximum: 15 } } };
		const price = (words: string, schema: unknown = {}) => parsePrice(`## Pricing\n\n${words}\n\n---\n\n## API Information`, schema);
		expect(parsePrice(LLMS, parseLlms(LLMS))).toEqual({ usd: 0.1, unit: "second" });
		expect(price("A default run (720p, 5 seconds, no reference videos) costs ~~$1.20~~ $1.08 per run.", timed)).toEqual({ usd: 1.08 / 5, unit: "second" });
		expect(price("A run with default settings (1080p, 8 s, with audio) costs $1.20 per run.", { properties: { duration: { default: 8 } } })).toEqual({ usd: 0.15, unit: "second" });
		expect(price("A run with default settings (1k, no web search) costs ~~$0.07~~ $0.063.")).toEqual({ usd: 0.063, unit: "run" });
		expect(price("Just **$0.02** per image !!!")).toEqual({ usd: 0.02, unit: "run" });
		expect(price("- **Base rate:** $0.42 per 5 seconds ($0.084 per second)", timed)?.usd).toBeCloseTo(0.084, 6);
		expect(price("Per 3-second billing based on video duration.\n\n| Duration | Cost |\n|---|---|\n| 3 seconds (min) | $0.21 |")?.usd).toBeCloseTo(0.07, 6);
		expect(price("Billing is based on **audio duration**.\n\n| Audio length (s) | Price (USD) |\n| ---: | ---: |\n| 1 | 0.056 |\n| 5 | 0.28 |")).toEqual({ usd: 0.056, unit: "second" });
		expect(price("| Resolution | Cost per Generation |\n|---|---:|\n| 720p | $0.40 |\n| 1080p | $0.64 |")).toEqual({ usd: 0.4, unit: "run" });
		expect(price("Contact us.")).toBeNull();
		expect(parsePrice("no pricing part", {})).toBeNull();
	});

	test("one row of the snapshot is the API's own shape plus the unit", () => {
		const row = record({ id: "alibaba/wan-2.7/image-to-video-spicy", name: "Wan 2.7 Spicy Image-to-Video", type: "image-to-video" }, LLMS, undefined);
		expect(row).toMatchObject({ model_id: "alibaba/wan-2.7/image-to-video-spicy", name: "Wan 2.7 Spicy Image-to-Video", type: "image-to-video", base_price: 0.1, unit: "second" });
		expect(row.api_schema.api_schemas[0]).toMatchObject({ api_path: "/api/v3/alibaba/wan-2.7/image-to-video-spicy", request_schema: { required: ["image"], "x-order-properties": ["image", "prompt", "reference_images", "resolution", "duration", "enable_prompt_expansion"] } });
	});
});
