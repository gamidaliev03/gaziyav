// The editor looks at a written export before it says «Done» (export/server/verify.ts).
import path from "node:path";
import { rejectForeign } from "@/export/server/guard";
import { captureProvenIdentity, invalidateProven, noteProven } from "@/export/server/proven";
import { verifyExport, type StreamContract, type VerifyExpect } from "@/export/server/verify";

export const runtime = "nodejs";

function optionalPositiveNumber(value: unknown): number | null {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? n : null;
}

function optionalString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function optionalKind(value: unknown): VerifyExpect["kind"] {
	return value === "video" || value === "audio" || value === "gif" || value === "still" ? value : undefined;
}

function optionalStreamContract(value: unknown): StreamContract | undefined {
	if (typeof value === "boolean") return value;
	if (value === "require" || value === "forbid" || value === "unspecified") return value;
	return undefined;
}

export async function POST(request: Request) {
	const foreign = rejectForeign(request);
	if (foreign) return foreign;
	const body = (await request.json().catch(() => null)) as {
		file?: unknown;
		artifactId?: unknown;
		expect?: Record<string, unknown>;
	} | null;
	const file = typeof body?.file === "string" ? body.file : "";
	if (!path.isAbsolute(file)) return Response.json({ error: "Expected the exported file's path." }, { status: 400 });

	const e = body?.expect ?? {};
	const audioContract = optionalStreamContract(e.audio);
	const videoContract = optionalStreamContract(e.video);
	const expectSpec: VerifyExpect = {
		seconds: Number(e.seconds) || 0,
		fps: optionalPositiveNumber(e.fps),
		fpsNum: optionalPositiveNumber(e.fpsNum),
		fpsDen: optionalPositiveNumber(e.fpsDen),
		...(typeof e.cfr === "boolean" ? { cfr: e.cfr } : {}),
		...(audioContract !== undefined ? { audio: audioContract } : {}),
		...(videoContract !== undefined ? { video: videoContract } : {}),
		alpha: e.alpha === true,
		kind: optionalKind(e.kind),
		format: optionalString(e.format),
		codec: optionalString(e.codec),
		width: optionalPositiveNumber(e.width),
		height: optionalPositiveNumber(e.height),
		animated: e.animated === true,
		expectedFrames: optionalPositiveNumber(e.expectedFrames),
		sampleRate: optionalPositiveNumber(e.sampleRate),
		channels: optionalPositiveNumber(e.channels),
		...(typeof e.fullDecode === "boolean" ? { fullDecode: e.fullDecode } : {}),
		...(optionalPositiveNumber(e.deadlineMs) ? { deadlineMs: optionalPositiveNumber(e.deadlineMs)! } : {}),
	};

	const result = await verifyExport(file, expectSpec);
	if (result.status === "verified" && result.ok) {
		try {
			const identity = await captureProvenIdentity(file);
			const entry = noteProven(file, identity, optionalString(body?.artifactId));
			return Response.json({ ...result, proofId: entry.id });
		} catch {
			invalidateProven(file);
			return Response.json({
				...result,
				ok: false,
				status: "inconclusive",
				reason: "could not bind file identity for playback proof",
			});
		}
	}

	invalidateProven(file);
	return Response.json(result);
}
