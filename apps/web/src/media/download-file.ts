const TEMP_DIRECTORY = "media-downloads";
const MAX_TEMP_AGE_MS = 24 * 60 * 60 * 1000;
let cleanup: Promise<void> | undefined;

/** Downloads interrupted by a closing window have no finally block. Their names include their creation time. */
async function removeOldDownloads(directory: FileSystemDirectoryHandle) {
	const cutoff = Date.now() - MAX_TEMP_AGE_MS;
	for await (const name of directory.keys()) {
		const created = Number(/^(\d+)-[\da-f-]+\.download(\.crswap)?$/.exec(name)?.[1]);
		if (created < cutoff) await directory.removeEntry(name).catch(() => {});
	}
}

export class MediaDownloadError extends Error {
	constructor(readonly status: number) {
		super("Could not download the media file");
	}
}

/** A fallback file stays readable until release. A media asset must switch to its saved copy before then. */
export async function downloadMediaFile({ url, name, type, headers, signal }: {
	url: string;
	name: string;
	type?: string;
	headers?: HeadersInit;
	signal?: AbortSignal;
}): Promise<{ file: File; release?: () => Promise<void> }> {
	const request = { headers, signal };
	const response = await fetch(url, request);
	if (!response.ok) throw new MediaDownloadError(response.status);
	try {
		const blob = await response.blob();
		return { file: new File([blob], name, { type: type || blob.type }) };
	} catch (error) {
		// Chromium can reject a response blob without reading any bytes when the disk is low.
		if (signal?.aborted || !navigator.storage?.getDirectory) throw error;
	}

	const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(TEMP_DIRECTORY, { create: true });
	await (cleanup ??= removeOldDownloads(directory).catch(() => {}));
	const temp = `${Date.now()}-${crypto.randomUUID()}.download`;
	const release = () => directory.removeEntry(temp);
	try {
		signal?.throwIfAborted();
		const retry = await fetch(url, request);
		if (!retry.ok || !retry.body) throw new MediaDownloadError(retry.status);
		const handle = await directory.getFileHandle(temp, { create: true });
		await retry.body.pipeTo(await handle.createWritable(), { signal });
		const file = await handle.getFile();
		const expected = Number(retry.headers.get("content-length"));
		if (!file.size || (expected > 0 && file.size !== expected)) throw new Error("The downloaded media file is incomplete");
		return { file: new File([file], name, { type: type || retry.headers.get("content-type") || "" }), release };
	} catch (error) {
		await release().catch(() => {});
		throw error;
	}
}
