import { encodeCube, parseCube } from "./cube";

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
	try {
		self.postMessage({ encoded: encodeCube(parseCube(await file.text())) });
	} catch (error) {
		self.postMessage({ error: error instanceof Error ? error.message : String(error) });
	}
};
