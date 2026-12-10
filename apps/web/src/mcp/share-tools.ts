// post: Claude publishes through Gaziyav's own Share → Post (Late's API, the accounts the user connected once in
// Settings → Share): the same export, the same rows in the header chip, the same Retry. First a dry run that says what
// would go out (the user says yes once in the chat), then confirm:true renders, posts, waits and reports each link.
import { EditorCore } from "@/core";
import { renderStillFrame } from "@/export/still-frame";
import { captionFor, isVertical, PLATFORM_LABEL, parseHashtags, type Platform, type PostText, textIssues, youtubeTitle } from "@/share/caption";
import { mainVideoIds, needsLateKey, smmTargets, startPost, tiktokOptions, timelineSeconds, useShare } from "@/share/client";
import { DELIVERY, renderSpec, specLine } from "@/platforms/delivery";
import { type PlatformId, platformSpec } from "@/platforms/table";
import { postedDescription, tableIdOf } from "@/share/smm/rules";
import type { SmmPlan } from "@/share/smm/types";
import type { LateAccount, TikTokChoice } from "@/share/late";
import type { Post } from "@/share/types";
import { TICKS_PER_SECOND } from "@/wasm";

type Args = Record<string, unknown>;
const ed = () => EditorCore.getInstance();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PLATFORMS: Platform[] = ["youtube", "instagram", "tiktok"];
/** How long the cover shows at the start of the posted file (the Export window's own lead). */
const COVER_SECONDS = 0.1;

/** A cover from seconds of the timeline or a Media picture id; null when none was asked for. */
export async function coverImage(arg: unknown): Promise<{ image: ImageBitmap; seconds: number } | null> {
	if (arg === undefined || arg === null || arg === "") return null;
	const editor = ed();
	const project = editor.project.getActive();
	const fps = project.settings.fps.numerator / project.settings.fps.denominator;
	const seconds = Math.max(1, Math.round(COVER_SECONDS * fps)) / fps;
	const text = String(arg).trim();
	if (/^\d+(\.\d+)?$/.test(text)) {
		const { blob } = await renderStillFrame(editor, project.settings.canvasSize, Math.round(Number(text) * TICKS_PER_SECOND));
		return { image: await createImageBitmap(blob), seconds };
	}
	const asset = editor.media.getAssets().find((a) => a.id === text || (text.length >= 6 && a.id.startsWith(text)));
	if (!asset?.file || asset.type !== "image") throw new Error(`cover: give seconds of the timeline (e.g. 1.5) or the id of a picture in Media; "${text}" is neither.`);
	return { image: await createImageBitmap(asset.file), seconds };
}

const at = (v: unknown): number | null => {
	if (v === undefined || v === null || v === "") return null;
	const t = Date.parse(String(v));
	if (!Number.isFinite(t)) throw new Error(`at: an ISO time like 2026-11-10T18:00:00+07:00; "${String(v)}" isn't one.`);
	return t > Date.now() + 60_000 ? t : null;
};

const TIKTOK_LEVEL: Record<string, string> = { public: "PUBLIC_TO_EVERYONE", unlisted: "MUTUAL_FOLLOW_FRIENDS", private: "SELF_ONLY" };

async function tiktokChoice(account: LateAccount, privacy: string): Promise<TikTokChoice> {
	const o = await tiktokOptions(account.id);
	const levels = o.privacyLevels.map((l) => l.value);
	const want = TIKTOK_LEVEL[privacy] ?? "PUBLIC_TO_EVERYONE";
	return { privacyLevel: levels.includes(want) ? want : (levels[0] ?? want), allowComment: o.allow.comment, allowDuet: false, allowStitch: false };
}

function row(p: Post): string {
	const who = `${PLATFORM_LABEL[p.platform]}${p.accountName ? ` (${p.accountName})` : ""}`;
	if (p.state === "done") return `${who}: posted${p.url ? ` ${p.url}` : ` — ${p.stage ?? "the link comes later"}`}`;
	if (p.state === "scheduled") return `${who}: scheduled for ${p.at ? new Date(p.at).toISOString() : "later"}`;
	if (p.state === "failed") return `${who}: failed — ${p.error ?? "the post failed"}${p.errorDetail ? ` (${p.errorDetail})` : ""}`;
	if (p.state === "cancelled") return `${who}: cancelled`;
	return `${who}: ${p.stage ?? p.state} ${Math.round(p.progress * 100)} %`;
}

