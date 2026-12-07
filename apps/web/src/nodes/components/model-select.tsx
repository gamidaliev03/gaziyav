"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/utils/ui";

interface ModelOption {
	id: string;
	title: string;
	price?: string;
	maker?: string;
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

/** Model names may wrap in the menu. A closed control keeps the whole price on its own line. */
export function NodeModelSelect({ label, placeholder, models, value, unsupported, onChange, voice }: NodeModelSelectProps) {
	const selected = models.find((model) => model.id === value);
	const name = selected?.title ?? unsupported;
	const title = [name, selected?.price, selected?.note].filter(Boolean).join("\n");
	return (
		<Select value={unsupported ?? value ?? ""} onValueChange={onChange}>
			<SelectTrigger
				className={cn(
					"nodrag nowheel h-auto min-h-8 w-full min-w-0 py-1.5 text-xs [&>svg]:shrink-0",
					selected?.price && "min-h-10",
				)}
				data-node-model
				data-node-models={models.length}
				data-voice-model-trigger={voice ? "" : undefined}
				aria-label={[label, name, selected?.price].filter(Boolean).join(", ")}
				title={title || undefined}
			>
				<SelectValue placeholder={placeholder}>
					{name && (
						<span className="grid min-w-0 text-left">
							<span className="truncate leading-4" data-node-model-name>{name}</span>
							{selected?.price && <span className="text-muted-foreground whitespace-normal text-[11px] leading-4 tabular-nums" data-node-model-price>{selected.price}</span>}
						</span>
					)}
				</SelectValue>
			</SelectTrigger>
			<SelectContent className="max-w-[min(26rem,var(--radix-select-content-available-width))]">
				{unsupported && <SelectItem value={unsupported} disabled className="text-xs">{unsupported}</SelectItem>}
				{models.map((model) => (
					<SelectItem
						key={model.id}
						value={model.id}
						textValue={model.title}
						aria-label={[model.title, model.maker, model.price].filter(Boolean).join(", ")}
						className="text-xs"
						note={model.maker}
						trailing={model.price && <span className="text-muted-foreground max-w-40 text-right tabular-nums" data-node-model-option-price>{model.price}</span>}
						data-node-model-row={model.id}
					>
						<span className="whitespace-normal [overflow-wrap:anywhere]">{model.title}</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
