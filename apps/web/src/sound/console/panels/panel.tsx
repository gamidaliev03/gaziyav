"use client";

// The ONE processor panel docked under the strips: the selected insert, its own panel (equalizer, dynamics) or the
// settings of any other processor built from the registry.
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { WsIconButton } from "@/components/ui/workspace-window";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MixInsert } from "@/timeline/types";
import { removeInsert, toggleBypass } from "../actions";
import { Key } from "../controls";
import { useInsertEditor } from "../hooks";
import { processorOf } from "../registry";
import { DynamicsPanel } from "./dynamics";
import { EqPanel } from "./eq";
import { ParamRow, ReductionMeter } from "./parts";

function GenericPanel({ stripId, insert }: { stripId: string; insert: MixInsert }) {
	const edit = useInsertEditor(stripId, insert);
	const def = processorOf(insert.type);
	return (
		<div className="flex h-full min-h-0 gap-2" data-console-generic-panel={insert.id}>
			<div className="min-w-0 flex-1 overflow-y-auto">
				<ParamRow specs={def?.params ?? []} edit={edit} insertId={insert.id} />
			</div>
			{def?.reduces && <ReductionMeter stripId={stripId} insertId={insert.id} className="h-full w-[160px] shrink-0" />}
		</div>
	);
}

export function ProcessorPanel({ stripId, stripName, insert, onClose }: { stripId: string; stripName: string; insert: MixInsert; onClose: () => void }) {
	const editor = useEditor();
	const t = useT();
	const def = processorOf(insert.type);
	const on = insert.on !== false;
	return (
		<div className="flex h-full min-h-0 flex-col" data-console-panel={insert.id} data-console-panel-strip={stripId}>
			<div className="flex h-10 shrink-0 items-center gap-2 pr-2 pl-3" data-console-panel-header="">
				<span className="min-w-0 truncate text-[12px] font-medium" data-ws-truncate="">
					{t(def?.name ?? insert.type)} <span className="text-muted-foreground font-normal">· {stripName}</span>
				</span>
				<span className="flex-1" />
				<Key on={!on} label={t("Bypass")} data-console-panel-bypass={insert.id} onClick={() => toggleBypass(editor, stripId, insert.id)}>
					{t("Bypass")}
				</Key>
				<Key
					on={false}
					label={t("Remove")}
					data-console-panel-remove={insert.id}
					onClick={() => {
						removeInsert(editor, stripId, insert.id);
						onClose();
					}}
				>
					{t("Remove")}
				</Key>
				<WsIconButton icon={Cancel01Icon} label={t("Close the panel")} onClick={onClose} data-console-panel-close="" />
			</div>
			<div className="min-h-0 flex-1 px-2 pb-2">
				{insert.type === "eq" ? (
					<EqPanel key={insert.id} stripId={stripId} insert={insert} />
				) : insert.type === "compressor" || insert.type === "gate" ? (
					<DynamicsPanel key={insert.id} stripId={stripId} insert={insert} />
				) : (
					<GenericPanel key={insert.id} stripId={stripId} insert={insert} />
				)}
			</div>
		</div>
	);
}
