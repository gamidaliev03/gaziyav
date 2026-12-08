/** Read only up to the route's existing limit, including for requests without Content-Length. */
export class RequestBodyTooLarge extends Error {}

function checkSize(size: number, max: number) {
	if (size > max) throw new RequestBodyTooLarge();
}

async function consume<T>(stream: ReadableStream<T> | null, append: (chunk: T) => void) {
	if (!stream) return;
	const reader = stream.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			append(value);
		}
	} catch (error) {
		void reader.cancel().catch(() => {});
		throw error;
	} finally {
		reader.releaseLock();
	}
}

export async function readLimitedBytes(req: Request, max: number): Promise<Uint8Array> {
	checkSize(Number(req.headers.get("content-length")), max);
	let size = 0;
	let bytes = new Uint8Array(0);
	await consume(req.body, (chunk) => {
		const next = size + chunk.byteLength;
		checkSize(next, max);
		if (next > bytes.length) {
			const grown = new Uint8Array(Math.min(max, Math.max(next, bytes.length * 2)));
			grown.set(bytes);
			bytes = grown;
		}
		bytes.set(chunk, size);
		size = next;
	});
	return bytes.subarray(0, size);
}

export async function readLimitedText(req: Request, maxCodeUnits: number): Promise<string> {
	// UTF-8 uses at most three bytes per UTF-16 code unit plus an optional initial BOM.
	checkSize(Number(req.headers.get("content-length")), 3 * maxCodeUnits + 3);
	let text = "";
	await consume(req.body?.pipeThrough(new TextDecoderStream()) ?? null, (chunk) => {
		checkSize(text.length + chunk.length, maxCodeUnits);
		text += chunk;
	});
	return text;
}
