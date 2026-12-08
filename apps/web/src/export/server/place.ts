import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { findTool } from "@/studio/server/tools";

export const PART_EXT = ".gaziyav-part";

/** «.<name>.<pid>-<rand>.gaziyav-part» beside `target`. */
export function partPath(target: string, pid = process.pid): string {
	const base = path.basename(target).slice(0, 160);
	return path.join(path.dirname(target), `.${base}.${pid}-${randomBytes(3).toString("hex")}${PART_EXT}`);
}

function syncFolder(folder: string) {
	let fd: number | null = null;
	try {
		fd = fs.openSync(folder, "r");
		fs.fsyncSync(fd);
	} catch {} finally {
		if (fd !== null) fs.closeSync(fd);
	}
}

/** Claim the whole file atomically, even on Mac volumes without hard links. */
function claim(source: string, target: string) {
	try {
		fs.linkSync(source, target);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code ?? "";
		if (process.platform !== "darwin" || !["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS"].includes(code)) throw error;
		const move = spawnSync(findTool("move-exclusive"), [source, target], { encoding: "utf8" });
		if (move.error) throw move.error;
		if (move.status === 0) return;
		if (move.status === 17 || move.status === 18) {
			throw Object.assign(new Error("Exclusive move could not claim the destination."), { code: move.status === 17 ? "EEXIST" : "EXDEV" });
		}
		throw new Error(move.stderr.trim() || "Could not move the export.");
	}
}

/** Place under the first available name. Across volumes, copy once before claiming a complete file. */
export async function placeFile(file: string, target: string, signal?: AbortSignal): Promise<string> {
	const { dir, name, ext } = path.parse(target);
	let part: string | undefined;
	try {
		let n = 1;
		for (;;) {
			signal?.throwIfAborted();
			const next = n === 1 ? target : path.join(dir, `${name} (${n})${ext}`);
			try {
				claim(part ?? file, next);
			} catch (error) {
				const code = (error as NodeJS.ErrnoException).code;
				if (code === "EEXIST") {
					n++;
					continue;
				}
				if (code !== "EXDEV" || part) throw error;
				const tmp = partPath(target);
				const handle = await fs.promises.open(tmp, "wx");
				part = tmp;
				await handle.close();
				await pipeline(fs.createReadStream(file), fs.createWriteStream(part), { signal });
				const copied = await fs.promises.open(part, "r+");
				try {
					await copied.sync();
				} finally {
					await copied.close();
				}
				continue;
			}
			syncFolder(dir);
			fs.rmSync(file, { force: true });
			return next;
		}
	} finally {
		if (part) fs.rmSync(part, { force: true });
	}
}
