import { encodeCube, parseCube } from "./cube";

/** A large .cube can contain millions of lines. Decode it away from the playing timeline. */
export async function readCubeFile(file: File): Promise<string> {
	const locally = async () => encodeCube(parseCube(await file.text()));
	let worker: Worker;
	try {
		worker = new Worker(new URL("./import-cube.worker.ts", import.meta.url), { type: "module" });
	} catch {
		return locally();
	}
	try {
		return await new Promise<string>((resolve, reject) => {
			worker.onmessage = ({ data }: MessageEvent<{ encoded: string } | { error: string }>) => {
				if ("encoded" in data) resolve(data.encoded);
				else reject(new Error(data.error));
			};
			worker.onerror = () => {
				worker.terminate();
				resolve(locally());
			};
			worker.postMessage(file);
		});
	} finally {
		worker.terminate();
	}
}
