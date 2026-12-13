import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Output } from "@/ai/provider";
import { readLimitedText, RequestBodyTooLarge } from "@/utils/request-body";
import { ModalProxyError, modalProxy } from "../service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;
const MAX_JSON_CHARS = 2 * 1024 * 1024;

function forbidden(req: Request): Response | null {
	if (req.headers.has("x-studio-key") || req.headers.has("x-modal-token-id") || req.headers.has("x-modal-token-secret")) {
		return json({ error: "Modal credentials are server-only" }, 403);
	}
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json({ error: "Cross-origin request refused" }, 403);
	const origin = req.headers.get("origin");
	if (origin && origin !== `http://${host}`) return json({ error: "Cross-origin request refused" }, 403);
	if (req.method !== "GET" && req.headers.get("x-studio") !== "1") return json({ error: "The editor request marker is missing" }, 403);
	return null;
}

function fail(error: unknown): Response {
	if (error instanceof RequestBodyTooLarge) return json({ error: "Request body is too large." }, 413);
	const message = String((error as Error)?.message ?? error ?? "Modal proxy failed").slice(0, 500);
	if (error instanceof ModalProxyError) return json({ error: message, ...(error.errorKey ? { errorKey: error.errorKey } : {}) }, error.status);
	return json({ error: message }, 400);
}

async function body(req: Request): Promise<Record<string, unknown>> {
	const raw = await readLimitedText(req, MAX_JSON_CHARS);
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		throw new ModalProxyError("A JSON object is required.");
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new ModalProxyError("A JSON object is required.");
	return value as Record<string, unknown>;
}

const outputOf = (value: unknown): Output => {
	if (value !== "image" && value !== "video" && value !== "audio") throw new ModalProxyError("Unknown result kind.");
	return value;
};

const fileName = (value: string | null): string => {
	const base = path
		.basename(String(value || "upload.bin"))
		.replace(/[^\w .()@-]+/g, "_")
		.trim()
		.replace(/^\.+/, "")
		.slice(-120);
	if (!base || /^\.+$/.test(base)) return "upload.bin";
	return base;
};

function byteLimitStream(maxBytes: number): Transform {
	let seen = 0;
	return new Transform({
		transform(chunk: Buffer, _encoding, callback) {
			seen += chunk.length;
			if (seen > maxBytes) {
				callback(new ModalProxyError("The upload is too large.", 413));
				return;
			}
			callback(null, chunk);
		},
	});
}

export async function GET(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head, id, action] = (await ctx.params).path;
	try {
		if (head === "status") return json(modalProxy.connection());
		if (head === "jobs" && id && action === "status") return json(modalProxy.status(id));
		if (head === "jobs" && id && !action) return json(modalProxy.answer(id));
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return fail(error);
	}
}

export async function POST(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const [head, id, action] = (await ctx.params).path;
	try {
		if (head === "check") return json(await modalProxy.check());
		if (head === "upload") {
			if (!req.body) throw new ModalProxyError("The upload has no bytes.");
			const declared = Number(req.headers.get("content-length") ?? 0);
			if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) throw new ModalProxyError("The upload is too large.", 413);
			const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "gaziyav-modal-upload-"));
			const resolvedDir = path.resolve(directory);
			const target = path.resolve(resolvedDir, fileName(new URL(req.url).searchParams.get("name")));
			if (!target.startsWith(`${resolvedDir}${path.sep}`)) {
				await fs.promises.rm(directory, { recursive: true, force: true });
				throw new ModalProxyError("Invalid upload filename.", 400);
			}
			try {
				await pipeline(
					Readable.fromWeb(req.body as unknown as import("stream/web").ReadableStream<Uint8Array>),
					byteLimitStream(MAX_UPLOAD_BYTES),
					fs.createWriteStream(target),
					{ signal: req.signal },
				);
				return json({ url: await modalProxy.upload(target, req.signal) });
			} finally {
				await fs.promises.rm(directory, { recursive: true, force: true });
			}
		}
		if (head === "jobs" && !id) {
			const b = await body(req);
			const endpoint = String(b.endpoint ?? "").trim();
			if (!endpoint) throw new ModalProxyError("A Modal model id is required.");
			if (!b.input || typeof b.input !== "object" || Array.isArray(b.input)) throw new ModalProxyError("Model inputs must be a JSON object.");
			return json(modalProxy.submit(endpoint, b.input as Record<string, unknown>, outputOf(b.output), typeof b.resumeKey === "string" ? b.resumeKey : undefined));
		}
		if (head === "jobs" && id && action === "cancel") return json({ cancelled: await modalProxy.cancel(id) });
		if (head === "download") {
			const b = await body(req);
			const output = outputOf(b.output);
			const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "gaziyav-modal-result-"));
			const extension = output === "video" ? "mp4" : output === "audio" ? "wav" : "png";
			const target = path.join(directory, `result.${extension}`);
			try {
				await modalProxy.download(b.url, target, req.signal);
			} catch (error) {
				await fs.promises.rm(directory, { recursive: true, force: true });
				throw error;
			}
			const stream = fs.createReadStream(target);
			stream.on("close", () => void fs.promises.rm(directory, { recursive: true, force: true }));
			const type = output === "video" ? "video/mp4" : output === "audio" ? "audio/wav" : "image/png";
			return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { headers: { "Content-Type": type, "Content-Length": String(fs.statSync(target).size), "Cache-Control": "no-store" } });
		}
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return fail(error);
	}
}