export async function postTool(args: Args): Promise<string> {
	const share = useShare.getState();
	if (args.check) {
		const s = await share.refresh(true);
		const list = (s?.posts ?? []).slice(0, 10);
		return list.length ? `Recent posts:\n${list.map((p) => `- ${row(p)} · «${p.project}»`).join("\n")}` : "No posts yet.";
	}
	const editor = ed();
	const project = editor.project.getActiveOrNull() ?? (() => { throw new Error("No project is open."); })();
	const state = await share.refresh(true);
	if (!state || needsLateKey(state)) {
		throw new Error("Posting isn't set up yet: the user pastes the Late key and connects the accounts once in Gaziyav → Settings → Share (their own sign-in; Claude can't do it). Tell them, then call post again.");
	}
	const wanted = (Array.isArray(args.platforms) && args.platforms.length ? args.platforms.map(String) : PLATFORMS).filter((p): p is Platform => PLATFORMS.includes(p as Platform));
	const accounts = (state.late?.accounts ?? []).filter((a) => wanted.includes(a.platform));
	const stale = accounts.filter((a) => a.reconnect);
	const targets = accounts.filter((a) => !a.reconnect);
	if (!targets.length) {
		const have = (state.late?.accounts ?? []).map((a) => `${PLATFORM_LABEL[a.platform]} (${a.name})`).join(", ") || "none";
		throw new Error(`No connected account for ${wanted.map((p) => PLATFORM_LABEL[p]).join(", ")} (connected: ${have}${stale.length ? `; ${stale.map((a) => a.name).join(", ")} must be reconnected` : ""}). The user connects them in Gaziyav → Settings → Share.`);
	}
	const platforms = [...new Set(targets.map((a) => a.platform))];
	const text: PostText = { title: String(args.title ?? "").trim(), description: String(args.description ?? "").trim(), hashtags: String(args.hashtags ?? "").trim() };
	const optimizeOn = args.optimize === true;
	if (!optimizeOn && !text.description && !text.title) throw new Error("Give at least a description (and a title for YouTube) and hashtags — or optimize:true: the post goes out with exactly this text.");
	const seconds = timelineSeconds(editor);
	if (seconds <= 0) throw new Error("The timeline is empty: there is nothing to post.");
	const issues = textIssues(platforms, optimizeOn ? { title: "", description: "", hashtags: "" } : text, seconds);
	const blocking = issues.filter((i) => i.blocking);
	const say = (i: (typeof issues)[number]) => i.message.replace(/\{(\w+)\}/g, (all, k: string) => String(i.vars[k] ?? all));
	if (blocking.length) throw new Error(`Fix first (nothing was posted): ${blocking.map(say).join(" ")}`);
	const size = project.settings.canvasSize;
	const vertical = !isVertical(size);
	if (vertical && args.vertical !== true) throw new Error(`The project is ${size.width}×${size.height}, not 9:16: Shorts, Reels and TikTok take vertical video. Call again with vertical:true (a 9:16 copy is posted, the project stays as it is), or make it vertical first (edit make_vertical).`);
	if (vertical && !mainVideoIds(editor).length) throw new Error("vertical:true needs video clips on the main track (the reframe follows the person in them).");
	const privacy = args.privacy === "private" || args.privacy === "unlisted" ? args.privacy : "public";
	// «Оптимизировать (Claude)»: each platform's own post (the same plan the Post sheet shows and the user can edit)
	let plan: SmmPlan | null = null;
	const smmLines: string[] = [];
	if (optimizeOn) {
		const ids = [...new Set(targets.map((a) => tableIdOf(a.platform, !vertical || args.vertical === true, seconds)))];
		plan = await freshPlan(editor, ids, seconds);
		if (/^\d+(\.\d+)?$/.test(String(args.cover ?? ""))) plan = { ...plan, entries: plan.entries.map((e) => ({ ...e, cover: Number(args.cover) })) };
		for (const x of smmTargets(editor, targets, plan.entries, args.vertical === true)) {
			if (x.spec.blocked) throw new Error(`Fix first (nothing was posted): ${say({ message: x.spec.blocked.text, vars: x.spec.blocked.vars ?? {} } as never)}`);
			const e = x.entry;
			if (!e) continue;
			const d = DELIVERY[x.id];
			smmLines.push(
				`→ ${platformSpec(x.id)?.label} (${x.account.name})${e.title ? ` title «${e.title}»` : ""} · text «${postedDescription(e, seconds).slice(0, 140)}» · ${e.hashtags.join(" ")}${e.tags.length ? ` · tags ${e.tags.join(", ")}` : ""} · language ${e.language}${e.category ? ` · category ${e.category}` : ""} · cover ${e.cover === null ? "the platform's" : `${e.cover} s`} · AI label ${e.ai ? (d.aiField ? `on (${d.aiField})` : "on — set by hand") : "off"} · file ${specLine(x.spec, size)}`,
			);
		}
	}
	let when: number | null;
	if (args.at === "best") {
		const { smmTiming } = await import("@/share/smm/client");
		const timing = await smmTiming(targets.map((a) => ({ id: a.id, platform: a.platform })));
		const best = timing.filter((x) => x.at !== null).sort((a, b) => (a.at as number) - (b.at as number))[0];
		if (!best || best.at === null) {
			const why = timing.map((x) => `${PLATFORM_LABEL[x.platform]}: ${x.at === null ? (x.why === "addon" ? "Late's analytics is not on for the user's plan" : x.why === "few" ? "too few past posts" : "Late gave no numbers") : "ok"}`).join("; ");
			throw new Error(`No numbers for the best hour (${why || "no accounts"}): nothing was posted. Give at as an ISO time, or leave it out to post now.`);
		}
		when = best.at;
		smmLines.push(`best hour: ${new Date(best.at).toISOString()} — from ${best.posts} of the account's own posts (Late's analytics, ${PLATFORM_LABEL[best.platform]})`);
	} else when = at(args.at);
	const tiktok = targets.find((a) => a.platform === "tiktok");
	const tiktokPick = tiktok ? await tiktokChoice(tiktok, privacy) : undefined;
	const tags = parseHashtags(text.hashtags);
	const caption = captionFor(text);
	const summary = [
		`${Math.round(seconds * 10) / 10} s ${vertical ? "9:16 copy" : `${size.width}×${size.height}`} of «${project.metadata.name}»`,
		...(plan
			? smmLines
			: [
					...targets.map((a) => `→ ${PLATFORM_LABEL[a.platform]} (${a.name})${a.platform === "youtube" ? ` title «${youtubeTitle(text, project.metadata.name)}»` : ""}${a.platform === "tiktok" && tiktokPick ? ` who can watch: ${tiktokPick.privacyLevel}` : ""}`),
					`text (${caption.length} chars): «${caption.slice(0, 160)}${caption.length > 160 ? "…" : ""}»${tags.length ? ` · ${tags.length} hashtags` : ""}`,
				]),
		...(plan && tiktokPick ? [`TikTok who can watch: ${tiktokPick.privacyLevel}`] : []),
		`privacy ${privacy} · ${when ? `scheduled ${new Date(when).toISOString()}` : "now"}${args.cover !== undefined ? ` · cover from ${String(args.cover)}` : ""}`,
		...issues.filter((i) => !i.blocking).map((i) => `note: ${say(i)}`),
		...(stale.length ? [`skipped (reconnect in Settings → Share): ${stale.map((a) => a.name).join(", ")}`] : []),
	];
	if (args.confirm !== true) {
		return `Ready to post — nothing is posted yet:\n${summary.join("\n")}\nShow this to the user and ask once («Post it?»). After their yes call post again with the same arguments and confirm:true.`;
	}
	if (tiktok) {
		throw new Error("TikTok requires previewing the finalized video and confirming consent per account in Gaziyav → Share → Post. Nothing was posted to TikTok.");
	}
	const cover = plan ? null : await coverImage(args.cover);
	const made = await startPost(editor, { platforms, targets, text, privacy, at: when, vertical, ...(cover ? { cover } : {}), ...(plan ? { smm: { entries: plan.entries } } : {}) });
	const ids = new Set(made.map((p) => p.id));
	// The rows are followed until each one is out (or failed), at most a few minutes: what is still processing then is
	// said, and post {check:true} reads it later (the posts go on in Gaziyav either way).
	const until = Date.now() + 4 * 60_000;
	let rows: Post[] = made;
	let open: Post[] = made;
	for (;;) {
		const s = await fetch("/api/share/state?fresh=1", { headers: { "X-Studio": "1" }, signal: AbortSignal.timeout(20_000) })
			.then((r) => (r.ok ? (r.json() as Promise<{ posts?: Post[] }>) : null))
			.catch(() => null);
		if (s?.posts) rows = s.posts.filter((p) => ids.has(p.id));
		open = rows.filter((p) => p.state === "uploading" || p.state === "queued" || p.state === "manual" || (p.state === "done" && !p.url && p.platform !== "tiktok"));
		if (!open.length || Date.now() > until) break;
		await sleep(2000);
	}
	void useShare.getState().refresh(true);
	const failed = rows.filter((p) => p.state === "failed");
	const head = failed.length ? `${rows.length - failed.length} of ${rows.length} went out` : open.length ? "Handed over; the platforms are still processing" : when ? "Scheduled" : "Posted";
	return `${head}:\n${rows.map((p) => `- ${row(p)}`).join("\n")}${failed.length ? "\nFix what the failure says, then post again (only the failed platforms), or the user presses Retry in Gaziyav's header." : ""}${open.length ? "\npost {check:true} in a few minutes gives the links." : ""}`;
}

