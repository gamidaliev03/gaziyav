// Export → "Save a manifest": <name>.json beside the exported file, plus one row in the folder's exports.csv.
// Only beside a video/WAV that exists (the save dialog just wrote it), never anywhere else.
// Commits are serialized per folder and versioned by (artifactId, verification attempt) so a slow earlier
// attempt can never overwrite a newer Retry verification result in JSON or CSV.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
	type ExportManifest,
	MANIFEST_MEDIA,
	manifestCsvHeader,
	manifestCsvRow,
} from "@/components/editor/export/manifest";
import { rejectForeign } from "@/export/server/guard";

export const runtime = "nodejs";

interface CommittedManifestState {
	attempt: number;
	csvWritten: boolean;
}

const MAX_COMMIT_HISTORY = 2_000;
const folderLocks = new Map<string, Promise<unknown>>();
const artifactCommits = new Map<string, CommittedManifestState>();

function withFolderLock<T>(folder: string, task: () => Promise<T>): Promise<T> {
	const key = path.resolve(folder);
	const prev = folderLocks.get(key) ?? Promise.resolve();
	const run = prev.catch(() => undefined).then(task);
	const tail = run.finally(() => {
		if (folderLocks.get(key) === tail) folderLocks.delete(key);
	});
	folderLocks.set(key, tail);
	return run;
}

function recordCommit(key: string, state: CommittedManifestState) {
	if (artifactCommits.has(key)) artifactCommits.delete(key);
	artifactCommits.set(key, state);
	if (artifactCommits.size > MAX_COMMIT_HISTORY) {
		const oldest = artifactCommits.keys().next().value;
		if (oldest !== undefined) artifactCommits.delete(oldest);
	}
}

function optionalArtifactId(body: { artifactId?: unknown; manifest?: ExportManifest }): string | undefined {
	const raw = typeof body.artifactId === "string" ? body.artifactId : body.manifest?.artifact_id;
	return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined;
}

function optionalAttempt(body: { attempt?: unknown; manifest?: ExportManifest }): number | undefined {
	const raw = body.attempt !== undefined ? body.attempt : body.manifest?.verification_attempt;
	if (raw === undefined || raw === null) return undefined;
	const n = Number(raw);
	return Number.isInteger(n) && n > 0 ? n : undefined;
}

export async function POST(request: Request) {
	const blocked = rejectForeign(request);
	if (blocked) return blocked;
	const body = (await request.json().catch(() => null)) as {
		file?: unknown;
		manifest?: ExportManifest;
		artifactId?: unknown;
		attempt?: unknown;
	} | null;
	const file = typeof body?.file === "string" ? body.file : "";
	if (!body?.manifest || !path.isAbsolute(file) || !MANIFEST_MEDIA.test(file)) {
		return Response.json({ error: "Expected the exported file's path and its manifest." }, { status: 400 });
	}
	try {
		if (!(await fs.stat(file)).isFile()) throw new Error("not a file");
	} catch {
		return Response.json({ error: "The exported file isn't there any more." }, { status: 404 });
	}

	const folder = path.dirname(file);
	const json = path.join(folder, `${path.basename(file, path.extname(file))}.json`);
	const csv = path.join(folder, "exports.csv");
	const artifactId = optionalArtifactId(body);
	const attempt = optionalAttempt(body);
	const normalizedJson = path.resolve(json);

	try {
		return await withFolderLock(folder, async () => {
			let existing: Partial<ExportManifest> | null = null;
			try {
				existing = JSON.parse(await fs.readFile(json, "utf8")) as Partial<ExportManifest>;
			} catch {
				existing = null;
			}

			const commitKey = artifactId ? `${normalizedJson}\0${artifactId}` : null;
			const prev = commitKey ? artifactCommits.get(commitKey) : undefined;
			const diskSameArtifactAttempt =
				artifactId &&
				existing?.artifact_id === artifactId &&
				typeof existing.verification_attempt === "number" &&
				Number.isInteger(existing.verification_attempt) &&
				existing.verification_attempt > 0
					? existing.verification_attempt
					: 0;
			const committedAttempt = Math.max(prev?.attempt ?? 0, diskSameArtifactAttempt);

			// Reject stale attempts for the same artifact without overwriting JSON or appending CSV.
			if (artifactId && committedAttempt > 0 && (attempt === undefined || attempt <= committedAttempt)) {
				return Response.json(
					{
						stale: true,
						ignored: true,
						artifactId,
						attempt: attempt ?? null,
						committedAttempt,
						json,
						csv,
					},
					{ status: 409 },
				);
			}

			// If a newer independent artifact already wrote this exact manifest file (strictly newer exported_at),
			// do not let a delayed older artifact clobber it.
			if (
				artifactId &&
				existing?.artifact_id &&
				existing.artifact_id !== artifactId &&
				typeof existing.exported_at === "string" &&
				typeof body.manifest!.exported_at === "string"
			) {
				const existingAt = Date.parse(existing.exported_at);
				const incomingAt = Date.parse(body.manifest!.exported_at);
				if (Number.isFinite(existingAt) && Number.isFinite(incomingAt) && incomingAt < existingAt) {
					return Response.json(
						{
							stale: true,
							ignored: true,
							artifactId,
							committedArtifactId: existing.artifact_id,
							json,
							csv,
						},
						{ status: 409 },
					);
				}
			}

			const manifestToWrite: ExportManifest = {
				...body.manifest!,
				...(artifactId ? { artifact_id: artifactId } : {}),
				...(attempt !== undefined ? { verification_attempt: attempt } : {}),
			};

			// Atomic write inside the folder lock so readers never observe truncated JSON.
			const tmp = path.join(folder, `.${path.basename(json)}.${process.pid}.${randomUUID()}.tmp`);
			try {
				await fs.writeFile(tmp, `${JSON.stringify(manifestToWrite, null, 2)}\n`);
				await fs.rename(tmp, json);
			} catch (err) {
				await fs.rm(tmp, { force: true }).catch(() => {});
				throw err;
			}

			// Append at most one CSV row per artifact; retries of the same artifact keep CSV consistent without duplicating.
			const row = manifestCsvRow(manifestToWrite);
			let alreadyInCsv = Boolean(prev?.csvWritten);
			if (!alreadyInCsv && diskSameArtifactAttempt > 0) {
				try {
					const currentCsv = await fs.readFile(csv, "utf8");
					alreadyInCsv = currentCsv.split(/\r?\n/).includes(row);
				} catch {
					alreadyInCsv = false;
				}
			}
			if (!alreadyInCsv) {
				const isNew = await fs.access(csv).then(
					() => false,
					() => true,
				);
				await fs.appendFile(csv, `${isNew ? `${manifestCsvHeader()}\n` : ""}${row}\n`);
			}

			if (commitKey) {
				recordCommit(commitKey, {
					attempt: attempt ?? committedAttempt,
					csvWritten: true,
				});
			}

			return Response.json({
				json,
				csv,
				...(artifactId ? { artifactId } : {}),
				...(attempt !== undefined ? { attempt } : {}),
			});
		});
	} catch (error) {
		return Response.json({ error: error instanceof Error ? error.message : "Couldn't write the manifest." }, { status: 500 });
	}
}
