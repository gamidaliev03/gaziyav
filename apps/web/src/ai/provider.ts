import type { FalTask } from "@/fal/models";
import type { AiApi } from "@/fal/video";
import type { RunOptions } from "@/fal/server";
import { modalProvider } from "@/modal/provider";
import { addWavespeedSpend, fetchWavespeedResult, runWavespeed, uploadToWavespeed, hasWavespeedKey } from "@/wavespeed/server";

export type Output = "video" | "image" | "audio";

export interface Answer {
	video?: { url?: string };
	audio?: { url?: string };
	images?: Array<{ url?: string }>;
	image?: { url?: string };
	usd?: number;
	/** The remote job this answer came from: the ledger counts one generation once, however often it is handed back. */
	job?: string;
	/** Immutable account identity captured at original submission time for spend attribution. */
	account?: string;
}

export interface Provider {
	id: AiApi;
	label: string;
	hasKey: () => boolean;
	upload: (file: string, signal?: AbortSignal) => Promise<string>;
	run: (endpoint: string, input: Record<string, unknown>, output: Output, o?: RunOptions) => Promise<Answer>;
	save: (url: unknown, dest: string, signal?: AbortSignal) => Promise<string>;
	spend: (task: FalTask, usd: number, job?: string, account?: string) => void;
}

export const SPEECH_LIMIT = 300;

const wavespeedProvider: Provider = {
	id: "wavespeed",
	label: "WaveSpeed",
	hasKey: hasWavespeedKey,
	upload: uploadToWavespeed,
	run: async (endpoint, input, output, options) => {
		const result = await runWavespeed(endpoint, input, options);
		const media = result.urls.map((url) => ({ url }));
		const meta = {
			job: result.job,
			...(result.account ? { account: result.account } : {}),
			...(result.usd === undefined ? {} : { usd: result.usd }),
		};
		if (output === "image") return { ...meta, images: media };
		if (output === "audio") return { ...meta, audio: media[0] };
		return { ...meta, video: media[0] };
	},
	save: fetchWavespeedResult,
	spend: addWavespeedSpend,
};

/** The quoted service is chosen by the caller. Legacy provider ids keep using Modal. */
export const provider = (api: AiApi | undefined): Provider => api === "wavespeed" ? wavespeedProvider : modalProvider;
