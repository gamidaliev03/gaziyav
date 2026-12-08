import fs from "node:fs/promises";
import path from "node:path";
import { studioHome } from "@/studio/server/settings";
import { modalConnection, type ModalConnection } from "./connection";
import { modalSpendReceiptsAvailable, readModalJobSpend } from "./provider";
import { modalJobSpend, modalSpendJobId } from "./spend";

type Scan = { offset: number; next: number; running?: Promise<void> };
const scans = new Map<string, Scan>();
const recent = 7 * 24 * 3600_000;
const generationRecord = /^(?:gen-v2-[a-f0-9]{32}|[a-f0-9]{32,64})\.json$/;

async function recoverRecentSpend(folder: string, connection: ModalConnection, scan: Scan) {
	const names = (await fs.readdir(folder)).filter((name) => generationRecord.test(name)).sort();
	let receipts = 0;
	for (let inspected = 0; inspected < Math.min(128, names.length); inspected++) {
		if (receipts >= 8 || !modalSpendReceiptsAvailable(connection) || modalConnection()?.baseUrl !== connection.baseUrl) return;
		const index = scan.offset % names.length;
		scan.offset = index + 1;
		let value: Record<string, unknown>;
		try { value = JSON.parse(await fs.readFile(path.join(folder, names[index]), "utf8")); } catch { continue; }
		if (!value || value.api !== "modal" || value.spent || (value.state !== "failed" && value.state !== "pending")) continue;
		if (typeof value.at !== "number" || Date.now() - value.at > recent) continue;
		if (typeof value.job !== "string" || !modalSpendJobId.test(value.job) || modalJobSpend(value.job) !== undefined) continue;
		receipts++;
		await readModalJobSpend(value.job, connection);
	}
}

/** Share a bounded, optional background scan between Point and Settings. Callers can return immediately. */
export function scheduleModalSpendRecovery(connection = modalConnection()): Promise<void> | undefined {
	if (!connection || !modalSpendReceiptsAvailable(connection) || (process.env.STUDIO_TEST === "1" && !process.env.LIPSYNC_HOME)) return;
	const folder = path.join(studioHome(), "ai-results");
	const key = `${folder}\n${connection.baseUrl}`;
	const scan = scans.get(key) ?? { offset: 0, next: 0 };
	if (scan.running || scan.next > Date.now()) return scan.running;
	scan.next = Date.now() + 60_000;
	scan.running = recoverRecentSpend(folder, connection, scan).catch(() => {}).finally(() => { delete scan.running; });
	scans.set(key, scan);
	return scan.running;
}
