"use client";

// The strips of the Mixer window: a track's, a bus's and the master's, on one layout so their faders line up.
// Top to bottom: name · inserts · sends · output · balance and Trim · M S · fader with its meter · the value.
import { WsHint } from "@/components/ui/workspace-window";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { commitMaster, toggleSolo } from "../actions";
import { MASTER_DB_MAX, type MasterMix, masterOf } from "../master";
import { FADER_MAX_DB, faderDb, faderPosition, formatDb, formatPan } from "../mixer/fader-law";
import { type Strip, readStrip, shiftVolumes, stripsOf } from "../mixer/levels";
import { Fader, FaderScale } from "../mixer/mixer";
import { currentTarget } from "../target-pref";
import { ceilingFor, formatTarget } from "../targets";
import { commitOut, commitSend, commitStripGain, commitStripPan, removeBus, renameBus, resetStrip, toggleBusMute } from "./actions";
import { Key, Knob } from "./controls";
import { InsertSlots } from "./inserts";
import { MASTER_STRIP, type MixBus, SEND_DB_MIN, type TrackMix, isDefaultBus, masterInsertsOf } from "./model";

/** A strip's width: room for three 24 px keys 8 px apart (M, S, ↺) and two 26 px knobs. */
export const STRIP_W = 96;
const PAN = { toPosition: (v: number) => (v + 100) / 200, fromPosition: (p: number) => Math.round(p * 200 - 100) };
const TRIM_MIN = -30;
const TRIM_MAX = 20;
const TRIM = { toPosition: (v: number) => (v - TRIM_MIN) / (TRIM_MAX - TRIM_MIN), fromPosition: (p: number) => Math.round((TRIM_MIN + p * (TRIM_MAX - TRIM_MIN)) * 10) / 10 };
const SEND = { toPosition: (v: number) => faderPosition(v), fromPosition: (p: number) => Math.round(faderDb(p) * 10) / 10 };

type RegisterMeter = (stripId: string, canvas: HTMLCanvasElement | null) => void;

/** The colour mark of a strip: the timeline's track kinds, in the theme's own colours. */
const KIND_COLOR: Record<string, string> = { main: "var(--primary)", video: "var(--chart-1)", audio: "var(--chart-2)", bus: "var(--chart-4)", master: "var(--foreground)" };

function StripName({ name, kind, quiet, onClick, onRename }: { name: string; kind: string; quiet?: boolean; onClick?: (event: React.MouseEvent) => void; onRename?: (name: string) => void }) {
	const [editing, setEditing] = useState(false);
	return (
		<div className="flex h-[27px] w-full shrink-0 flex-col">
			<div className="h-[3px] w-full rounded-full" style={{ background: KIND_COLOR[kind] ?? KIND_COLOR.audio }} />
			{editing && onRename ? (
				<input
					autoFocus
					defaultValue={name}
					className="bg-accent h-6 w-full rounded-sm px-0.5 text-center text-[11px] outline-hidden"
					onBlur={(event) => {
						setEditing(false);
						onRename(event.target.value);
					}}
					onKeyDown={(event) => {
						event.stopPropagation();
						if (event.key === "Enter") (event.target as HTMLInputElement).blur();
						if (event.key === "Escape") setEditing(false);
					}}
				/>
			) : (
				<button
					type="button"
					data-console-name=""
					title={name}
					onClick={onClick}
					onDoubleClick={() => onRename && setEditing(true)}
					className={cn("hover:text-foreground h-6 w-full cursor-pointer truncate text-center text-[11px] leading-6 font-medium", quiet ? "text-muted-foreground" : "text-foreground/90")}
				>
					{name}
				</button>
			)}
		</div>
	);
}

