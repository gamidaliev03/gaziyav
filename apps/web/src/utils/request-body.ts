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

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;

export async function readLimitedText(req: Request, maxCodeUnits: number): Promise<string> {
	// UTF-8 uses at most three bytes per UTF-16 code unit plus an optional initial BOM.
	const maxBytes = 3 * maxCodeUnits + 3;
	const declared = req.headers.get("content-length");
	if (declared !== null) checkSize(Number(declared), maxBytes);

	const decoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: false });
	let text = "";
	let totalBytes = 0;
	let bomChecked = false;
	const bomPrefix: number[] = [];

	const appendDecoded = (piece: string) => {
		if (!piece) return;
		checkSize(text.length + piece.length, maxCodeUnits);
		text += piece;
	};

	await consume(req.body, (chunk) => {
		if (chunk.byteLength === 0) return;
		totalBytes += chunk.byteLength;
		checkSize(totalBytes, maxBytes);

		let slice = chunk;
		if (!bomChecked) {
			let i = 0;
			while (i < slice.byteLength && bomPrefix.length < UTF8_BOM.length) {
				const byte = slice[i];
				if (byte === UTF8_BOM[bomPrefix.length]) {
					bomPrefix.push(byte);
					i++;
				} else {
					bomChecked = true;
					if (bomPrefix.length > 0) {
						appendDecoded(decoder.decode(Uint8Array.from(bomPrefix), { stream: true }));
						bomPrefix.length = 0;
					}
					break;
				}
			}
			if (!bomChecked && bomPrefix.length === UTF8_BOM.length) {
				// Complete UTF-8 BOM stripped deterministically across chunk boundaries.
				bomChecked = true;
				bomPrefix.length = 0;
			}
			if (i > 0) slice = slice.subarray(i);
			if (!bomChecked || slice.byteLength === 0) return;
		}

		appendDecoded(decoder.decode(slice, { stream: true }));
	});

	if (!bomChecked && bomPrefix.length > 0) {
		appendDecoded(decoder.decode(Uint8Array.from(bomPrefix), { stream: true }));
		bomPrefix.length = 0;
	}
	appendDecoded(decoder.decode());
	return text;
}
