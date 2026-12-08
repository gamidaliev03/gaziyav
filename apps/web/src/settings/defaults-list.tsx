"use client";

// Generative defaults are model-only. Search/stock rows keep their compact service picker beside the model picker.
// Project overrides use the same controls, with «As in Settings» instead of a project-specific override.
import { useEffect } from "react";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "sonner";
import { Section, SectionTitle } from "@/components/section";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { type FalModel, priceLine } from "@/fal/models";
import { useLang, useT } from "@/i18n";
import {
	SPEND_LIMIT_HELP,
	SpendLimitInput,
	SpendPermissions,
} from "@/studio/components/spend-limit";
import { cn } from "@/utils/ui";
import {
	isModelJob,
	isServiceJob,
	type JobOption,
	type JobRow,
	KEY_NAMES,
	optionsOfService,
	startOfService,
} from "./jobs";
import { Group, ServicesLoadState, SettingRow } from "./parts";
import { setAppDefault, setProjectDefault } from "./project-defaults";
import { serviceName, serviceNeeds } from "./service-switch";
import { useServices } from "./services-store";

type T = ReturnType<typeof useT>;
const APP = "__app";

/** «$0.03 per picture», «from $0.08/s», «free», or nothing. */
export function priceText(o: JobOption, job: string, t: T): string {
	if (!o.price) return o.free ? t("free") : "";
	const m = {
		unit: o.price.unit === "run" ? "image" : o.price.unit,
		usd: o.price.usd,
		included: o.price.included,
		extra: o.price.extra,
		task: job,
	} as unknown as FalModel;
	const line = priceLine(m, o.price.usd, t);
	return o.price.from ? t("from {price}", { price: line }) : line;
}

const needsLine = (o: JobOption, t: T) =>
	o.usable || !o.needs
		? ""
		: t("needs a {api} key", { api: KEY_NAMES[o.needs] ?? o.needs });

/** Ready options first, then options grouped by a missing search/stock or text-agent key. */
function groupsOf(
	options: JobOption[],
): Array<{ key: string; needs: string | null; items: JobOption[] }> {
	const out: Array<{ key: string; needs: string | null; items: JobOption[] }> =
		[{ key: "ready", needs: null, items: options.filter((o) => o.usable) }];
	for (const o of options.filter((x) => !x.usable)) {
		const k = o.needs ?? "";
		const g = out.find((x) => x.key === `key:${k}`);
		if (g) g.items.push(o);
		else out.push({ key: `key:${k}`, needs: k, items: [o] });
	}
	return out.filter((g) => g.items.length > 0);
}

const rowHooks = (job: string) =>
	isServiceJob(job)
		? { "data-service-row": job }
		: isModelJob(job)
			? { "data-fal-task": job }
			: {};
const triggerHooks = (job: string) =>
	isServiceJob(job) ? { "data-service-trigger": job } : {};
const listHooks = (job: string) =>
	isServiceJob(job) ? { "data-service-options": job } : {};
const itemHooks = (job: string, id: string) =>
	isServiceJob(job) ? { "data-service-option": id } : { "data-fal-model": id };

