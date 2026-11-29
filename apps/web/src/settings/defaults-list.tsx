"use client";

// Settings → Services → «Defaults» (WISHES 101 / 122): one row per job — Pictures, Video, Voice, Voice clone, Lipsync,
// Text, the three searches — whose FIRST choice is the service that does it (a compact segmented choice of the services
// that can, those without their key greyed, saying which key; one service alone is plain text), and beside it, quieter,
// the model that service starts on with its price (a picker of that service's models only, cheapest first). The last
// row is the spend limit. The same two levels, in the panel's own style and with «As in Settings» first, are the
// project's «Services» (Project settings): a pick there is that project's only.
import { useEffect } from "react";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "sonner";
import { Section, SectionTitle } from "@/components/section";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { type FalModel, priceLine } from "@/fal/models";
import { useLang, useT } from "@/i18n";
import { SPEND_LIMIT_HELP, SpendLimitInput } from "@/studio/components/spend-limit";
import { cn } from "@/utils/ui";
import { isModelJob, isServiceJob, type JobOption, type JobRow, KEY_NAMES, optionsOfService, startOfService } from "./jobs";
import { Group, SettingRow } from "./parts";
import { setAppDefault, setProjectDefault } from "./project-defaults";
import { serviceName, serviceNeeds } from "./service-switch";
import { useServices } from "./services-store";

type T = ReturnType<typeof useT>;
const APP = "__app";

/** «$0.03 per picture», «from $0.08/s», «free», or nothing. */
export function priceText(o: JobOption, job: string, t: T): string {
	if (o.api === "own" || String(o.id).startsWith("own/")) return "";
	if (!o.price) return o.free ? t("free") : "";
	const m = { unit: o.price.unit === "run" ? "image" : o.price.unit, usd: o.price.usd, included: o.price.included, extra: o.price.extra, task: job } as unknown as FalModel;
	const line = priceLine(m, o.price.usd, t);
	return o.price.approx ? `≈ ${line}` : o.price.from ? t("from {price}", { price: line }) : line;
}

const needsLine = (o: JobOption, t: T) => (o.usable || !o.needs ? "" : t("needs a {api} key", { api: KEY_NAMES[o.needs] ?? o.needs }));

/** The options in their groups: those that can run first, then one group per key that is missing. */
function groupsOf(options: JobOption[]): Array<{ key: string; needs: string | null; items: JobOption[] }> {
	const out: Array<{ key: string; needs: string | null; items: JobOption[] }> = [{ key: "ready", needs: null, items: options.filter((o) => o.usable) }];
	for (const o of options.filter((x) => !x.usable)) {
		const k = o.needs ?? "";
		const g = out.find((x) => x.key === `key:${k}`);
		if (g) g.items.push(o);
		else out.push({ key: `key:${k}`, needs: k, items: [o] });
	}
	return out.filter((g) => g.items.length > 0);
}

/** The hooks the shell tests use: model rows keep data-fal-task / data-fal-model, the search rows data-service-*. */
const rowHooks = (job: string) => (isServiceJob(job) ? { "data-service-row": job } : isModelJob(job) ? { "data-fal-task": job } : {});
const triggerHooks = (job: string) => (isServiceJob(job) ? { "data-service-trigger": job } : {});
const listHooks = (job: string) => (isServiceJob(job) ? { "data-service-options": job } : {});
const itemHooks = (job: string, id: string) => (isServiceJob(job) ? { "data-service-option": id } : { "data-fal-model": id });

/** The models of ONE service (the row's chosen one), cheapest first: never another service's beside them. */
function OptionItems({ row, service, t, ru }: { row: JobRow; service: string; t: T; ru: boolean }) {
	return (
		<>
			{groupsOf(optionsOfService(row.options, service)).map((g) => (
				<SelectGroup key={g.key}>
					{g.needs && <SelectLabel>{t("needs a {api} key", { api: KEY_NAMES[g.needs] ?? g.needs })}</SelectLabel>}
					{g.items.map((o) => {
						const note = priceText(o, row.id, t);
						return (
							<SelectItem
								key={o.id}
								value={o.id}
								className={cn("text-xs", !o.usable && "opacity-60")}
								note={note || undefined}
								data-default-option={o.id}
								data-model-no-key={o.usable ? undefined : (o.needs ?? undefined)}
								{...itemHooks(row.id, o.id)}
							>
								{ru && o.titleRu ? o.titleRu : o.title}
							</SelectItem>
						);
					})}
				</SelectGroup>
			))}
		</>
	);
}

/** What the closed picker says: the option and its price, and the missing key in words. */
function Picked({ row, id, t, ru }: { row: JobRow; id: string; t: T; ru: boolean }) {
	const o = row.options.find((x) => x.id === id);
	if (!o) return <span className="text-muted-foreground truncate">—</span>;
	const price = priceText(o, row.id, t);
	const needs = needsLine(o, t);
	return (
		<span className="flex min-w-0 items-baseline gap-2">
			<span className="truncate">{ru && o.titleRu ? o.titleRu : o.title}</span>
			{needs ? (
				<span className="shrink-0 text-amber-500" data-default-needs={o.needs ?? ""}>
					{needs}
				</span>
			) : (
				price && <span className="text-muted-foreground shrink-0 tabular-nums">{price}</span>
			)}
		</span>
	);
}

