// AI image and AI video for the editor (WaveSpeed's models and kie.ai's): models, prices, generations and their results.
//   GET  /api/cloud/status            → { connected, balances: { wavespeed, kie } } (a key is set; what each has left)
//   GET  /api/cloud/models/<kind>     → the models, cheapest first (WaveSpeed's with their own inputs in `fields`); video:
//                                       ?mode=text|image|…[&model=<id> → also { resolved: { id, note? } | { error } }: the model
//                                       that id means in that mode]; ?q=<words> narrows by name or id; ?refresh=1 reads
//                                       WaveSpeed's list again first
//   POST /api/cloud/estimate          → { cost, exact } (US dollars; exact: it is what will be charged, else a «from» price)
//   POST /api/cloud/generate          → { jobId, cost, same? } (Claude's calls send once:true — the same request again is
//                                       that job, running or done 30 min; again:true makes a new take)
//   POST /api/cloud/cancel/<id>
//   GET  /api/cloud/job/<id>          → { state, progress, cost, error, files: [{path, name, kind}] }
//   GET  /api/cloud/file/<id>/<n>     → a finished file (kept on this Mac)
//   POST /api/cloud/reference         → { assetId, seconds } (raw bytes, or ?fileId=<a file of /api/studio/upload> with no body; ?kind=image|video|audio&type=…[&from=s&length=s])
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { cancelGeneration, estimate, estimateVariant, generate, GenerationApprovalRequired, generationJobStatus, models, resolveVideoModel, resultFile, status, stopGenerationDispatch, uploadReference, type GenerateInput, type Kind } from "@/cloud/server";
import { isVideoMode } from "@/fal/video";
import { explain, StudioError } from "@/studio/server/errors";
import { getFile } from "@/studio/server/files";
import { stopModalJobsOnClose } from "@/modal/provider";
import { readLimitedBytes, readLimitedText, RequestBodyTooLarge } from "@/utils/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status });

// Same guard as /api/studio: only the app's own window; writes must carry X-Studio.
function forbidden(req: Request): Response | null {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json({ error: "Request refused" }, 403);
	const origin = req.headers.get("origin");
	if (origin && origin !== `http://${host}`) return json({ error: "Request refused" }, 403);
	if (req.method !== "GET" && req.headers.get("x-studio") !== "1") return json({ error: "Request refused" }, 403);
	return null;
}

const MAX_JSON_CHARS = 2 * 1024 * 1024;
const REF_LIMITS: Record<Kind, number> = { image: 30e6, video: 1e9, audio: 200e6 };
const fail = (error: unknown) => {
	if (error instanceof RequestBodyTooLarge) return json({ error: "Request body is too large." }, 413);
	return json({ error: error instanceof StudioError ? error.message : explain(error) }, 400);
};
async function readJsonBody<T>(req: Request): Promise<T> {
	const raw = await readLimitedText(req, MAX_JSON_CHARS);
	return JSON.parse(raw) as T;
}
const kindOf = (k: string | undefined): Kind => (k === "image" || k === "audio" ? k : "video");
const isDispatchId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

export async function GET(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head, id, n] = (await ctx.params).path;
	try {
		switch (head) {
			case "status": {
				const query = new URL(req.url).searchParams;
				const service = query.get("service");
				return json(await status(service === "modal" || service === "wavespeed" ? service : undefined, query.get("check") !== "0"));
			}
			case "models": {
				const q = new URL(req.url).searchParams;
				const mode = q.get("mode") ?? undefined;
				const list = await models(kindOf(id), mode, q.get("q") ?? undefined, q.get("service") ?? undefined, q.get("refresh") === "1");
				const named = q.get("model");
				// the one resolver of generate and price_plan: the id for this mode, a sibling said, or a refusal listing the mode's ids
				if (named && kindOf(id) === "video") return json({ ...list, resolved: resolveVideoModel(named, isVideoMode(mode) ? mode : "text", list.service) });
				return json(list);
			}
			case "job":
				return json(generationJobStatus(String(id ?? "")));
			case "file": {
				const file = resultFile(String(id ?? ""), Number(n) || 0);
				const ext = path.extname(file).slice(1).toLowerCase();
				const type = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg" }[ext] ?? "application/octet-stream";
				return new Response(Readable.toWeb(fs.createReadStream(file)) as unknown as ReadableStream, { headers: { "Content-Type": type, "Content-Length": String(fs.statSync(file).size), "Cache-Control": "no-store" } });
			}
		}
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return fail(error);
	}
}

