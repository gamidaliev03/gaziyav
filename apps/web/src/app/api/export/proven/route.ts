// A saved export that passed its check, for a <video> of the app's window: GET ?file=<its path>, with byte ranges
// (a player seeks). Only files verified in this run of the app whose opened identity and digest still match their
// recorded proof (export/server/proven.ts) are served, directly from that verified file handle.
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { rejectForeign } from "@/export/server/guard";
import { openProvenFile } from "@/export/server/proven";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
	".mp4": "video/mp4",
	".mov": "video/quicktime",
	".webm": "video/webm",
	".gif": "image/gif",
	".mp3": "audio/mpeg",
	".m4a": "audio/mp4",
	".flac": "audio/flac",
	".wav": "audio/wav",
};

const STREAM_CHUNK_BYTES = 64 * 1024;

/** Streams [start, end] inclusive from an already-opened FileHandle and guarantees descriptor closure on EOF, error, cancel, or abort. */
function streamFromHandle(handle: FileHandle, start: number, end: number, signal?: AbortSignal): ReadableStream<Uint8Array> {
	let position = start;
	let closed = false;
	const closeOnce = () => {
		if (closed) return;
		closed = true;
		signal?.removeEventListener("abort", onAbort);
		void handle.close().catch(() => {});
	};
	const onAbort = () => {
		closeOnce();
	};
	if (signal) {
		if (signal.aborted) closeOnce();
		else signal.addEventListener("abort", onAbort, { once: true });
	}
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			if (closed || signal?.aborted) {
				closeOnce();
				controller.close();
				return;
			}
			const remaining = end - position + 1;
			if (remaining <= 0) {
				closeOnce();
				controller.close();
				return;
			}
			const toRead = Math.min(STREAM_CHUNK_BYTES, remaining);
			const buf = Buffer.allocUnsafe(toRead);
			try {
				const { bytesRead } = await handle.read(buf, 0, toRead, position);
				if (bytesRead <= 0) {
					closeOnce();
					controller.close();
					return;
				}
				position += bytesRead;
				controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, bytesRead));
				if (position > end) {
					closeOnce();
					controller.close();
				}
			} catch (error) {
				closeOnce();
				controller.error(error);
			}
		},
		cancel() {
			closeOnce();
		},
	});
}

export async function GET(req: Request) {
	const blocked = rejectForeign(req, { header: false });
	if (blocked) return blocked;
	const url = new URL(req.url);
	const file = url.searchParams.get("file") ?? "";
	const proofId = url.searchParams.get("proof");
	if (!path.isAbsolute(file)) {
		return new Response("This export can't be played from here.", { status: 404 });
	}

	const opened = await openProvenFile(file, proofId);
	if (!opened) {
		return new Response("This export can't be played from here.", { status: 404 });
	}

	const { handle, stat } = opened;
	const size = stat.size;
	const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
	const rangeHeader = req.headers.get("range");
	if (rangeHeader) {
		const range = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
		if (!range || (!range[1] && !range[2])) {
			await handle.close().catch(() => {});
			return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
		}
		const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
		const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
		if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || !(start <= end) || start >= size) {
			await handle.close().catch(() => {});
			return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
		}
		const body = streamFromHandle(handle, start, end, req.signal);
		return new Response(body, {
			status: 206,
			headers: {
				"content-type": type,
				"content-length": String(end - start + 1),
				"content-range": `bytes ${start}-${end}/${size}`,
				"accept-ranges": "bytes",
				"cache-control": "no-store",
			},
		});
	}

	if (size === 0) {
		await handle.close().catch(() => {});
		return new Response(new Uint8Array(0), {
			headers: { "content-type": type, "content-length": "0", "accept-ranges": "bytes", "cache-control": "no-store" },
		});
	}

	const body = streamFromHandle(handle, 0, size - 1, req.signal);
	return new Response(body, {
		headers: {
			"content-type": type,
			"content-length": String(size),
			"accept-ranges": "bytes",
			"cache-control": "no-store",
		},
	});
}
