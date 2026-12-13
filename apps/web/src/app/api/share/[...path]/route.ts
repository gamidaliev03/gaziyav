// Share → Post: the videos the sheet exports, the posts and their queue. The posting itself happens in the Mac app's
//   GET  /api/share/state                  → { posts }
//   GET  /api/share/sites                  → the site recipes (share/sites/*.ts)
//   GET  /api/share/due                    → posts to publish now, with their file   (the Share window)
//   POST /api/share/claim   { id }         → { ok }                                   (the Share window)
//   POST /api/share/report  { id, state, progress, stage, url, error }                 (the Share window)
//   POST /api/share/video                  raw MP4 → { id }          (kept for its posts)
//   POST /api/share/post                   { video, project, platforms, text, privacy, at } → { posts }
//   POST /api/share/write   { material, platforms, lang } → { title, description, hashtags } | { error, setup }
//   POST /api/share/retry | cancel | remove  { id }
// Late (getlate.dev, now Zernio) — the main path when its API key is saved (Settings → Share; the key itself stays in
// the app and reaches this server as a message, see share/server/late.ts):
//   GET  /api/share/state?fresh=1          → { posts, late: { key, hint, accounts, error } }
//   POST /api/share/late/connect  { platform, reconnect? } → { authUrl }  (the app opens it in a Gaziyav window)
//   GET  /api/share/late/done              ← where Late sends that window back (the app closes it)
//   POST /api/share/late/disconnect { accountId }
//   GET  /api/share/late/tiktok?account=   → TikTok's own options for that account (who can watch, interactions)
//   POST /api/share/post { …, targets: [{ platform, accountId, accountName, text?, extra?, video? }], tiktok } → { posts } (through Late)
// «Оптимизировать (Claude)» (share/server/smm.ts):
//   POST /api/share/smm          { platforms, material, seconds, frames, ai, heard, heardLanguage, lang, scenes } → { summary, entries } | { error, setup }
//   POST /api/share/smm/timing   { accounts: [{ id, platform }] } → { timing } (the accounts' own best hour, Late's analytics)
//   POST /api/share/cover        raw JPEG → { id } (YouTube's cover picture for a post)
import fs from "node:fs";
import { Readable } from "node:stream";
import { StudioError, explain } from "@/studio/server/errors";
import * as posts from "@/share/server/posts";
import { writeCaption } from "@/share/server/caption-writer";
import { isRenderedFile, renderedStream } from "@/export/server/rendered-file";
import { LeaseExpiredError, probeVideoArtifactDurationSec, releaseVideoLease, renewVideoLease, saveVideo, videoPath } from "@/share/server/store";
import { BRAIN_OFF } from "@/studio/server/brain";
import { SITES } from "@/share/sites";
import * as late from "@/share/server/late";
import { createLate } from "@/share/server/late-posts";
import { artifactMediaRevision, type TikTokChoice } from "@/share/late";
import type { LateView, PublishIntent } from "@/share/types";
import * as smm from "@/share/server/smm";

const LATE_PLATFORMS = new Set(["youtube", "instagram", "tiktok"]);

async function lateView(fresh: boolean): Promise<LateView> {
	const key = !!late.lateKey();
	const { accounts, error } = key ? await late.lateAccounts(fresh) : { accounts: [], error: undefined };
	return { key, hint: late.lateKeyHint(), accounts, ...(error ? { error } : {}) };
}

/** The page Late sends the connect window back to (the app closes the window as soon as it gets here). */
const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>Gaziyav</title><body style="font:15px -apple-system,sans-serif;display:grid;place-items:center;height:90vh;margin:0;color:#888"><p>Done — you can close this window. · Готово — окно можно закрыть.</p></body>`;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (error: unknown) =>
	json(
		{
			error: error instanceof StudioError ? error.message : explain(error),
			...(error instanceof late.LateError && error.detail ? { detail: error.detail } : {}),
			...(error instanceof LeaseExpiredError ? { code: error.code, videoId: error.videoId } : {}),
		},
		400,
	);

// Only the app itself (its window, or its main process from 127.0.0.1); writes carry X-Studio.
function forbidden(req: Request): Response | null {
	const host = (req.headers.get("host") ?? "").toLowerCase();
	if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json({ error: "Request refused" }, 403);
	const origin = req.headers.get("origin");
	if (origin && origin !== `http://${host}`) return json({ error: "Request refused" }, 403);
	if (req.method !== "GET" && req.headers.get("x-studio") !== "1") return json({ error: "Request refused" }, 403);
	return null;
}

