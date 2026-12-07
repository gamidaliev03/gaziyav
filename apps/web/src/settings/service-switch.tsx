"use client";

// Generative jobs have one Modal connection and no provider/GPU switch. Search/stock keeps its original quiet service
// picker; model defaults and their project overrides live in DefaultsList.
import { useEffect } from "react";
import { toast } from "sonner";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLang, useT } from "@/i18n";
import { cn } from "@/utils/ui";
import {
	isServiceJob,
	type JobId,
	type JobRow,
	type JobService,
	KEY_NAMES,
	rowService,
	startOfService,
} from "./jobs";
import { chooseHere } from "./project-defaults";
import { useServices } from "./services-store";

/** The open project's (else Settings') service of a job, and its row; "" until the lists are read. */
export function useJobService(job: JobId): {
	row: JobRow | null;
	service: string;
	current: JobService | null;
} {
	const row = useServices(
		(s) => s.state?.jobs?.find((r) => r.id === job) ?? null,
	);
	useEffect(() => {
		if (!useServices.getState().state) void useServices.getState().load();
	}, []);
	const service = row ? rowService(row) : "";
	return {
		row,
		service,
		current: row?.services.find((s) => s.id === service) ?? null,
	};
}

/** Compatibility for search/stock callers; no generative UI calls this any more. */
export async function chooseServiceHere(
	job: JobId,
	service: string,
): Promise<void> {
	const row = useServices.getState().state?.jobs?.find((r) => r.id === job);
	if (!row) return;
	const start = startOfService(row, service, row.project ?? row.app);
	if (start) await chooseHere(job, start);
}

export const serviceName = (
	s: Pick<JobService, "name" | "nameRu">,
	t: ReturnType<typeof useT>,
	ru: boolean,
): string => (ru && s.nameRu ? s.nameRu : t(s.name));
export const serviceNeeds = (
	s: JobService,
	t: ReturnType<typeof useT>,
): string =>
	s.usable || !s.needs
		? ""
		: t("needs a {api} key", { api: KEY_NAMES[s.needs] ?? s.needs });

export function ServiceSwitch({
	job,
	className,
}: {
	job: JobId;
	className?: string;
}) {
	const t = useT();
	const ru = useLang((s) => s.lang) === "ru";
	const { row, service, current } = useJobService(job);
	if (!isServiceJob(job) || !row || !current) return null;
	const name = serviceName(current, t, ru);
	const needs = serviceNeeds(current, t);
	const hooks = { "data-service-now": service, "data-service-job": job };
	const word = <span className="truncate">{name}</span>;
	const title = needs || undefined;
	if (row.services.length < 2) {
		return (
			<span
				className={cn(
					"text-muted-foreground flex h-8 max-w-28 shrink-0 items-center gap-1 px-1 text-xs",
					className,
				)}
				title={title}
				{...hooks}
			>
				{word}
			</span>
		);
	}
	const pick = (id: string) => {
		if (id === service) return;
		void chooseServiceHere(job, id).catch((error) =>
			toast.error((error as Error).message),
		);
	};
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					title={title}
					aria-label={t("Service")}
					className={cn(
						"text-muted-foreground hover:text-foreground focus-visible:text-foreground flex h-8 max-w-28 shrink-0 items-center gap-1 rounded-md px-1 text-xs outline-none",
						className,
					)}
					{...hooks}
					data-service-switch={job}
				>
					{word}
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="end"
				className="min-w-40"
				data-service-menu={job}
			>
				<DropdownMenuRadioGroup value={service} onValueChange={pick}>
					{row.services.map((item) => {
						const off = serviceNeeds(item, t);
						return (
							<DropdownMenuRadioItem
								key={item.id}
								value={item.id}
								disabled={!item.usable || !item.start}
								className="text-xs"
								data-service-pick={item.id}
								data-service-no-key={
									item.usable ? undefined : (item.needs ?? undefined)
								}
							>
								<span className="flex w-full min-w-0 items-baseline gap-2">
									<span className="truncate">{serviceName(item, t, ru)}</span>
									{off && (
										<span className="text-muted-foreground ml-auto shrink-0">
											{off}
										</span>
									)}
								</span>
							</DropdownMenuRadioItem>
						);
					})}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
