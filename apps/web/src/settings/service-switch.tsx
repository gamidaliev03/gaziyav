"use client";

// The service of a job right where it is used (WISHES 122): every generator window lists only the models of the service
// chosen for its job, and says which service that is as one quiet word beside its model list. The word is the switch: a
// small menu of the services that can do the job (those without their key greyed, saying which key). A pick there is the
// open project's (the same as picking a model there: chooseHere), outside a project Settings'.
import { useEffect } from "react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useLang, useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { type JobId, type JobRow, type JobService, KEY_NAMES, rowService, startOfService } from "./jobs";
import { chooseHere } from "./project-defaults";
import { useServices } from "./services-store";

/** The open project's (else Settings') service of a job, and its row; "" until the lists are read. */
export function useJobService(job: JobId): { row: JobRow | null; service: string; current: JobService | null } {
	const row = useServices((s) => s.state?.jobs?.find((r) => r.id === job) ?? null);
	useEffect(() => {
		if (!useServices.getState().state) void useServices.getState().load();
	}, []);
	const service = row ? rowService(row) : "";
	return { row, service, current: row?.services.find((s) => s.id === service) ?? null };
}

/** Puts a job on another service here: its start model (the current pick when it is of that service) becomes the pick. */
export async function chooseServiceHere(job: JobId, service: string): Promise<void> {
	const row = useServices.getState().state?.jobs?.find((r) => r.id === job);
	if (!row) return;
	const start = startOfService(row, service, row.project ?? row.app);
	if (start) await chooseHere(job, start);
}

/** A service's name as the row says it. */
export const serviceName = (s: Pick<JobService, "name" | "nameRu">, t: ReturnType<typeof useT>, ru: boolean): string => (ru && s.nameRu ? s.nameRu : t(s.name));

/** «needs a Vast.ai key» for a service whose key is not in ("" when it can run). */
export const serviceNeeds = (s: JobService, t: ReturnType<typeof useT>): string => (s.usable || !s.needs ? "" : t("needs a {api} key", { api: KEY_NAMES[s.needs] ?? s.needs }));

/**
 * The quiet word beside a window's model list: the job's service; a menu of the others when more than one can do the
 * job. Also says, in the same quiet line, that WaveSpeed is out of money and the job runs on kie.ai for now.
 */
export function ServiceSwitch({ job, className }: { job: JobId; className?: string }) {
	const t = useT();
	const ru = useLang((s) => s.lang) === "ru";
	const { row, service, current } = useJobService(job);
	if (!row || !current) return null;
	const name = serviceName(current, t, ru);
	const needs = serviceNeeds(current, t);
	const hooks = { "data-service-now": service, "data-service-job": job, ...(row.moved ? { "data-service-moved": row.moved } : {}) };
	const word = (
		<>
			<span className="truncate">{name}</span>
			{row.moved && <span className="text-muted-foreground/70 truncate">{t("→ kie.ai")}</span>}
		</>
	);
	const title = row.moved ? t("WaveSpeed is out of money: runs go to kie.ai") : needs || undefined;
	if (row.services.length < 2) {
		return (
			<span className={cn("text-muted-foreground flex h-8 max-w-28 shrink-0 items-center gap-1 px-1 text-xs", className)} title={title} {...hooks}>
				{word}
			</span>
		);
	}
	const pick = (id: string) => {
		if (id === service) return;
		void chooseServiceHere(job, id).catch((e) => toast.error((e as Error).message));
	};
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					title={title}
					aria-label={t("Service")}
					className={cn("text-muted-foreground hover:text-foreground focus-visible:text-foreground flex h-8 max-w-28 shrink-0 items-center gap-1 rounded-md px-1 text-xs outline-none", className)}
					{...hooks}
					data-service-switch={job}
				>
					{word}
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-40" data-service-menu={job}>
				<DropdownMenuRadioGroup value={service} onValueChange={pick}>
					{row.services.map((s) => {
						const off = serviceNeeds(s, t);
						return (
							<DropdownMenuRadioItem key={s.id} value={s.id} disabled={!s.usable || !s.start} className="text-xs" data-service-pick={s.id} data-service-no-key={s.usable ? undefined : (s.needs ?? undefined)}>
								<span className="flex w-full min-w-0 items-baseline gap-2">
									<span className="truncate">{serviceName(s, t, ru)}</span>
									{off && <span className="text-muted-foreground ml-auto shrink-0">{off}</span>}
								</span>
							</DropdownMenuRadioItem>
						);
					})}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
