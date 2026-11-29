"use client";

// A node's LUT: none, one of the looks, or an imported .cube (stored as the Color section stores it); its strength.
// The node samples it with tetrahedral interpolation (more exact than the Color section's look pass).
import { useRef } from "react";
import { toast } from "sonner";
import { materialGrid } from "@/components/editor/panels/assets/material-grid";
import { LookTile } from "@/effects/components/adjustment-view";
import { type ColorEdit, ColorSlider } from "@/effects/components/color-controls";
import { encodeCube, parseCube } from "@/effects/luts/cube";
import { LOOKS } from "@/effects/luts/looks";
import { t as tt, useT } from "@/i18n";
import type { ParamValues } from "@/params";

export function GradeLut({ params, edit }: { params: ParamValues; edit: ColorEdit }) {
	const t = useT();
	const file = useRef<HTMLInputElement>(null);
	const lut = typeof params.lut === "string" ? params.lut : "none";
	const onImport = async (picked: File) => {
		try {
			const cube = parseCube(await picked.text());
			edit.apply({ lut: "custom", lutData: encodeCube(cube), lutName: picked.name.replace(/\.cube$/i, ""), lutMix: 100 });
		} catch (error) {
			toast.error(tt("Couldn't import {file}: {reason}", { file: picked.name, reason: error instanceof Error ? error.message : tt("unknown format") }));
		}
	};
	return (
		<div className="flex min-h-0 flex-1 flex-col gap-2 p-2" data-grade-lut>
			<div className="flex items-center gap-2">
				<button type="button" data-grade-lut-import className="bg-foreground/[0.07] hover:bg-foreground/[0.1] h-6 rounded-full px-3 text-[11px] font-medium" onClick={() => file.current?.click()}>
					{t("Import .cube")}
				</button>
				<input
					ref={file}
					type="file"
					accept=".cube"
					className="hidden"
					onChange={(event) => {
						const picked = event.target.files?.[0];
						event.target.value = "";
						if (picked) void onImport(picked);
					}}
				/>
				<div className="min-w-0 flex-1">{lut !== "none" && <ColorSlider label={t("Intensity")} paramKey="lutMix" params={params} edit={edit} min={0} max={100} neutral={100} />}</div>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto pr-1">
				<div style={materialGrid()} data-material-grid>
					<LookTile id="none" name={t("None")} active={lut === "none"} onPick={() => edit.apply({ lut: "none" })} />
					{typeof params.lutData === "string" && params.lutData && (
						<LookTile id="custom" name={String(params.lutName || t("Imported"))} active={lut === "custom"} onPick={() => edit.apply({ lut: "custom" })} />
					)}
					{LOOKS.map((item) => (
						<LookTile key={item.id} id={item.id} name={item.name} active={lut === item.id} onPick={() => edit.apply({ lut: item.id })} />
					))}
				</div>
			</div>
		</div>
	);
}