export async function GET(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	posts.startScheduler();
	const route = (await ctx.params).path.join("/");
	if (route === "state") {
		const storage = posts.storageHealth();
		return json({
			posts: posts.list(),
			late: await lateView(new URL(req.url).searchParams.get("fresh") === "1"),
			storageHealth: storage.health,
			...(storage.backupPosts ? { backupPosts: storage.backupPosts } : {}),
		});
	}
	if (route === "late/done") return new Response(DONE_PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
	if (route === "late/tiktok") {
		try {
			return json(await late.tiktokInfo(String(new URL(req.url).searchParams.get("account") ?? "")));
		} catch (error) {
			return fail(error);
		}
	}
	if (route === "video") {
		try {
			const id = String(new URL(req.url).searchParams.get("id") ?? "");
			const file = videoPath(id);
			const size = fs.statSync(file).size;
			const range = req.headers.get("range");
			if (range) {
				const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
				if (m && (m[1] || m[2]) && size > 0) {
					const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
					const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
					if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < size) {
						const stream = Readable.toWeb(fs.createReadStream(file, { start, end })) as unknown as ReadableStream;
						return new Response(stream, {
							status: 206,
							headers: {
								"Content-Type": "video/mp4",
								"Content-Length": String(end - start + 1),
								"Content-Range": `bytes ${start}-${end}/${size}`,
								"Accept-Ranges": "bytes",
								"Cache-Control": "private, no-store",
							},
						});
					}
				}
			}
			const stream = Readable.toWeb(fs.createReadStream(file)) as unknown as ReadableStream;
			return new Response(stream, {
				status: 200,
				headers: {
					"Content-Type": "video/mp4",
					"Content-Length": String(size),
					"Accept-Ranges": "bytes",
					"Cache-Control": "private, no-store",
				},
			});
		} catch (error) {
			return fail(error);
		}
	}
	if (route === "sites") return json(SITES);
	if (route === "smm/asked") return json({ asked: smm.lastAsked() });
	if (route === "due") return json({ posts: posts.due() });
	return json({ error: "Unknown request" }, 404);
}

function postPrivacy(value: unknown): "private" | "unlisted" | "public" {
	if (value === undefined) return "public"; // Older clients omitted the default setting.
	if (value === "private" || value === "unlisted" || value === "public") return value;
	throw new StudioError("Choose who can watch this post.");
}

function parsePublishIntent(value: unknown): PublishIntent | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "object") throw new StudioError("Invalid publish intent.");
	const v = value as Record<string, unknown>;
	if (v.kind === "now") return { kind: "now" };
	if (v.kind === "schedule" && typeof v.scheduledFor === "number" && Number.isFinite(v.scheduledFor)) {
		return { kind: "schedule", scheduledFor: v.scheduledFor };
	}
	throw new StudioError("Invalid publish intent.");
}

function parseTikTokChoice(raw: unknown): TikTokChoice | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const tk = raw as Record<string, unknown>;
	const rawConsent = tk.consent && typeof tk.consent === "object" ? (tk.consent as Record<string, unknown>) : null;
	return {
		privacyLevel: String(tk.privacyLevel ?? ""),
		allowComment: tk.allowComment === true,
		allowDuet: tk.allowDuet === true,
		allowStitch: tk.allowStitch === true,
		...(rawConsent
			? {
					consent: {
						contentPreviewConfirmed: rawConsent.contentPreviewConfirmed === true,
						expressConsentGiven: rawConsent.expressConsentGiven === true,
						digest: String(rawConsent.digest ?? ""),
						mediaRevision: typeof rawConsent.mediaRevision === "string" ? rawConsent.mediaRevision.trim() : "",
					},
				}
			: {}),
	};
}