/** The fader, its marks and its meter, and the value under them. */
function FaderBlock({ stripId, value, max = FADER_MAX_DB, label, quiet, registerMeter, onLive, onCommit, onCancel }: { stripId: string; value: number; max?: number; label: string; quiet?: boolean; registerMeter: RegisterMeter; onLive: (db: number) => void; onCommit: (db: number) => void; onCancel: () => void }) {
	const last = useRef<number | null>(null);
	const meterRef = useCallback((node: HTMLCanvasElement | null) => registerMeter(stripId, node), [registerMeter, stripId]);
	return (
		<>
				<div className="flex min-h-[60px] w-full flex-1 items-stretch justify-center gap-[3px] [&_[role=slider]]:w-6">
				<FaderScale />
				<Fader
					dataId={stripId}
					label={label}
					value={Math.min(max, value)}
					max={max}
					onStart={() => {
						last.current = null;
					}}
					onChange={(db) => {
						last.current = db;
						onLive(db);
					}}
					onCommit={() => {
						const db = last.current;
						last.current = null;
						if (db === null) onCancel();
						else onCommit(db);
					}}
					onCancel={() => {
						last.current = null;
						onCancel();
					}}
				/>
				<canvas ref={meterRef} aria-hidden data-console-meter={stripId} className="my-[6px] w-[9px]" />
			</div>
			<span data-console-value={stripId} className={cn("h-[16px] shrink-0 text-[10px] leading-[16px] tabular-nums", quiet ? "text-muted-foreground" : "text-foreground/90")}>
				{formatDb(value)}
			</span>
		</>
	);
}

function Shell({ id, kind, children, className }: { id: string; kind: "track" | "bus" | "master"; children: React.ReactNode; className?: string }) {
	return (
		<div data-console-strip={id} data-console-kind={kind} className={cn("@container/strip flex h-full shrink-0 flex-col items-center gap-1.5 border-r px-1 pt-1 pb-1", className)} style={{ width: STRIP_W }}>
			{children}
		</div>
	);
}

/** Sends and output of a track; the same height on the other strips. */
const SENDS_H = 92;

