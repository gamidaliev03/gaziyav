import { useT } from "@/i18n";
import type { checkDelivery } from "@/subtitles/delivery-check";
import { downloadBlob } from "@/utils/browser";

export type SubtitleReview = {
	name: string;
	report: ReturnType<typeof checkDelivery>;
};

const labels = {
	overlap: "Times overlap",
	outside: "Ends after the source",
	long: "Over 42 characters per line or two lines",
	fast: "Over 20 characters per second",
	duplicate: "Same text twice in a row",
	invalid: "Check the layout and times",
} as const;

export function Review({ review, expanded = false }: { review: SubtitleReview; expanded?: boolean }) {
	const t = useT();
	const { issues, output, format } = review.report;
	const base = review.name.replace(/\.(srt|vtt)$/i, "");
	function describe(issue: (typeof issues)[number]) {
		const { cue, atMs, kind, fixed } = issue;
		const prefix = cue ? `#${cue} · ` : "";
		const at = kind === "invalid" ? "" : new Date(atMs).toISOString().slice(11, 23);
		const time = atMs >= 86400000 ? Math.floor(atMs / 3600000) + at.slice(2) : at;
		const problem = prefix + (time ? time + " · " : "") + t(labels[kind]);
		if (!fixed) return problem;
		// An overlap is reported at the later cue, but the previous block is trimmed.
		const block = kind === "overlap" ? cue - 1 : cue;
		return problem + " · " + t("Block #{block} ends earlier in the copy", { block });
	}
	return <details data-subtitle-report="" open={expanded}>
		<summary>{t("Subtitle check")} · {issues.length || t("No warnings")}</summary>
		<p className="gz-speech-hint">{t("Original file times")} · {review.name}</p>
		{output && <>
			<p>{t("Only end times change, by up to 0.25 s. Reopen the copy to use it.")}</p>
			<button type="button" data-subtitle-copy="" className="gz-speech-link"
				onClick={() => downloadBlob({ blob: new Blob([output], { type: "text/plain;charset=utf-8" }), filename: base + ".checked." + format })}>
				{t("Save checked copy")}
			</button>
		</>}
		<ol>{issues.slice(0, 12).map((issue, index) => <li key={index}>{describe(issue)}</li>)}</ol>
		{!!issues.length && <button type="button" data-subtitle-log="" className="gz-speech-link"
			onClick={() => downloadBlob({ blob: new Blob([issues.map(describe).join("\n")], { type: "text/plain;charset=utf-8" }), filename: base + ".report.txt" })}>
			{t("Save full report")} · {issues.length}
		</button>}
	</details>;
}
