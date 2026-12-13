"use client";

import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n";
import { generateUUID } from "@/utils/id";
import { type WsRowSpec, wsRowMedia } from "@/wavespeed/structured-fields";
import { Choice, type Source, SourcePick } from "./source-pick";

export interface WsRowDraft {
	id: string;
	values: Record<string, string | number>;
	sources: Record<string, Source | null>;
}

export function SchemaRows({ field, spec, rows, onChange }: {
	field: string;
	spec: WsRowSpec;
	rows: WsRowDraft[];
	onChange: (rows: WsRowDraft[]) => void;
}) {
	const t = useT();
	const change = (id: string, update: (row: WsRowDraft) => WsRowDraft) => {
		onChange(rows.map(row => row.id === id ? update(row) : row));
	};
	return (
		<fieldset className="grid min-w-0 gap-2" data-ws-rows={field} data-ws-field={field}>
			<legend className="text-muted-foreground mb-1 text-[11px] font-semibold tracking-wider uppercase">{t(spec.title)}</legend>
			{rows.map((row, index) => (
				<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/65 grid min-w-0 gap-2 rounded-xl border p-2.5 shadow-2xs" key={row.id} data-ws-row={index}>
					<div className="border-[var(--gz-divider,var(--border))] flex min-w-0 items-center justify-between gap-2 border-b pb-1.5">
						<div className="flex min-w-0 items-center gap-1.5">
							<span className="inline-flex shrink-0 items-center rounded-md border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--gz-ai)] tabular-nums">
								#{String(index + 1).padStart(2, "0")}
							</span>
							<span className="text-foreground/90 truncate text-xs font-medium">
								{t(spec.singular)} {spec.sequentialId ? String(index + 1).padStart(2, "0") : index + 1}
							</span>
						</div>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive h-6 gap-1 rounded-md px-1.5 text-[11px]"
							onClick={() => onChange(rows.filter(item => item.id !== row.id))}
							data-ws-row-remove
						>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3 shrink-0" />
							<span>{t("Remove")}</span>
						</Button>
					</div>
					<div className="grid min-w-0 grid-cols-2 gap-2">
						{spec.members.map(member => {
							const title = t(member.label);
							const slot = wsRowMedia(field, index, member.name);
							const value = String(row.values[member.name] ?? member.default ?? "");
							if (member.type === "image") return (
								<div key={member.name} className="col-span-2 min-w-0">
									<SourcePick
										variant="compact"
										field={slot}
										type="image"
										value={row.sources[member.name] ?? null}
										optional={!member.required}
										placeholder={title}
										onChange={source => change(row.id, item => ({ ...item, sources: { ...item.sources, [member.name]: source } }))}
									/>
								</div>
							);
							const update = (next: string) => change(row.id, item => ({ ...item, values: { ...item.values, [member.name]: next } }));
							return (
								<label key={member.name} className={`grid min-w-0 gap-1 text-[11px]${member.type === "integer" || member.type === "number" ? "" : " col-span-2"}`}>
									<span className="text-muted-foreground font-medium">{title}</span>
									{member.options ? (
										<Choice field={slot} title={title} value={value} options={member.options.map(String)} label={t} onChange={update} />
									) : (
										<Input value={value} onChange={e => update(member.type === "number" ? e.target.value.replace(",", ".") : e.target.value)}
											inputMode={member.type === "text" ? undefined : "decimal"} maxLength={member.maxLength}
											className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--background))] h-8 min-w-0 rounded-lg text-xs" data-ws-row-input={member.name} />
									)}
								</label>
							);
						})}
					</div>
				</div>
			))}
			{rows.length < spec.max && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="border-[var(--gz-input-border,var(--border))] bg-card/60 hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)]/50 h-8 gap-1.5 justify-self-start rounded-lg border-dashed px-2.5 text-xs font-medium"
					data-ws-row-add
					onClick={() => onChange([...rows, { id: generateUUID(), values: {}, sources: {} }])}
				>
					<HugeiconsIcon icon={Add01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
					<span>{t(spec.add)}</span>
				</Button>
			)}
		</fieldset>
	);
}