function Sends({ trackId, mix, buses }: { trackId: string; mix: TrackMix; buses: readonly MixBus[] }) {
	const editor = useEditor();
	const t = useT();
	const aux = buses.filter((bus) => bus.kind !== "group").slice(0, 2);
	const groups = buses.filter((bus) => bus.kind === "group");
	const out = mix.out ? buses.find((bus) => bus.id === mix.out) : undefined;
	return (
		<div className="flex w-full shrink-0 flex-col items-center gap-1" style={{ height: SENDS_H }} data-console-sends={trackId}>
			<div className="flex w-full justify-around">
				{aux.map((bus) => {
					const send = mix.sends?.find((s) => s.bus === bus.id);
					const db = send?.db ?? SEND_DB_MIN;
					return (
						<div key={bus.id} className="flex flex-col items-center">
							<Knob
								size={26}
								value={db}
								{...SEND}
								resetTo={SEND_DB_MIN}
								step={0.5}
								min={SEND_DB_MIN}
								max={12}
								label={t("Send to {bus}", { bus: t(bus.name) })}
								formatValue={(v) => v <= SEND_DB_MIN ? (bus.kind === "reverb" ? "Rev" : "Delay") : formatDb(v)}
								dataId={`send-${trackId}-${bus.id}`}
								onLive={(v) => editor.audio.previewSend(trackId, bus.id, v)}
								onCommit={(v) => {
									commitSend(editor, trackId, bus.id, v <= SEND_DB_MIN ? null : { db: v });
									editor.audio.previewSend(trackId, bus.id, null);
								}}
								onCancel={() => editor.audio.previewSend(trackId, bus.id, null)}
							/>
							{send && (
								<button
									type="button"
									data-console-send-pre={`${trackId}-${bus.id}`}
									aria-pressed={!!send.pre}
									title={send.pre ? t("Pre") : t("Post")}
									onClick={() => commitSend(editor, trackId, bus.id, { pre: !send.pre })}
									className={cn("hover:bg-accent h-6 cursor-pointer rounded-[5px] px-1 text-[10px] leading-6", send.pre ? "text-primary" : "text-muted-foreground")}
								>
									{send.pre ? t("pre") : t("post")}
								</button>
							)}
						</div>
					);
				})}
			</div>
			<DropdownMenu>
				<WsHint label={t("Output")}>
				<DropdownMenuTrigger asChild>
					<button type="button" data-console-out={trackId} className="bg-foreground/[0.06] hover:bg-foreground/[0.12] mt-auto h-6 w-full shrink-0 cursor-pointer truncate rounded-[5px] text-[10px] leading-6">
						{out ? t(out.name) : t("Master")}
					</button>
				</DropdownMenuTrigger>
				</WsHint>
				<DropdownMenuContent className="min-w-28 text-xs">
					<DropdownMenuItem data-console-out-to={MASTER_STRIP} onSelect={() => commitOut(editor, trackId, undefined)}>
						{t("Master")}
					</DropdownMenuItem>
					{groups.map((bus) => (
						<DropdownMenuItem key={bus.id} data-console-out-to={bus.id} onSelect={() => commitOut(editor, trackId, bus.id)}>
							{t(bus.name)}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}

export const TrackStrip = memo(function TrackStrip({ strip, mix, buses, silenced, registerMeter }: { strip: Strip; mix: TrackMix; buses: readonly MixBus[]; silenced: boolean; registerMeter: RegisterMeter }) {
	const editor = useEditor();
	const t = useT();
	const name = strip.name ?? (strip.kind === "main" ? t("Main") : `${t(strip.kind === "video" ? "Video" : "Audio")}${strip.number ? ` ${strip.number}` : ""}`);
	const quiet = strip.muted || silenced;
	const gainDb = mix.gainDb ?? 0;
	const pan = mix.pan ?? 0;
	const [trimLive, setTrimLive] = useState<number | null>(null);
	const trimDrag = useRef<{ startDb: number; clips: Strip["clips"] } | null>(null);
	// the clip under the playhead, as one number: the strip renders again only when it changes
	const readDb = useEditor((e) => {
		const r = readStrip(strip, e.playback.getCurrentTime());
		return r ? Math.round(r.volumeDb * 10) / 10 : null;
	}, ["playback", "timeline", "scenes"]);
	const trimDb = trimLive ?? readDb ?? 0;

	const trimBegin = () => {
		const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
		const stored = tracks ? stripsOf(tracks, editor.media.getAssets()).find((s) => s.trackId === strip.trackId) : null;
		const now = stored ? readStrip(stored, editor.playback.getCurrentTime()) : null;
		if (!stored || !now) return null;
		trimDrag.current = { startDb: now.volumeDb, clips: stored.clips };
		return trimDrag.current;
	};
	const trimPreview = (db: number) => {
		const d = trimDrag.current ?? trimBegin();
		if (!d) return;
		setTrimLive(db);
		editor.timeline.previewElements({ updates: shiftVolumes(d.clips, db - d.startDb).map((patch) => ({ trackId: strip.trackId, elementId: patch.elementId, updates: patch.updates })) });
	};

	return (
		<Shell id={strip.trackId} kind="track">
			<StripName
				name={name}
				kind={strip.kind}
				quiet={quiet}
				onClick={(event) => {
					const own = strip.clips.map((clip) => ({ trackId: strip.trackId, elementId: clip.id }));
					const current = event.metaKey || event.shiftKey ? editor.selection.getSelectedElements() : [];
					const seen = new Set(current.map((ref) => ref.elementId));
					editor.selection.setSelectedElements({ elements: [...current, ...own.filter((ref) => !seen.has(ref.elementId))] });
				}}
			/>
			<InsertSlots stripId={strip.trackId} inserts={mix.inserts ?? []} slots={4} />
			<Sends trackId={strip.trackId} mix={mix} buses={buses} />
			<div className="flex w-full shrink-0 justify-around">
				<Knob
					size={26}
					value={pan}
					{...PAN}
					bipolar
					resetTo={0}
					step={1}
					min={-100}
					max={100}
					label={`${t("Balance")}: ${name}`}
					formatValue={formatPan}
					dataId={`pan-${strip.trackId}`}
					onLive={(v) => editor.audio.previewStrip(strip.trackId, { gainDb, pan: v })}
					onCommit={(v) => {
						commitStripPan(editor, strip.trackId, v);
						editor.audio.previewStrip(strip.trackId, null);
					}}
					onCancel={() => editor.audio.previewStrip(strip.trackId, null)}
				/>
				<Knob
					size={26}
					value={trimDb}
					{...TRIM}
					bipolar
					resetTo={0}
					step={0.1}
					min={TRIM_MIN}
					max={TRIM_MAX}
					label={`${t("Trim: the level of every clip on the track")}`}
					formatValue={formatDb}
					disabled={readDb === null}
					dataId={`trim-${strip.trackId}`}
					onLive={trimPreview}
					onCommit={(v) => {
						if (!trimDrag.current) trimPreview(v);
						trimDrag.current = null;
						setTrimLive(null);
						editor.timeline.commitPreview();
					}}
					onCancel={() => {
						trimDrag.current = null;
						setTrimLive(null);
						editor.timeline.discardPreview();
					}}
				/>
			</div>
			<div className="flex h-6 shrink-0 items-center gap-2">
				<Key on={strip.muted} tone="mute" label={`${t("Mute")}: ${name}`} data-console-mute={strip.trackId} onClick={() => editor.timeline.toggleTrackMute({ trackId: strip.trackId })}>
					M
				</Key>
				<Key on={strip.solo} tone="solo" label={`${t("Solo")}: ${name}`} data-console-solo={strip.trackId} onClick={(event) => toggleSolo(editor, strip.trackId, event.altKey)}>
					S
				</Key>
				<Key on={false} label={t("Reset strip")} data-console-reset={strip.trackId} onClick={() => resetStrip(editor, strip.trackId)} className="px-0.5 text-[9px] font-normal">
					↺
				</Key>
			</div>
			<FaderBlock
				stripId={strip.trackId}
				value={gainDb}
				label={`${t("Fader")}: ${name}`}
				quiet={quiet}
				registerMeter={registerMeter}
				onLive={(db) => editor.audio.previewStrip(strip.trackId, { gainDb: db, pan })}
				onCommit={(db) => {
					commitStripGain(editor, strip.trackId, db);
					editor.audio.previewStrip(strip.trackId, null);
				}}
				onCancel={() => editor.audio.previewStrip(strip.trackId, null)}
			/>
		</Shell>
	);
});

export const BusStrip = memo(function BusStrip({ bus, registerMeter }: { bus: MixBus; registerMeter: RegisterMeter }) {
	const editor = useEditor();
	const t = useT();
	const pan = bus.pan ?? 0;
	const own = !isDefaultBus(bus.id);
	return (
		<Shell id={bus.id} kind="bus" className="bg-foreground/[0.025]">
			<StripName name={t(bus.name)} kind="bus" quiet={bus.muted} onRename={(name) => renameBus(editor, bus.id, name)} />
			<InsertSlots stripId={bus.id} inserts={bus.inserts} slots={4} />
			<div className="text-muted-foreground flex w-full shrink-0 items-end justify-center text-[9px]" style={{ height: SENDS_H }}>
				{t("Master")}
			</div>
			<div className="flex w-full shrink-0 justify-around">
				<Knob
					size={26}
					value={pan}
					{...PAN}
					bipolar
					resetTo={0}
					step={1}
					min={-100}
					max={100}
					label={`${t("Balance")}: ${t(bus.name)}`}
					formatValue={formatPan}
					dataId={`pan-${bus.id}`}
					onLive={(v) => editor.audio.previewStrip(bus.id, { gainDb: bus.gainDb, pan: v })}
					onCommit={(v) => {
						commitStripPan(editor, bus.id, v);
						editor.audio.previewStrip(bus.id, null);
					}}
					onCancel={() => editor.audio.previewStrip(bus.id, null)}
				/>
			</div>
			<div className="flex h-6 shrink-0 items-center gap-2">
				<Key on={!!bus.muted} tone="mute" label={`${t("Mute")}: ${t(bus.name)}`} data-console-mute={bus.id} onClick={() => toggleBusMute(editor, bus.id)}>
					M
				</Key>
				{own && (
					<Key on={false} label={t("Remove")} data-console-remove-bus={bus.id} onClick={() => removeBus(editor, bus.id)} className="px-0 font-normal">
						<HugeiconsIcon icon={Cancel01Icon} className="size-4" />
					</Key>
				)}
			</div>
			<FaderBlock
				stripId={bus.id}
				value={bus.gainDb}
				label={`${t("Fader")}: ${t(bus.name)}`}
				quiet={bus.muted}
				registerMeter={registerMeter}
				onLive={(db) => editor.audio.previewStrip(bus.id, { gainDb: db, pan })}
				onCommit={(db) => {
					commitStripGain(editor, bus.id, db);
					editor.audio.previewStrip(bus.id, null);
				}}
				onCancel={() => editor.audio.previewStrip(bus.id, null)}
			/>
		</Shell>
	);
});

/** The master's strip: its inserts, the limiter (always last) with its reduction, its fader and meter. */
export function MasterStrip({ registerMeter }: { registerMeter: RegisterMeter }) {
	const editor = useEditor();
	const t = useT();
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["timeline", "scenes"]);
	const master: MasterMix = masterOf(tracks);
	const inserts = masterInsertsOf(tracks);
	const limiterOn = master.ceilingDb !== undefined;
	const reduction = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		if (!limiterOn) return;
		let shown = "";
		let held = 0;
		let until = 0;
		const timer = setInterval(() => {
			const now = performance.now();
			const db = editor.playback.getIsPlaying() ? editor.audio.takeLimiterReduction() : 0;
			if (db < held || now > until) {
				held = db;
				until = now + 1200;
			}
			const text = held < -0.05 ? formatDb(held) : "";
			if (text !== shown && reduction.current) {
				shown = text;
				reduction.current.textContent = text;
			}
		}, 150);
		return () => clearInterval(timer);
	}, [editor, limiterOn]);

	return (
		<Shell id={MASTER_STRIP} kind="master" className="border-r-0">
			<StripName name={t("Master")} kind="master" />
			<InsertSlots stripId={MASTER_STRIP} inserts={inserts} slots={4} />
			<div className="flex w-full shrink-0 flex-col items-center justify-end gap-1" style={{ height: SENDS_H }}>
				<WsHint label={t("Gain reduction")}>
					<span ref={reduction} data-console-limiter-gr="" className="text-caution h-[12px] text-[9px] tabular-nums" />
				</WsHint>
				<Key
					on={limiterOn}
					label={limiterOn ? t("Limiter on: peaks held at {tp} dBTP, in the player and in the export", { tp: formatTarget(master.ceilingDb ?? -1) }) : t("Limiter: hold the peaks at {tp} dBTP", { tp: formatTarget(ceilingFor(currentTarget())) })}
					data-console-limiter=""
					className="w-full text-[9px] tracking-wide"
					onClick={() => commitMaster(editor, limiterOn ? { ...master, ceilingDb: undefined } : { ...master, ceilingDb: ceilingFor(currentTarget()) })}
				>
					LIM {limiterOn ? formatTarget(master.ceilingDb ?? -1) : ""}
				</Key>
			</div>
			<div className="h-[38px] shrink-0" />
			<div className="h-6 shrink-0" />
			<FaderBlock
				stripId={MASTER_STRIP}
				value={master.gainDb}
				max={Math.min(FADER_MAX_DB, MASTER_DB_MAX)}
				label={t("Master volume")}
				registerMeter={registerMeter}
				onLive={(db) => editor.audio.previewMaster(db)}
				onCommit={(db) => {
					commitStripGain(editor, MASTER_STRIP, db);
					editor.audio.previewMaster(null);
				}}
				onCancel={() => editor.audio.previewMaster(null)}
			/>
		</Shell>
	);
}

