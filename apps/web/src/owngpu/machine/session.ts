// A session's money (docs/OWN-GPU.md §11): (destroyed − rented) × $/h + the bytes over the host's line × its rates, split
// across the session's jobs by their GPU seconds. Vast does not bill the card while the image loads, so this is a little
// above Vast's own figure — never below; the balance read before and after is kept beside it.
export interface Billable {
	rentedAt?: number;
	createdAt: number;
	destroyedAt?: number;
	offer: { usdHour: number; downUsdGb: number; upUsdGb: number };
	downBytes: number;
	upBytes: number;
	jobs?: Record<string, number>;
}

export function sessionSeconds(s: Billable, now: number): number {
	const from = s.rentedAt ?? s.createdAt;
	return Math.max(0, ((s.destroyedAt ?? now) - from) / 1000);
}

export function sessionUsd(s: Billable, now: number): number {
	const card = (sessionSeconds(s, now) / 3600) * s.offer.usdHour;
	const line = (s.downBytes / 1e9) * s.offer.downUsdGb + (s.upBytes / 1e9) * s.offer.upUsdGb;
	return Math.round((card + line) * 10000) / 10000;
}

/** Each job's share of the session's dollars by its GPU seconds (all equal when none reported). */
export function splitByJobs(s: Billable, now: number): Record<string, number> {
	const jobs = s.jobs ?? {};
	const ids = Object.keys(jobs);
	if (!ids.length) return {};
	const total = sessionUsd(s, now);
	const secs = ids.reduce((a, id) => a + Math.max(0, jobs[id] || 0), 0);
	const out: Record<string, number> = {};
	for (const id of ids) out[id] = Math.round((secs > 0 ? (total * Math.max(0, jobs[id] || 0)) / secs : total / ids.length) * 10000) / 10000;
	return out;
}

/** The balance moved by more than 10 % away from the booked figure (shown in the row). */
export function balanceDrift(s: { usd?: number; balanceBefore?: number; balanceAfter?: number }): number | null {
	if (s.usd === undefined || s.balanceBefore === undefined || s.balanceAfter === undefined) return null;
	const spent = s.balanceBefore - s.balanceAfter;
	if (s.usd <= 0.005 && spent <= 0.005) return null;
	const drift = Math.abs(spent - s.usd) / Math.max(s.usd, 0.01);
	return drift > 0.1 ? Math.round(drift * 100) / 100 : null;
}
