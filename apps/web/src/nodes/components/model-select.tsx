"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useChangePulse } from "@/generate/components/value-pulse";
import { cn } from "@/utils/ui";

export interface ModelOption {
	id: string;
	title: string;
	price?: string;
	maker?: string;
	provider?: string;
	note?: string;
}

interface NodeModelSelectProps {
	label: string;
	placeholder: string;
	models: ModelOption[];
	value?: string;
	unsupported?: string;
	onChange(id: string): void;
	voice?: boolean;
}

/** Human-readable provider badge for WaveSpeed / Modal backends (stays English as a brand name). */
export function providerBadge(api: string | undefined, fallback?: string): string | undefined {
	const raw = api ?? fallback;
	if (raw === "wavespeed") return "WaveSpeed";
	if (raw === "modal") return "Modal";
	return undefined;
}

function ProviderPill({ name }: { name: string }) {
	const isWaveSpeed = name === "WaveSpeed";
	return (
		<span
			className={cn(
				"inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-px text-[10px] leading-3.5 font-medium tracking-tight",
				isWaveSpeed
					? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive"
					: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]",
			)}
			data-node-model-provider={name}
			data-no-translate
		>
			<span className={cn("size-1.5 shrink-0 rounded-full", isWaveSpeed ? "bg-constructive" : "bg-[var(--gz-ai)]")} aria-hidden="true" />
			{name}
		</span>
	);
}

/** Model names may wrap in the menu. A closed control shows title + provider badge + price in a compact studio button. */
export function NodeModelSelect({ label, placeholder, models, value, unsupported, onChange, voice }: NodeModelSelectProps) {
	const selected = models.find((model) => model.id === value);
	const name = selected?.title ?? unsupported;
	const hasSubline = !!(selected?.provider || selected?.price);
	const title = [name, selected?.provider, selected?.price, selected?.note].filter(Boolean).join("\n");
	const pulse = useChangePulse(selected ? `${selected.id}|${selected.price ?? ""}` : "");
	return (
		<Select value={unsupported ?? value ?? ""} onValueChange={onChange}>
			<SelectTrigger
				className={cn(
					"nodrag nowheel border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--input))] hover:border-[var(--gz-ai-border)] hover:bg-accent/65 h-auto min-h-8.5 w-full min-w-0 rounded-lg border px-2.5 py-1.5 text-xs transition-colors [&>svg]:shrink-0",
					hasSubline && "min-h-11",
				)}
				data-node-model
				data-node-models={models.length}
				data-voice-model-trigger={voice ? "" : undefined}
				aria-label={[label, name, selected?.provider, selected?.price].filter(Boolean).join(", ")}
				title={title || undefined}
			>
				<SelectValue placeholder={placeholder}>
					{name && (
						<span key={pulse} className={cn("grid min-w-0 gap-1 text-left", pulse > 0 && "gz-value-pulse")}>
							<span className="text-foreground line-clamp-2 leading-4 font-medium whitespace-normal" data-node-model-name>
								{name}
							</span>
							{hasSubline && (
								<span className="flex min-w-0 flex-wrap items-center gap-1.5">
									{selected?.provider && <ProviderPill name={selected.provider} />}
									{selected?.price && (
										<span className="text-muted-foreground whitespace-normal text-[11px] leading-3.5 tabular-nums" data-node-model-price>
											{selected.price}
										</span>
									)}
								</span>
							)}
						</span>
					)}
				</SelectValue>
			</SelectTrigger>
			<SelectContent className="max-w-[min(26rem,var(--radix-select-content-available-width))]">
				{unsupported && (
					<SelectItem value={unsupported} disabled className="text-xs">
						{unsupported}
					</SelectItem>
				)}
				{models.map((model) => (
					<SelectItem
						key={model.id}
						value={model.id}
						textValue={model.title}
						aria-label={[model.title, model.provider, model.maker, model.price].filter(Boolean).join(", ")}
						className="text-xs"
						note={[model.provider, model.maker].filter(Boolean).join(" · ") || undefined}
						trailing={
							model.price && (
								<span className="text-muted-foreground max-w-40 text-right tabular-nums" data-node-model-option-price>
									{model.price}
								</span>
							)
						}
						data-node-model-row={model.id}
					>
						<span className="whitespace-normal [overflow-wrap:anywhere]">{model.title}</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
