"use client";

import { useState } from "react";
import { ColorPicker } from "@/components/ui/color-picker";
import { useT } from "@/i18n";
import type { ParamValue } from "@/params";
import type { TransitionNumberParam } from "../types";

export function TransitionColorField({
	param,
	value,
	onPreview,
	onCommit,
}: {
	param: TransitionNumberParam;
	value: ParamValue | undefined;
	onPreview?: (value: string) => void;
	onCommit: (value: string) => void;
}) {
	const t = useT();
	const label = t(param.label);
	const [draft, setDraft] = useState<string | undefined>();
	const stored = typeof value === "string" && /^#?(?:[\da-f]{6}|[\da-f]{8})$/i.test(value) ? value.replace(/^#/, "") : undefined;
	const fallback = param.default.map((channel) => Math.round(channel * 255).toString(16).padStart(2, "0")).join("");
	const rgbOnly = param.size === 3;
	const preview = (next: string) => {
		const color = rgbOnly ? next.slice(0, 6) : next;
		setDraft(color);
		onPreview?.(color);
	};
	const commit = (next: string) => {
		onCommit(rgbOnly ? next.slice(0, 6) : next);
		setDraft(undefined);
	};
	return (
		<div className="flex flex-wrap items-center justify-between gap-2" data-transition-color={param.key}>
			<span className="text-muted-foreground min-w-0 truncate text-[11px]" title={label}>{label}</span>
			<ColorPicker value={draft ?? stored ?? fallback} allowAlpha={!rgbOnly} ariaLabel={label} onChange={preview} onChangeEnd={commit} />
		</div>
	);
}
