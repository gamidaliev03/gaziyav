// The written export is looked at before «Done» (app/api/export/verify): null = whole, else what is wrong, in words.
import { t } from "@/i18n";

export type WrittenExportExpectation = { seconds?: number; fps?: number | null; audio?: boolean; format?: string; width?: number | null; alpha?: boolean };

const AUDIO = /^(mp3|wav|m4a|aac|ogg|flac|opus)$/i;

export async function checkWrittenExport(file: string, expect: WrittenExportExpectation | undefined): Promise<string | null> {
	return (await lookAtWrittenExport(file, expect)).problem;
}

/**
 * The same look, saying also whether it was really made: `verified` is true only when the server looked at the file
 * and found it whole (a check that could not run never blocks an export, but it proves nothing either — the
 * «file is verified» signal, export/proven.ts, is sent only for a file that was looked at).
 */
export async function lookAtWrittenExport(file: string, expect: WrittenExportExpectation | undefined): Promise<{ problem: string | null; verified: boolean }> {
	const unavailable = () => ({ problem: expect?.alpha ? t("the alpha channel couldn't be verified") : null, verified: false });
	try {
		const res = await fetch("/api/export/verify", {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-studio": "1" },
			body: JSON.stringify({ file, expect: { seconds: expect?.seconds ?? 0, fps: expect?.fps ?? null, audio: expect?.audio === true, video: !(expect && (AUDIO.test(expect.format ?? "") || (expect.width == null && expect.fps == null && expect.audio))), ...(expect?.alpha && { alpha: true }) } }),
			signal: AbortSignal.timeout(120_000),
		});
		if (!res.ok) return unavailable();
		const r = (await res.json()) as { ok?: boolean; streams?: { alpha?: boolean }; problems?: { text: string; vars?: Record<string, string | number> }[] };
		if (r.ok !== false) {
			if (expect?.alpha && (r.ok !== true || r.streams?.alpha !== true)) return unavailable();
			return { problem: null, verified: r.ok === true };
		}
		return { problem: (r.problems ?? []).map((p) => t(p.text, p.vars)).join("; ") || t("the file can't be read as a video or sound file"), verified: false };
	} catch {
		return unavailable();
	}
}
