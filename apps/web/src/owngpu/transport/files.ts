// Files on the pinned road (docs/OWN-GPU.md §6): uploads by content hash, ranged and resumable, streamed from disk
// (a 1 GB clip is never read into memory); results downloaded with Range into a `.part`, checked against the
// machine's X-Sha256 and renamed into place.
//   HEAD /v1/files/<sha256> → 200 + Content-Length (whole) · 206 / X-Have: <bytes> (partial) · 404 (absent)
//   PUT  /v1/files/<sha256> with Content-Range: bytes a-b/total (the machine checks the hash at the end)
//   GET  /v1/jobs/<id>/out/<n> with Range → X-Sha256 of the whole file
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { type Link, RoadError, type RoadOptions, readAll, send } from "./client";

export const PIECE = 8 * 1024 * 1024;

export async function sha256File(file: string, signal?: AbortSignal): Promise<string> {
	const h = crypto.createHash("sha256");
	await pipeline(fs.createReadStream(file), h, { signal });
	return h.digest("hex");
}

/** How many bytes of `sha` the machine has: the whole size, a part, or 0. */
export async function have(link: Link, sha: string, o: RoadOptions = {}): Promise<{ bytes: number; whole: boolean }> {
	const ans = await send(link, "HEAD", `/v1/files/${sha}`, o);
	ans.body.resume();
	if (ans.status === 200) return { bytes: Number(ans.headers["content-length"] ?? 0), whole: true };
	const x = Number(ans.headers["x-have"] ?? 0);
	if (ans.status === 206 || x > 0) return { bytes: Number.isFinite(x) ? x : 0, whole: false };
	if (ans.status === 404) return { bytes: 0, whole: false };
	throw new RoadError("net", `The card answered ${ans.status}`);
}

/**
 * Sends `file` (whose sha256 is `sha`) unless the machine has it; resumes from what it has; a dropped piece is asked
 * again from where the machine stopped (up to `attempts`). Returns the bytes actually sent (the session's upload meter).
 */
export async function upload(link: Link, file: string, sha: string, o: RoadOptions & { piece?: number; attempts?: number; onBytes?: (sent: number, total: number) => void } = {}): Promise<number> {
	const total = fs.statSync(file).size;
	const piece = o.piece ?? PIECE;
	let sent = 0;
	let restarted = false;
	for (let attempt = 1; ; attempt++) {
		try {
			const h = await have(link, sha, o);
			if (h.whole) return sent;
			let at = Math.min(h.bytes, total);
			if (total === 0) at = 0;
			do {
				const end = Math.min(total, at + piece) - 1;
				const len = end - at + 1;
				const ans = await send(link, "PUT", `/v1/files/${sha}`, {
					...o,
					headers: { "Content-Type": "application/octet-stream", "Content-Length": String(Math.max(0, len)), "Content-Range": total ? `bytes ${at}-${end}/${total}` : "bytes */0" },
					body: total ? fs.createReadStream(file, { start: at, end }) : Buffer.alloc(0),
				});
				const text = (await readAll(ans.body, 64 * 1024)).toString("utf8");
				if (ans.status === 409 || ans.status === 422) {
					// the hash at the end did not match: the machine dropped its copy; once more from zero, then stop
					if (restarted) throw new RoadError("net", "The file reached the card damaged");
					restarted = true;
					at = 0;
					continue;
				}
				if (ans.status < 200 || ans.status >= 300) throw new RoadError("net", `The card answered ${ans.status}${text ? `: ${text.slice(0, 120)}` : ""}`);
				sent += Math.max(0, len);
				at = end + 1;
				o.onBytes?.(at, total);
			} while (at < total);
			return sent;
		} catch (error) {
			if (error instanceof RoadError && (error.why === "pin" || error.why === "cancelled")) throw error;
			if (o.signal?.aborted) throw new RoadError("cancelled", "Cancelled");
			if (attempt >= (o.attempts ?? 5)) throw error;
			await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** attempt)));
		}
	}
}

/**
 * Downloads output `n` of job `jobId` to `dest`: a `.part` beside it, resumed with Range after a dropped connection,
 * the whole file's sha256 checked against the machine's X-Sha256 (and `expect` when the job's answer gave one); a
 * mismatch is fetched once more from zero. Returns the bytes that came over the road (the download meter).
 */
export async function download(link: Link, jobId: string, n: number, dest: string, o: RoadOptions & { expect?: string; attempts?: number } = {}): Promise<number> {
	const part = `${dest}.part`;
	fs.mkdirSync(path.dirname(dest), { recursive: true });
	let got = 0;
	let refetched = false;
	for (let attempt = 1; ; attempt++) {
		try {
			const from = fs.existsSync(part) ? fs.statSync(part).size : 0;
			const ans = await send(link, "GET", `/v1/jobs/${encodeURIComponent(jobId)}/out/${n}`, { ...o, headers: from ? { Range: `bytes=${from}-` } : {} });
			if (ans.status === 416) {
				// the part is already whole (or longer than the file): check it below
				ans.body.resume();
			} else if (ans.status === 200 || ans.status === 206) {
				const append = ans.status === 206 && from > 0;
				const out = fs.createWriteStream(part, { flags: append ? "a" : "w" });
				ans.body.on("data", (c: Buffer) => {
					got += c.length;
				});
				await pipeline(ans.body, out);
			} else {
				ans.body.resume();
				throw new RoadError("net", `The card answered ${ans.status}`);
			}
			const want = String(ans.headers["x-sha256"] ?? o.expect ?? "").toLowerCase();
			const is = await sha256File(part);
			if (want && is !== want) {
				fs.rmSync(part, { force: true });
				if (refetched) throw new RoadError("net", "The result reached the Mac damaged");
				refetched = true;
				continue;
			}
			fs.renameSync(part, dest);
			return got;
		} catch (error) {
			if (error instanceof RoadError && (error.why === "pin" || error.why === "cancelled")) throw error;
			if (o.signal?.aborted) throw new RoadError("cancelled", "Cancelled");
			if (attempt >= (o.attempts ?? 6)) throw error;
			await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** attempt)));
		}
	}
}
