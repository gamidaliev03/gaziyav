import type { CancelAccountResult, Post } from "./types";

/**
 * Cancels every account created during a handoff without discarding errors.
 * Reports exact per-account outcomes and never issues a blanket "nothing was posted" message on partial cancellation.
 */
export async function cancelHandoffPosts(
	posts: Post[],
	cancelOne: (post: Post) => Promise<CancelAccountResult>,
	formatAllCancelled: () => string = () => "Cancelled: nothing was posted.",
): Promise<{ allCancelled: boolean; outcomes: CancelAccountResult[]; summary: string }> {
	const outcomes: CancelAccountResult[] = await Promise.all(
		posts.map(async (p): Promise<CancelAccountResult> => {
			try {
				return await cancelOne(p);
			} catch (error) {
				const msg = (error as Error)?.message || "Cancellation could not be confirmed.";
				const alreadyPublished = /already being published|already published|hasn't started/i.test(msg);
				return {
					postId: p.id,
					accountId: p.accountId,
					accountName: p.accountName,
					platform: p.platform,
					outcome: alreadyPublished ? "too_late" : "confirmation_unknown",
					url: p.url,
					error: msg,
				};
			}
		}),
	);
	const cancelled = outcomes.filter((o) => o.outcome === "cancelled").length;
	const tooLate = outcomes.filter((o) => o.outcome === "too_late").length;
	const unknown = outcomes.filter((o) => o.outcome === "confirmation_unknown" || o.outcome === "cancelling").length;
	if (cancelled === posts.length) {
		return { allCancelled: true, outcomes, summary: formatAllCancelled() };
	}
	const parts: string[] = [];
	if (cancelled > 0) parts.push(`${cancelled} cancelled`);
	if (tooLate > 0) parts.push(`${tooLate} already publishing/published`);
	if (unknown > 0) parts.push(`${unknown} unconfirmed`);
	return {
		allCancelled: false,
		outcomes,
		summary: `Partial cancellation (${parts.join(", ")}). Check each account in the post list.`,
	};
}
