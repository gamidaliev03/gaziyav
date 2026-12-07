// Compatibility only: the legacy hosted implementation and its paid task runner were removed.
// Remaining callers share Modal's connection, upload/result handles and local spend ledger.
import { hasModalConnection } from "@/modal/connection";
import { addModalSpend } from "@/modal/provider";

export {
	fetchModalResult as fetchKieResult,
	modalSpent as kieSpent,
	uploadToModal as uploadToKie,
} from "@/modal/provider";

/** Presence sentinel for a legacy hasKey caller. This is never a credential or an authorization value. */
export function kieKey(): string | null {
	return hasModalConnection() ? "modal" : null;
}

export function kieHint(): string | null {
	return hasModalConnection() ? "Modal" : null;
}

// eslint-disable-next-line opencut/prefer-object-params -- positional arguments are the legacy compatibility signature.
export function addKieSpend(task: string, usd: number): void {
	Reflect.apply(addModalSpend, undefined, [task, usd]);
}