function OptionItems({
	row,
	options,
	t,
	ru,
}: {
	row: JobRow;
	options: JobOption[];
	t: T;
	ru: boolean;
}) {
	return (
		<>
			{groupsOf(options).map((g) => (
				<SelectGroup key={g.key}>
					{g.needs && (
						<SelectLabel>
							{t("needs a {api} key", { api: KEY_NAMES[g.needs] ?? g.needs })}
						</SelectLabel>
					)}
					{g.items.map((o) => {
						const note = priceText(o, row.id, t);
						return (
							<SelectItem
								key={o.id}
								value={o.id}
								className={cn("text-xs", !o.usable && "opacity-60")}
								note={note || undefined}
								data-default-option={o.id}
								data-model-no-key={
									o.usable ? undefined : (o.needs ?? undefined)
								}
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

function Picked({
	row,
	id,
	t,
	ru,
}: {
	row: JobRow;
	id: string;
	t: T;
	ru: boolean;
}) {
	const o = row.options.find((x) => x.id === id);
	if (!o) return <span className="text-muted-foreground truncate">—</span>;
	const price = priceText(o, row.id, t);
	const needs = needsLine(o, t);
	const title = ru && o.titleRu ? o.titleRu : o.title;
	const taskSuffix = ` · ${t(row.title)}`;
	const label = row.id === "lipsync" && title.endsWith(taskSuffix) ? title.slice(0, -taskSuffix.length) : title;
	return (
		<span className="flex min-w-0 items-baseline gap-2">
			<span className="truncate" title={title}>{label}</span>
			{needs ? (
				<span
					className="shrink-0 text-amber-500"
					data-default-needs={o.needs ?? ""}
				>
					{needs}
				</span>
			) : (
				price && (
					<span className="text-muted-foreground shrink-0 tabular-nums">
						{price}
					</span>
				)
			)}
		</span>
	);
}

/** Search/stock only: there is no provider switch for a generative job. */
function ServicePick({
	row,
	value,
	onPick,
	follow,
	t,
	ru,
}: {
	row: JobRow;
	value: string;
	onPick: (service: string) => void;
	follow?: string;
	t: T;
	ru: boolean;
}) {
	if (row.services.length < 2 && !follow) {
		const only = row.services[0];
		return (
			<span
				className="text-muted-foreground flex h-6 items-center text-xs"
				data-default-service={row.id}
				data-service-now={only?.id ?? ""}
			>
				{only ? serviceName(only, t, ru) : "—"}
			</span>
		);
	}
	const items = [
		...(follow
			? [{ value: APP, label: t("As in Settings"), title: follow }]
			: []),
		...row.services.map((s) => ({
			value: s.id,
			label: serviceName(s, t, ru),
			title: serviceNeeds(s, t) || undefined,
			disabled: !s.usable || !s.start,
		})),
	];
	return (
		<div className="min-w-0" data-default-service={row.id}>
			<Segmented
				value={value}
				onValueChange={onPick}
				items={items}
				aria-label={t(row.title)}
				// overflow-hidden: the control measures its whole labels in an invisible absolute row; without a clip that
				// row (wider than this column when a row has many services) made Settings scroll sideways.
				className="w-full overflow-hidden"
				itemProps={(v) => ({
					"data-default-service-option": v,
					...(v !== APP && !row.services.find((s) => s.id === v)?.usable
						? {
								"data-service-no-key":
									row.services.find((s) => s.id === v)?.needs ?? "",
							}
						: {}),
				})}
			/>
		</div>
	);
}

function ModelPick({
	row,
	service,
	value,
	onPick,
	t,
	ru,
	hooks = true,
	follow,
}: {
	row: JobRow;
	service?: string;
	value: string;
	onPick: (id: string) => void;
	t: T;
	ru: boolean;
	hooks?: boolean;
	follow?: string;
}) {
	const mine = service ? optionsOfService(row.options, service) : row.options;
	const current = service
		? row.services.find((s) => s.id === service)
		: undefined;
	if (!mine.length) {
		const needs = current ? serviceNeeds(current, t) : "";
		return needs ? (
			<span
				className="text-xs text-amber-500"
				data-default-needs={current?.needs ?? ""}
			>
				{needs}
			</span>
		) : null;
	}
	return (
		<Select value={value} onValueChange={onPick}>
			<SelectTrigger
				className="text-muted-foreground h-7 w-full min-w-0 border-none bg-transparent px-1 text-xs shadow-none"
				data-default-trigger={row.id}
				aria-label={t(row.title)}
				{...(hooks ? triggerHooks(row.id) : {})}
			>
				<SelectValue>
					{follow && value === APP ? (
						<span className="truncate">{follow}</span>
					) : (
						<Picked row={row} id={value} t={t} ru={ru} />
					)}
				</SelectValue>
			</SelectTrigger>
			<SelectContent
				data-default-options={row.id}
				{...(hooks ? listHooks(row.id) : {})}
			>
				{follow && (
					<SelectItem value={APP} className="text-xs">
						{follow}
					</SelectItem>
				)}
				<OptionItems row={row} options={mine} t={t} ru={ru} />
			</SelectContent>
		</Select>
	);
}

const optionName = (row: JobRow, id: string, ru: boolean): string => {
	const option = row.options.find((candidate) => candidate.id === id);
	return option ? (ru && option.titleRu ? option.titleRu : option.title) : "—";
};

export function DefaultsList({ scope }: { scope: "app" | "project" }) {
	const t = useT();
	const ru = useLang((s) => s.lang) === "ru";
	const state = useServices((s) => s.state);
	useEffect(() => {
		void useServices.getState().load();
	}, []);
	const fail = (e: unknown) => toast.error((e as Error).message);
	const toService = (
		row: JobRow,
		service: string,
		set: (id: string) => Promise<void>,
	) => {
		const start = startOfService(row, service, row.project ?? row.app);
		if (start) void set(start).catch(fail);
	};

	if (scope === "project") {
		if (!state) return <ServicesLoadState />;
		return (
			<div className="flex flex-col" data-project-defaults>
				{state.jobs.map((row) => {
					const services = isServiceJob(row.id);
					const appService = row.services.find((s) => s.id === row.service);
					const follow = services
						? t("As in Settings: {name}", {
								name: appService ? serviceName(appService, t, ru) : "—",
							})
						: t("As in Settings: {name}", {
								name: optionName(row, row.app, ru),
							});
					const service = row.projectService ?? row.service;
					return (
						<Section key={row.id} showTopBorder={false}>
							<div
								className="flex w-full min-w-0 flex-col items-stretch gap-1 px-3.5 py-2"
								data-default-row={row.id}
								data-default-scope="project"
							>
								<div className="flex items-center gap-3">
									<SectionTitle className="w-24 shrink-0">
										{t(row.title)}
									</SectionTitle>
									<div className="min-w-0 flex-1">
										{services ? (
											<ServicePick
												row={row}
												value={row.projectService ?? APP}
												follow={follow}
												t={t}
												ru={ru}
												onPick={(v) =>
													v === APP
														? void setProjectDefault(row.id, null).catch(fail)
														: toService(row, v, (id) =>
																setProjectDefault(row.id, id),
															)
												}
											/>
										) : (
											<ModelPick
												row={row}
												value={row.project ?? APP}
												follow={follow}
												hooks={false}
												t={t}
												ru={ru}
												onPick={(id) =>
													void setProjectDefault(
														row.id,
														id === APP ? null : id,
													).catch(fail)
												}
											/>
										)}
									</div>
								</div>
								{services && (
									<div className="flex min-w-0 flex-col pl-[6.75rem]">
										<ModelPick
											row={row}
											service={service}
											value={row.project ?? row.app}
											hooks={false}
											t={t}
											ru={ru}
											onPick={(id) =>
												void setProjectDefault(row.id, id).catch(fail)
											}
										/>
									</div>
								)}
							</div>
						</Section>
					);
				})}
			</div>
		);
	}

	return (
		<Group title="Defaults" id="defaults">
			{!state && <ServicesLoadState />}
			{state?.jobs.map((row) => (
				<div
					key={row.id}
					data-default-row={row.id}
					data-service-now={isServiceJob(row.id) ? row.service : undefined}
					{...rowHooks(row.id)}
				>
					<SettingRow label={row.title}>
						{isServiceJob(row.id) && (
							<ServicePick
								row={row}
								value={row.service}
								t={t}
								ru={ru}
								onPick={(v) =>
									toService(row, v, (id) => setAppDefault(row.id, id))
								}
							/>
						)}
						<ModelPick
							row={row}
							service={isServiceJob(row.id) ? row.service : undefined}
							value={row.app}
							t={t}
							ru={ru}
							onPick={(id) => void setAppDefault(row.id, id).catch(fail)}
						/>
					</SettingRow>
				</div>
			))}
			{state && (
				<div data-default-row="spend">
					<SettingRow label="Confirm spending above" help={SPEND_LIMIT_HELP}>
						<SpendLimitInput />
					</SettingRow>
					<SpendPermissions />
				</div>
			)}
		</Group>
	);
}
