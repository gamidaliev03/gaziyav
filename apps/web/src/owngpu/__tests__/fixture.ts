// A small manifest of the shape package B writes (docs/OWN-GPU.md §9), for the tests while models.bundled.json is not there.
const schema = (props: Record<string, unknown>, required: string[]) => ({
	api_schemas: [{ request_schema: { properties: props, required, "x-order-properties": Object.keys(props) } }],
});

export const FIXTURE = [
	{
		model_id: "own/z-image-turbo",
		name: "Z-Image Turbo",
		type: "text-to-image",
		base_price: 0,
		description: "Quick pictures",
		api_schema: schema({ prompt: { type: "string" }, size: { type: "string", default: "1024*1024" }, seed: { type: "integer" } }, ["prompt"]),
		own: {
			classes: ["fast", "big"],
			packs: { fast: ["z-image-turbo"], big: ["z-image-turbo"] },
			downloadGb: { fast: 20, big: 20 },
			seconds: { fast: { base: 6, per: "image" }, big: { base: 4, per: "image" } },
			licence: { id: "apache-2.0", name: "Apache 2.0", url: "https://www.apache.org/licenses/LICENSE-2.0", needsTick: false },
			quick: true,
			proven: false,
		},
	},
	{
		model_id: "own/wan22-quick-t2v",
		name: "Wan 2.2 quick",
		type: "text-to-video",
		base_price: 0,
		api_schema: schema(
			{
				prompt: { type: "string" },
				duration: { type: "integer", enum: [5, 8], default: 5 },
				aspect_ratio: { type: "string", enum: ["16:9", "9:16"], default: "16:9" },
			},
			["prompt"],
		),
		own: {
			classes: ["fast"],
			packs: { fast: ["wan22-quick"] },
			downloadGb: { fast: 38 },
			seconds: { fast: { base: 27, per: "clip" } },
			licence: { id: "apache-2.0", name: "Apache 2.0", url: "", needsTick: false },
			quick: true,
			proven: true,
		},
	},
	{
		model_id: "own/minimax-h3",
		name: "MiniMax H3",
		type: "image-to-video",
		base_price: 0,
		api_schema: schema({ prompt: { type: "string" }, image: { type: "string" }, duration: { type: "integer", default: 6 } }, ["prompt", "image"]),
		own: {
			classes: ["big", "fast"],
			packs: { fast: ["h3-quant"], big: ["h3-full"] },
			downloadGb: { fast: 30, big: 60 },
			seconds: { fast: { base: 240, per: "clip" }, big: { base: 120, per: "clip" } },
			licence: {
				id: "minimax-community",
				name: "MiniMax Community",
				url: "https://example.org/licence",
				limits: "Free under its revenue limit; its use policy applies.",
				needsTick: true,
			},
			proven: false,
		},
	},
	// the table rows of the same manifest: speech (ready voices; a voice from a sample) and lipsync (InfiniteTalk)
	{
		model_id: "own/qwen3-tts",
		name: "Qwen3 TTS",
		type: "text-to-speech",
		description: "Nine ready voices, ten languages",
		api_schema: schema({ text: { type: "string" }, language: { type: "string" }, voice: { type: "string" }, instruct: { type: "string" } }, ["text"]),
		own: {
			classes: ["fast", "light"],
			packs: { fast: ["qwen3-tts"], light: ["qwen3-tts"] },
			downloadGb: { fast: 9.1, light: 9.1 },
			seconds: { fast: { base: 20, per: "1k-chars" }, light: { base: 30, per: "1k-chars" } },
			licence: { id: "apache-2.0", name: "Apache 2.0", url: "" },
			vramGb: 8,
			proven: false,
		},
	},
	{
		model_id: "own/qwen3-tts-clone",
		name: "Qwen3 TTS voice from a sample",
		type: "text-to-speech",
		api_schema: schema({ text: { type: "string" }, language: { type: "string" }, audio: { type: "string" }, reference_text: { type: "string" } }, [
			"text",
			"audio",
		]),
		own: {
			classes: ["fast"],
			packs: { fast: ["qwen3-tts"] },
			downloadGb: { fast: 9.1 },
			seconds: { fast: { base: 20, per: "1k-chars" } },
			licence: { id: "apache-2.0", name: "Apache 2.0", url: "" },
			proven: false,
		},
	},
	{
		model_id: "own/infinitetalk",
		name: "InfiniteTalk",
		type: "audio-to-video",
		description: "A talking picture or a re-voiced clip",
		api_schema: schema({ image: { type: "string" }, video: { type: "string" }, audio: { type: "string" }, prompt: { type: "string" } }, ["audio"]),
		own: {
			classes: ["fast", "big"],
			packs: { fast: ["infinitetalk"], big: ["infinitetalk"] },
			downloadGb: { fast: 29.4, big: 29.4 },
			seconds: { fast: { base: 15, per: "second" }, big: { base: 10, per: "second" } },
			licence: { id: "apache-2.0", name: "Apache 2.0", url: "" },
			vramGb: 32,
			proven: false,
		},
	},
	// not runnable: not an own id, no class, an unknown type
	{
		model_id: "bytedance/seedream",
		type: "text-to-image",
		api_schema: schema({ prompt: { type: "string" } }, ["prompt"]),
		own: { classes: ["fast"], seconds: { fast: { base: 1 } }, licence: { id: "x", name: "x", needsTick: false } },
	},
	{
		model_id: "own/no-class",
		type: "text-to-image",
		api_schema: schema({ prompt: { type: "string" } }, ["prompt"]),
		own: { classes: [], seconds: {}, licence: { id: "x", name: "x" } },
	},
	{
		model_id: "own/upscale",
		type: "upscaler",
		api_schema: schema({ image: { type: "string" } }, ["image"]),
		own: { classes: ["fast"], seconds: { fast: { base: 3 } }, licence: { id: "x", name: "x", needsTick: false } },
	},
];
