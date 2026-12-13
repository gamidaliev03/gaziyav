import { env, InferenceSession, Tensor } from "onnxruntime-web";
import { alphaMask, modelInput, SIDE } from "./cutout-model";

export type CutoutRequest = { pixels: Uint8ClampedArray; init?: { weights: Uint8Array; wasmBase: string } };
export type CutoutReply = { ready: true } | { mask: Uint8ClampedArray } | { error: "model" | "subject" };

const send = (reply: CutoutReply) => self.postMessage(reply);
// The caller sends the next preview only after the previous PNG has been encoded.
// Terminating the worker releases this session, including on cancellation mid-run.
let session: InferenceSession | undefined;
self.onmessage = async ({ data }: MessageEvent<CutoutRequest>) => {
	try {
		if (data.init) {
			env.wasm.wasmPaths = data.init.wasmBase;
			env.wasm.numThreads = 1;
			session = await InferenceSession.create(data.init.weights, { executionProviders: ["wasm"] });
			send({ ready: true });
		}
		if (!session) return send({ error: "model" });
		const input = new Tensor("float32", modelInput(data.pixels), [1, 3, SIDE, SIDE]);
		const output = session.outputNames[0];
		const result = await session.run({ [session.inputNames[0]]: input }, [output]);
		const scores = result[output].data;
		if (!(scores instanceof Float32Array)) return send({ error: "model" });
		try {
			send({ mask: alphaMask(scores) });
		} catch {
			send({ error: "subject" });
		}
	} catch {
		send({ error: "model" });
	}
};