export async function POST(req: Request, ctx: Ctx) {
	const denied = forbidden(req);
	if (denied) return denied;
	const route = (await ctx.params).path.join("/");
	try {
		const binary = route === "video" || route === "cover";
		const body: Record<string, unknown> = binary ? {} : await req.json().catch(() => ({}));
		const privacy = route === "post" ? postPrivacy(body.privacy) : undefined;
		posts.startScheduler();
		if (route === "video") {
			// a long render is already on disk: read from there, not through the page's memory
			const u = new URL(req.url);
			const from = u.searchParams.get("from");
			const intentId = u.searchParams.get("intentId") ?? undefined;
			if (from && !isRenderedFile(from)) return json({ error: "The rendered file is gone. Post again." }, 400);
			const saved = await saveVideo(from ? renderedStream(from) : req.body, false, { intentId });
			const durationSec = await probeVideoArtifactDurationSec(saved.path);
			return json({
				id: saved.id,
				leaseId: saved.leaseId,
				checksum: saved.checksum,
				bytes: saved.bytes,
				mediaRevision: artifactMediaRevision(saved.checksum, saved.bytes),
				...(durationSec !== null ? { durationSec } : {}),
			});
		}
		if (route === "video/renew") {
			const ids = Array.isArray(body.ids) ? body.ids.map(String) : typeof body.id === "string" ? [body.id] : [];
			const leases = ids.map((vid) => renewVideoLease(vid));
			return json({ leases });
		}
		if (route === "video/release") {
			const ids = Array.isArray(body.ids) ? body.ids.map(String) : typeof body.id === "string" ? [body.id] : [];
			for (const vid of ids) releaseVideoLease(vid);
			return json({ ok: true });
		}
		if (route === "cover") {
			const saved = await smm.saveCoverWithChecksum(await req.arrayBuffer());
			return json({ id: saved.id, checksum: saved.checksum });
		}
		const id = String(body.id ?? "");
		switch (route) {
			case "post": {
				const text = (body.text ?? {}) as Record<string, unknown>;
				const intent = parsePublishIntent(body.intent);
				if (Array.isArray(body.targets)) {
					const made = createLate({
						video: String(body.video ?? ""),
						project: String(body.project ?? "Video"),
						targets: (body.targets as Array<Record<string, unknown>>).map((t) => {
							const own = t?.text && typeof t.text === "object" ? (t.text as Record<string, unknown>) : null;
							const targetTiktok = parseTikTokChoice(t?.tiktok);
							return {
								platform: String(t?.platform ?? "") as never,
								accountId: String(t?.accountId ?? ""),
								accountName: String(t?.accountName ?? ""),
								...(own ? { text: { title: String(own.title ?? ""), description: String(own.description ?? ""), hashtags: String(own.hashtags ?? ""), ...(Array.isArray(own.tags) ? { tags: own.tags.map(String) } : {}) } } : {}),
								...(t?.extra && typeof t.extra === "object" ? { extra: t.extra as never } : {}),
								...(typeof t?.video === "string" && t.video ? { video: t.video } : {}),
								...(targetTiktok ? { tiktok: targetTiktok } : {}),
								...(typeof t?.madeForKids === "boolean" ? { madeForKids: t.madeForKids } : {}),
								...(typeof t?.mediaDurationSec === "number" && Number.isFinite(t.mediaDurationSec) ? { mediaDurationSec: t.mediaDurationSec } : {}),
								...(typeof t?.renderVariant === "string" && t.renderVariant ? { renderVariant: t.renderVariant } : {}),
							};
						}),
						text: { title: String(text.title ?? ""), description: String(text.description ?? ""), hashtags: String(text.hashtags ?? "") },
						privacy,
						intent,
						tiktok: parseTikTokChoice(body.tiktok),
						...(typeof body.madeForKids === "boolean" ? { madeForKids: body.madeForKids } : {}),
						at: typeof body.at === "number" ? body.at : null,
						...(typeof body.clientIntentId === "string" && body.clientIntentId ? { clientIntentId: body.clientIntentId } : {}),
					});
					return json({ posts: made });
				}
				const made = posts.create({
					video: String(body.video ?? ""),
					project: String(body.project ?? "Video"),
					platforms: Array.isArray(body.platforms) ? (body.platforms as never[]) : [],
					text: { title: String(text.title ?? ""), description: String(text.description ?? ""), hashtags: String(text.hashtags ?? "") },
					privacy,
					intent,
					at: typeof body.at === "number" ? body.at : null,
				});
				return json({ posts: made });
			}
			case "write": {
				// A person's problem (no AI set up, nothing to write from) answers 200 + error, not a failed request.
				try {
					return json(await writeCaption({ material: String(body.material ?? ""), platforms: Array.isArray(body.platforms) ? (body.platforms as never[]) : [], lang: body.lang === "ru" ? "ru" : "en", signal: req.signal }));
				} catch (error) {
					const message = error instanceof Error ? error.message : "Gaziyav AI didn't manage this — nothing was changed.";
					return json({ error: message, setup: message === BRAIN_OFF });
				}
			}
			case "smm": {
				// A person's problem (Claude not connected, nothing to write from) answers 200 + error, like «write».
				try {
					return json(await smm.optimize(smm.readRequest(body), req.signal));
				} catch (error) {
					const message = error instanceof Error ? error.message : "Gaziyav AI didn't manage this — nothing was changed.";
					return json({ error: message, setup: message === BRAIN_OFF });
				}
			}
			case "smm/timing": {
				const accounts = (Array.isArray(body.accounts) ? body.accounts : []) as Array<Record<string, unknown>>;
				const list = accounts.map((a) => ({ id: String(a?.id ?? ""), platform: String(a?.platform ?? "") })).filter((a): a is { id: string; platform: "youtube" | "instagram" | "tiktok" } => !!a.id && LATE_PLATFORMS.has(a.platform));
				return json({ timing: late.lateKey() ? await smm.timing(list) : [] });
			}
			case "claim":
				return json({ ok: posts.claim(id) });
			case "report":
				posts.report(id, body as never);
				return json({ ok: true });
			case "late/connect": {
				const platform = String(body.platform ?? "");
				if (!LATE_PLATFORMS.has(platform)) throw new StudioError("Unknown service.");
				const host = req.headers.get("host") ?? "127.0.0.1";
				const authUrl = await late.connectUrl(platform as never, `http://${host}/api/share/late/done`, typeof body.reconnect === "string" && body.reconnect ? body.reconnect : undefined);
				return json({ authUrl });
			}
			case "late/disconnect":
				await late.disconnect(String(body.accountId ?? ""));
				return json({ late: await lateView(true) });
			case "retry":
				await posts.retry(id);
				return json({ posts: posts.list() });
			case "reschedule":
				if (typeof body.at !== "number" || !Number.isFinite(body.at)) throw new StudioError("Pick a valid schedule time.");
				await posts.reschedule(id, body.at);
				return json({ posts: posts.list() });
			case "publish-now":
				await posts.publishNow(id, body.confirm === true);
				return json({ posts: posts.list() });
			case "retry-cover":
				await posts.retryCover(id, typeof body.coverImage === "string" ? body.coverImage : undefined);
				return json({ posts: posts.list() });
			case "continue-without-cover":
				await posts.continueWithoutCover(id, body.confirm === true);
				return json({ posts: posts.list() });
			case "cancel": {
				const result = await posts.cancel(id);
				return json({ posts: posts.list(), result });
			}
			case "recover": {
				const action = body.action === "reset" ? "reset" : "restore-backup";
				const restored = posts.recoverStorage(action);
				const storage = posts.storageHealth();
				return json({ posts: restored, storageHealth: storage.health });
			}
			case "remove":
				posts.remove(id);
				return json({ posts: posts.list() });
		}
		return json({ error: "Unknown request" }, 404);
	} catch (error) {
		return fail(error);
	}
}
