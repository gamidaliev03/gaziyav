"use client";

import { Button } from "@/components/ui/button";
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
			<legend className="mb-1 text-xs font-medium">{t(spec.title)}</legend>
			{rows.map((row, index) => (
				<div className="grid gap-1.5 rounded-md border p-2" key={row.id} data-ws-row={index}>
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground text-[11px]">{t(spec.singular)} {spec.sequentialId ? String(index + 1).padStart(2, "0") : index + 1}</span>
						<Button type="button" variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => onChange(rows.filter(item => item.id !== row.id))} data-ws-row-remove>
							{t("Remove")}
						</Button>
					</div>
					<div className="grid min-w-0 grid-cols-2 gap-1.5">
						{spec.members.map(member => {
							const title = t(member.label);
							const slot = wsRowMedia(field, index, member.name);
							const value = String(row.values[member.name] ?? member.default ?? "");
							if (member.type === "image") return (
								<div key={member.name} className="col-span-2 min-w-0">
									<SourcePick field={slot} type="image" value={row.sources[member.name] ?? null} placeholder={title}
										onChange={source => change(row.id, item => ({ ...item, sources: { ...item.sources, [member.name]: source } }))} />
								</div>
							);
							const update = (next: string) => change(row.id, item => ({ ...item, values: { ...item.values, [member.name]: next } }));
							return (
								<label key={member.name} className={`grid min-w-0 gap-1 text-[11px]${member.type === "integer" ? "" : " col-span-2"}`}>
									<span className="text-muted-foreground">{title}</span>
									{member.options ? (
										<Choice field={slot} title={title} value={value} options={member.options.map(String)} label={t} onChange={update} />
									) : (
										<Input value={value} onChange={e => update(member.type === "number" ? e.target.value.replace(",", ".") : e.target.value)}
											inputMode={member.type === "text" ? undefined : "decimal"} maxLength={member.maxLength}
											className="h-8 min-w-0 text-xs" data-ws-row-input={member.name} />
									)}
								</label>
							);
						})}
					</div>
				</div>
			))}
			{rows.length < spec.max && (
				<Button type="button" variant="outline" size="sm" className="h-7 justify-self-start text-[11px]" data-ws-row-add
					onClick={() => onChange([...rows, { id: generateUUID(), values: {}, sources: {} }])}>
					{t(spec.add)}
				</Button>
			)}
		</fieldset>
	);
}
