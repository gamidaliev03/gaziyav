// The invite line of «My machine» (docs/OWN-GPU.md §14.2), printed by the worker on a computer with an NVIDIA card
// (gaziyav-gpu-worker/worker/mymachine.py) and pasted whole into the Vast.ai row's key field:
//   gaziyav-machine://<token>@<host>:<port>[,<host>:<port>…]#<sha256 of the certificate>
// The field tells it from a Vast.ai key by its shape. Pure: the page and the server share it.

export const INVITE_SCHEME = "gaziyav-machine://";

export interface Invite {
	token: string;
	fp: string;
	/** Where the computer may answer, in the order the worker printed them (Tailscale, then the local network). */
	addrs: Array<{ host: string; port: number }>;
}

const HEX64 = /^[0-9a-f]{64}$/;
const ADDR = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9.-]+)):(\d{1,5})$/i;

/** A pasted string is an invite line (not a Vast.ai key) when it starts with the scheme. */
export const isInvite = (s: string | null | undefined): boolean => typeof s === "string" && s.trim().toLowerCase().startsWith(INVITE_SCHEME);

/** The line → its parts, or null when it is not a whole invite (cut when copied, another program's line). */
export function parseInvite(raw: string | null | undefined): Invite | null {
	if (!isInvite(raw)) return null;
	const s = (raw as string).trim();
	const body = s.slice(INVITE_SCHEME.length);
	const at = body.indexOf("@");
	const hash = body.lastIndexOf("#");
	if (at <= 0 || hash <= at) return null;
	const token = body.slice(0, at).toLowerCase();
	const fp = body.slice(hash + 1).toLowerCase();
	if (!HEX64.test(token) || !HEX64.test(fp)) return null;
	const addrs: Invite["addrs"] = [];
	for (const part of body.slice(at + 1, hash).split(",")) {
		const m = ADDR.exec(part.trim());
		if (!m) return null;
		const port = Number(m[3]);
		if (!(port > 0 && port < 65536)) return null;
		const host = (m[1] ?? m[2]).toLowerCase();
		if (!addrs.some((a) => a.host === host && a.port === port)) addrs.push({ host, port });
	}
	return addrs.length ? { token, fp, addrs } : null;
}

export function formatInvite(i: Invite): string {
	const host = (h: string) => (h.includes(":") ? `[${h}]` : h);
	return `${INVITE_SCHEME}${i.token}@${i.addrs.map((a) => `${host(a.host)}:${a.port}`).join(",")}#${i.fp}`;
}