/** This project's SMM plan for these platforms: the kept one when it fits the cut (the user may have edited it), else Claude makes it. */
async function freshPlan(editor: EditorCore, ids: PlatformId[], seconds: number): Promise<SmmPlan> {
	const { optimize, useSmm } = await import("@/share/smm/client");
	const kept = useSmm.getState().plans[editor.project.getActive().metadata.id];
	if (kept && Math.abs(kept.seconds - seconds) < 0.05 && ids.every((id) => kept.entries.some((e) => e.platform === id))) return kept;
	return optimize(editor, ids);
}

/** export {optimize:true, platforms}: one file per distinct platform file, its texts and cover beside it. */
export async function smmExportTool(args: Args): Promise<string> {
	const editor = ed();
	if (!editor.project.getActiveOrNull()) throw new Error("No project is open.");
	const asked = (Array.isArray(args.platforms) ? args.platforms : args.platform ? [args.platform] : []).map(String);
	const ids = [...new Set(asked.map((x) => platformSpec(x)?.id).filter((x): x is PlatformId => !!x))];
	if (!ids.length) throw new Error("platforms: give where it goes — tiktok, reels, shorts, youtube, feed, vk, telegram, dzen, rutube.");
	const seconds = timelineSeconds(editor);
	if (seconds <= 0) throw new Error("The timeline is empty: there is nothing to export.");
	const project = editor.project.getActive();
	const facts = { canvas: project.settings.canvasSize, fps: project.settings.fps.numerator / project.settings.fps.denominator, seconds };
	const specs = ids.map((id) => renderSpec(id, facts));
	const skipped = specs.filter((x) => x.blocked).map((x) => x.blocked?.text.replace(/\{(\w+)\}/g, (all, k: string) => String(x.blocked?.vars?.[k] ?? all)));
	const plan = await freshPlan(editor, ids, seconds);
	const { exportForPlatforms } = await import("@/share/smm/client");
	const out = await exportForPlatforms(editor, plan, ids, { signal: new AbortController().signal, ...(typeof args.folder === "string" && args.folder ? { folder: args.folder } : {}) });
	const lines = out.map((o) => `- ${o.path} — ${o.platforms.map((id) => platformSpec(id)?.label).join(", ")} · ${specLine(specs.find((x) => x.platform === o.platforms[0]) ?? specs[0], facts.canvas)}`);
	const texts = plan.entries.filter((e) => ids.includes(e.platform)).map((e) => `- ${platformSpec(e.platform)?.label}: ${e.title ? `«${e.title}» · ` : ""}${e.hashtags.join(" ")} · AI label ${e.ai ? (DELIVERY[e.platform].aiField ? "on" : "on — set it by hand when uploading") : "off"}`);
	return [`Exported ${out.length} file${out.length > 1 ? "s" : ""} (each with its .txt texts and cover .jpg beside it):`, ...lines, "Posts:", ...texts, ...(skipped.length ? [`Not made: ${skipped.join(" ")}`] : [])].join("\n");
}
