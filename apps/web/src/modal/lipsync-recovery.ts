import { paidMap } from "@/ai/paid-jobs";
import { StudioError } from "@/studio/server/errors";
import { modalAccountMark, modalConnection } from "./connection";
import { modalResultScope } from "./results";

export interface AcceptedModalLipsync {
	id: string;
	account: string;
}

/** Read the accepted ID before quote, upload, or generation. runModal verifies the saved owner through GET. */
export function acceptedModalLipsync(resumeKey: string | undefined): AcceptedModalLipsync | undefined {
	const connection = modalConnection();
	if (!resumeKey || !connection) return;
	const account = modalAccountMark(connection)!;
	const scope = modalResultScope(connection.baseUrl);
	const paid = paidMap<{ id: string; at: number; scope?: string }>("modal");
	const record = paid.get(`${scope}:${resumeKey}`) ?? paid.get(resumeKey);
	if (record?.scope && record.scope !== scope) {
		throw new StudioError("Reconnect the Modal workspace that accepted this lipsync to recover its result.");
	}
	if (typeof record?.id === "string" && record.id) return { id: record.id, account };
}