export async function POST(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head, id] = (await ctx.params).path;
	try {
		switch (head) {
			case "cancel":
				cancelGeneration(String(id ?? ""));
				return json({ ok: true });
			case "stop-dispatch":
				if (!isDispatchId(id)) throw new StudioError("Invalid generation request.");
				return json(stopGenerationDispatch(id));
			case "cancel-on-close":
				await stopModalJobsOnClose();
				return json({ ok: true });
			case "estimate-variant":
			case "estimate": {
				// a price that can't be given yet (no words typed, no key, a request refused) is an answer, not a failed
				// request: the windows ask while the person types, and each 400 was a red line in the console (walks f1)
				const input = await readJsonBody<GenerateInput>(req);
				try {
					return json(head === "estimate-variant" ? await estimateVariant(input) : await estimate(input));
				} catch (error) {
					return json({ error: error instanceof StudioError ? error.message : explain(error), refused: true });
				}
			}
			case "generate": {
				const { allowed, once, again, retry, retryJobId: _retryJobId, resumeOnly, retryStopped, scope, take, variantAccount, confirmModal, approvalAccount, dispatchId, ...g } = await readJsonBody<GenerateInput & { allowed?: number; once?: boolean; again?: boolean; retry?: boolean; retryJobId?: string; resumeOnly?: boolean; retryStopped?: boolean; scope?: string; take?: string; variantAccount?: string; confirmModal?: boolean; approvalAccount?: string; dispatchId?: string }>(req);
				if (dispatchId !== undefined && !isDispatchId(dispatchId)) throw new StudioError("Invalid generation request.");
				if (variantAccount !== undefined && (again !== true || typeof variantAccount !== "string" ||
					!/^[a-f0-9]{64}$/.test(variantAccount) || typeof take !== "string" || !/^[a-f0-9-]{36}$/.test(take))) {
					throw new StudioError("Cannot verify the previous variant purchase.");
				}
				if (approvalAccount !== undefined && ((g.backend !== "wavespeed" && confirmModal !== true) || typeof approvalAccount !== "string" ||
					!/^[a-f0-9]{64}$/.test(approvalAccount) || typeof allowed !== "number" || !Number.isFinite(allowed) ||
					allowed < 0 || (g.backend !== "wavespeed" && allowed === 0))) {
					throw new StudioError("The approved spending limit is invalid.");
				}
				try {
					return json(await generate(g, allowed === undefined ? undefined : Number(allowed), {
						dispatchId,
						once: once === true,
						variantAccount,
						confirmModal: confirmModal === true,
						approvalAccount,
						again: again === true,
						retry: retry === true,
						resumeOnly: resumeOnly === true,
						retryStopped: retryStopped === true,
						scope: typeof scope === "string" ? scope.slice(0, 200) : undefined,
						take: typeof take === "string" && /^[a-f0-9-]{36}$/.test(take) ? take : undefined,
					}));
				} catch (error) {
					if (error instanceof GenerationApprovalRequired) return json({ approval: error.approval });
					throw error;
				}
			}
			case "reference": {
				const u = new URL(req.url);
				const from = Number(u.searchParams.get("from"));
				const length = Number(u.searchParams.get("length"));
				const trim = u.searchParams.has("length") && Number.isFinite(from) && length > 0 ? { from, length } : undefined;
				const kind = kindOf(u.searchParams.get("kind") ?? "image");
				const type = u.searchParams.get("type") ?? "image/png";
				// A clip or sound that was sent by the streaming upload (/api/studio/upload): the piece is cut from the stored file.
				const fileId = u.searchParams.get("fileId");
				if (fileId) return json(await uploadReference(kind, type, { file: getFile(fileId).path }, trim));
				// A body is read into memory with a strict streaming cap before full allocation.
				const limit = REF_LIMITS[kind];
				let rawBytes: Uint8Array;
				try {
					rawBytes = await readLimitedBytes(req, limit);
				} catch (error) {
					if (error instanceof RequestBodyTooLarge) {
						return json(
							{
								error:
									kind === "image"
										? "The reference picture is too big (30 MB at most)."
										: "This file is too big to send. Trim it on the timeline and pick the selected clip.",
							},
							413,
						);
					}
					throw error;
				}
				const bytes = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
				return json(await uploadReference(kind, type, bytes, trim));
			}
		}
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return fail(error);
	}
}