/** The row's first choice: the services that can do the job (one alone: its name as plain text). `follow`: «As in Settings». */
function ServicePick({ row, value, onPick, follow, t, ru }: { row: JobRow; value: string; onPick: (service: string) => void; follow?: string; t: T; ru: boolean }) {
	if (row.services.length < 2 && !follow) {
		const only = row.services[0];
		return (
			<span className="text-muted-foreground flex h-6 items-center text-xs" data-default-service={row.id} data-service-now={only?.id ?? ""}>
				{only ? serviceName(only, t, ru) : "—"}
			</span>
		);
	}
	const items = [
		...(follow ? [{ value: APP, label: t("As in Settings"), title: follow }] : []),
		...row.services.map((s) => ({ value: s.id, label: serviceName(s, t, ru), title: serviceNeeds(s, t) || undefined, disabled: !s.usable || !s.start })),
	];
	return (
		<div className="min-w-0" data-default-service={row.id}>
		<Segmented
			value={value}
			onValueChange={onPick}
			items={items}
			aria-label={t(row.title)}
			className="w-full"
			itemProps={(v) => ({ "data-default-service-option": v, ...(v !== APP && !row.services.find((s) => s.id === v)?.usable ? { "data-service-no-key": row.services.find((s) => s.id === v)?.needs ?? "" } : {}) })}
		/>
		</div>
	);
}

/** The model the row's service starts on, quieter, as a picker of that service's models only. */
function ModelPick({ row, service, value, onPick, t, ru, hooks = true }: { row: JobRow; service: string; value: string; onPick: (id: string) => void; t: T; ru: boolean; hooks?: boolean }) {
	const mine = optionsOfService(row.options, service);
	const current = row.services.find((s) => s.id === service);
	if (!mine.length) {
		const needs = current ? serviceNeeds(current, t) : "";
		return needs ? (
			<span className="text-xs text-amber-500" data-default-needs={current?.needs ?? ""}>
				{needs}
			</span>
		) : null;
	}
	return (
		<Select value={value} onValueChange={onPick}>
			<SelectTrigger className="text-muted-foreground h-7 w-full min-w-0 border-none bg-transparent px-1 text-xs shadow-none" data-default-trigger={row.id} aria-label={t(row.title)} {...(hooks ? triggerHooks(row.id) : {})}>
				<SelectValue>
					<Picked row={row} id={value} t={t} ru={ru} />
				</SelectValue>
			</SelectTrigger>
			<SelectContent data-default-options={row.id} {...(hooks ? listHooks(row.id) : {})}>
				<OptionItems row={row} service={service} t={t} ru={ru} />
			</SelectContent>
		</Select>
	);
}

/** «WaveSpeed is out of money: runs go to kie.ai» on the job's line while that lasts. */
const Moved = ({ row, t }: { row: JobRow; t: T }) =>
	row.moved ? (
		<span className="text-muted-foreground text-xs" data-default-moved={row.id}>
			{t("WaveSpeed is out of money: runs go to kie.ai")}
		</span>
	) : null;

export function DefaultsList({ scope }: { scope: "app" | "project" }) {
	const t = useT();
	const ru = useLang((s) => s.lang) === "ru";
	const state = useServices((s) => s.state);
	useEffect(() => {
		void useServices.getState().load();
	}, []);
	const fail = (e: unknown) => toast.error((e as Error).message);
	const toService = (row: JobRow, service: string, set: (id: string) => Promise<void>) => {
		const start = startOfService(row, service, row.project ?? row.app);
		if (start) void set(start).catch(fail);
	};

	if (scope === "project") {
		if (!state) return <Spinner className="mx-auto my-4" />;
		return (
			<div className="flex flex-col" data-project-defaults>
				{state.jobs.map((row) => {
					const appService = row.services.find((s) => s.id === row.service);
					const follow = t("As in Settings: {name}", { name: appService ? serviceName(appService, t, ru) : "—" });
					const service = row.projectService ?? row.service;
					return (
						<Section key={row.id} showTopBorder={false}>
							{/* a plain block, not SectionHeader: that one is one 44 px line that drops data hooks, so the model picker
							    sat clipped at the right and the services' labels ran past the dialog (1.0.74) */}
							<div className="flex w-full min-w-0 flex-col items-stretch gap-1 px-3.5 py-2" data-default-row={row.id} data-default-scope="project">
								<div className="flex items-center gap-3">
									<SectionTitle className="w-24 shrink-0">{t(row.title)}</SectionTitle>
									<div className="min-w-0 flex-1">
										<ServicePick row={row} value={row.projectService ?? APP} follow={follow} t={t} ru={ru} onPick={(v) => (v === APP ? void setProjectDefault(row.id, null).catch(fail) : toService(row, v, (id) => setProjectDefault(row.id, id)))} />
									</div>
								</div>
								<div className="flex min-w-0 flex-col pl-[6.75rem]">
									<ModelPick row={row} service={service} value={row.project ?? row.app} hooks={false} t={t} ru={ru} onPick={(id) => void setProjectDefault(row.id, id).catch(fail)} />
									<Moved row={row} t={t} />
								</div>
							</div>
						</Section>
					);
				})}
			</div>
		);
	}

	return (
		<Group title="Defaults" id="defaults">
			{!state && <Spinner className="mx-auto my-3" />}
			{state?.jobs.map((row) => (
				<div key={row.id} data-default-row={row.id} data-service-now={row.service} {...rowHooks(row.id)}>
					<SettingRow label={row.title}>
						<ServicePick row={row} value={row.service} t={t} ru={ru} onPick={(v) => toService(row, v, (id) => setAppDefault(row.id, id))} />
						<ModelPick row={row} service={row.service} value={row.app} t={t} ru={ru} onPick={(id) => void setAppDefault(row.id, id).catch(fail)} />
						<Moved row={row} t={t} />
					</SettingRow>
				</div>
			))}
			{state && (
				<div data-default-row="spend">
					<SettingRow label="Confirm spending above" help={SPEND_LIMIT_HELP}>
						<SpendLimitInput />
					</SettingRow>
				</div>
			)}
		</Group>
	);
}
