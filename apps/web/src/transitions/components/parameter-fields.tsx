"use client";

import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import type { ParamValues } from "@/params";
import type { TransitionDefinition } from "../types";
import { TransitionColorField } from "./color-field";

interface TransitionParameterFieldsProps {
	definition: TransitionDefinition;
	values: ParamValues;
	onPreview: (key: string, value: number | boolean | string) => void;
	onCommit: () => void;
}

export function TransitionParameterFields({ definition, values, onPreview, onCommit }: TransitionParameterFieldsProps) {
	return definition.numberParams?.map((param) => {
		if (param.type === "color") {
			return (
				<TransitionColorField
					key={param.key}
					param={param}
					value={values[param.key]}
					onPreview={(color) => onPreview(param.key, color)}
					onCommit={onCommit}
				/>
			);
		}
		const rows =
			param.type === "vec2"
				? [
						{ key: `${param.key}X`, label: `${param.label} X`, index: 0 },
						{ key: `${param.key}Y`, label: `${param.label} Y`, index: 1 },
					]
				: [{ key: param.key, label: param.label, index: 0 }];
		return rows.map((row) => {
			const raw = values[row.key];
			if (param.type === "bool") {
				const on = typeof raw === "boolean" ? raw : (param.default[0] ?? 0) > 0.5;
				return (
					<div key={row.key} className="flex items-center gap-2">
						<span className="text-muted-foreground w-16 truncate text-[11px]" title={row.label}>{row.label}</span>
						<Button
							size="sm"
							variant={on ? "default" : "outline"}
							className="h-6 px-2 text-[11px]"
							aria-label={row.label}
							aria-pressed={on}
							onClick={() => {
								onPreview(row.key, !on);
								onCommit();
							}}
						>
							{on ? "On" : "Off"}
						</Button>
					</div>
				);
			}
			const value = typeof raw === "number" ? raw : (param.default[row.index] ?? 0);
			const lo = param.type === "vec2" ? Math.min(-1, param.min) : param.min;
			const hi = param.type === "vec2" ? Math.max(1, param.max) : param.max;
			return (
				<div key={row.key} className="flex items-center gap-2">
					<span className="text-muted-foreground w-16 truncate text-[11px]" title={row.label}>{row.label}</span>
					<Slider
						aria-label={row.label}
						className="flex-1"
						min={lo}
						max={hi}
						step={param.type === "int" ? 1 : (hi - lo) / 100}
						resetValue={param.default[row.index] ?? 0}
						value={[value]}
						onPointerUp={onCommit}
						onValueChange={([next]) => onPreview(row.key, next)}
						onValueCommit={onCommit}
					/>
					<span className="w-10 text-right text-[11px] tabular-nums">
						{param.type === "int" ? Math.round(value) : value.toFixed(2)}
					</span>
				</div>
			);
		});
	});
}
