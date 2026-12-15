"use client";
import { useEffect, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import type { WsField, WsValues } from "@/wavespeed/schema";
import { captureTimelineFrame, frameFile } from "@/cloud/components/source-pick";
import { Mark } from "./icon";
import { useObjectUrl } from "./launch";
import { accepts, label, maxFiles, type Model, type Reference } from "./models";

export function ModelPicker({ models, current, change }: { models:Model[]; current: Model; change:(m: Model) => void }) {
	const t = useT();
	const [open, show] = useState(false);
	const [query, set] = useState("");
	const button = useRef<HTMLButtonElement>(null);
	const search = useRef<HTMLInputElement>(null);
	const container = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		search.current?.focus({preventScroll:true});
		const outside = (e:Event) => { if (!container.current?.contains(e.target as Node)) show(false); };
		document.addEventListener("pointerdown",outside,true);
		return () => document.removeEventListener("pointerdown",outside,true);
	},[open]);
	const close = () => { show(false); button.current?.focus({preventScroll:true}); };
	const found = models.filter(m => (m.maker + " " + m.title + " " + m.id).toLowerCase().includes(query.trim().toLowerCase()));
	return <div className="cs-model" ref={container} onKeyDown={e => {
		if (open && e.key === "Escape") { e.preventDefault(); close(); }
	}} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) show(false); }}>
		<button ref={button} type="button" data-model-picker="" disabled={models.length < 2}
			aria-expanded={open} onClick={() => { show(!open); set(""); }}>
			<span>{t("Model")}</span><strong translate="no">{current.title}</strong>
			{models.length > 1 && <Mark name="down" size={16}/>}
		</button>
		{open && <div className="cs-model-list">
			<input type="search" placeholder={t("Find a model")} aria-label={t("Find a model")} ref={search} value={query} onChange={e => set(e.target.value)}
				onKeyDown={e => {
					if (!e.nativeEvent.isComposing && e.key === "Enter" && found[0]) {
						e.preventDefault(); close(); change(found[0]);
					}
				}}/>
			<div>{!found.length && <p>{t("No matching models in this mode.")}</p>}
				{found.map(m => <button key={m.id} type="button" data-model={m.id} aria-pressed={current.id === m.id}
					onClick={() => { close(); change(m); }}>
					<span translate="no">{m.title}<small>{m.id}</small></span>
					{current.id === m.id && <Mark name="checked" size={16}/>}
				</button>)}
			</div>
		</div>}
	</div>;
}

const optionLabels: Record<string,string> = {
	female:"Female voice", male:"Male voice", chalk:"Chalk", carbon:"Graphite", clay:"Terracotta", sage:"Sage",
	cut_off:"Trim to shorter", loop:"Loop", bounce:"Ping-pong", silence:"Pad with silence", remap:"Retime",
	auto:"Auto", image:"Image", video:"Video",
};
export function Setting({ field:f, model, values, change }: {
	field:WsField; model:Model; values:WsValues; change:(value:unknown) => void;
}) {
	const t = useT();
	const name = t(label(f,model));
	const v = values[f.name];
	if (f.type === "boolean") return <label className="cs-check">
		<input type="checkbox" data-field={f.name} checked={v === true} onChange={e => change(e.target.checked)} />
		<span>{name}</span>
	</label>;
	const number = f.type === "number" || f.type === "integer";
	return <label className="cs-setting">
		<span title={name}>{name}</span>
		{f.options?.length ? <select data-field={f.name} value={String(v ?? "")} onChange={e => change(f.options?.find(o => String(o) === e.target.value) ?? "")}>
			{(v == null || (f.default == null && !f.required)) && <option value="">{t("Auto")}</option>}
			{f.options.map(o => <option key={String(o)} value={o}>
				{f.role === "duration" && Number(o) > 0 ? t("{n} s",{n:o}) : optionLabels[o] ? t(optionLabels[o]) : String(o).replace("*"," × ")}
			</option>)}
		</select> : <input type={number ? "number" : "text"} data-field={f.name} value={String(v ?? "")}
			min={number ? f.min : undefined} max={number ? f.max : undefined} step={number ? f.type === "integer" ? 1 : "any" : undefined}
			placeholder={f.role === "duration" && f.min && f.max ? f.min + "–" + f.max : f.role === "seed" ? t("Random") : ""}
			onChange={e => change(e.target.value === "" ? "" : number ? e.target.valueAsNumber : e.target.value)}/>}
	</label>;
}

function Thumbnail({ source }: {source:Reference}) {
	const url = useObjectUrl(source.file);
	if (!url) return null;
	if (source.file.type.startsWith("video/")) return <video src={url + "#t=0.04"} playsInline muted preload="metadata"/>;
	if (source.file.type.startsWith("image/")) return <img src={url} alt=""/>;
	return <Mark name="audio"/>;
}

export function Files({ model,field,items,change,pool }: {
	model:Model; field:WsField; items:Reference[]; change:(refs:Reference[]) => void; pool:MediaAsset[];
}) {
	const editor = useEditor();
	const t = useT();
	const input = useRef<HTMLInputElement>(null);
	const [error,warn] = useState("");
	const [reading,read] = useState(false);
	const max = maxFiles(field);
	const title = t(label(field,model));
	const eligible = pool.filter(a => accepts(field,a.file) && !a.ephemeral && !items.some(s => s.assetId === a.id));
	const time = editor.playback.getCurrentTime();
	const element = editor.scenes.getActiveSceneOrNull()?.tracks.main.elements.find(e =>
		e.type === "video" && e.startTime <= time && time < e.startTime + e.duration);
	const clip = element?.type === "video" && field.media === "image" ? pool.find(a => a.id === element.mediaId && a.type === "video") : undefined;
	function add(refs:Reference[]) {
		if (!refs.length) return;
		if (refs.some(r => !accepts(field,r.file) || !r.file.size || r.file.size > 50e6)) {
			warn(t("Check file types and sizes. Each file must be under 50 MB.")); return;
		}
		const total = max === 1 ? refs : [...items,...refs];
		if (total.length > max) { warn(t("Choose up to {n} files.",{n:max})); return; }
		warn(""); change(total);
	}
	return <div className="cs-files" data-input-slot={field.name} onDragOver={e => e.preventDefault()}
		onDrop={e => {
			e.stopPropagation(); e.preventDefault();
			if (!input.current?.matches(":disabled")) add(Array.from(e.dataTransfer.files, file => ({file})));
		}}>
		<div className="cs-files-title"><span>{title}{!field.required && <small> · {t("Optional")}</small>}</span>
			{max > 1 && <small>{items.length}/{max}</small>}</div>
		{items.map((r,i) => <div className="cs-attachment" key={i}>
			<Thumbnail source={r}/><span title={r.file.name} dir="auto" translate="no">{r.file.name}</span>
			<button type="button" aria-label={t("Remove {name}",{name:r.file.name})} onClick={() => { warn(""); change(items.filter((_,n) => n !== i)); }}><Mark name="close" size={16}/></button>
		</div>)}
		<input hidden ref={input} type="file" multiple={max > 1} aria-label={title}
			accept={field.imageOrVideo ? "video/*,image/*" : field.media + "/*"}
			onChange={e => { add(Array.from(e.target.files ?? [],file => ({file}))); e.target.value = ""; }}/>
		{(items.length < max || max === 1) && <div className="cs-file-buttons">
			<button type="button" onClick={() => input.current?.click()}><Mark name={items.length && max === 1 ? "repeat" : "plus"} size={15}/>
				{t(items.length && max === 1 ? "Replace" : "Choose file")}
			</button>
			{eligible.length > 0 && <label className="cs-media-select">
				<Mark name="layers" size={15}/>{t("Media")}
				<select aria-label={t("From project media")} value="" onChange={e => {
					const asset = eligible.find(a => a.id === e.target.value);
					if (asset) add([{file:asset.file,assetId:asset.id}]);
				}}><option value="" disabled>{t("From project media")}</option>
					{eligible.map((a,i) => <option value={a.id} key={a.id}>{i+1}. {a.name}</option>)}
				</select>
			</label>}
			{clip && element && <button type="button" disabled={reading} data-current-frame=""
				onClick={async () => {
					read(true);
					try { add([{file:await frameFile(captureTimelineFrame(editor,{element},clip),clip,"frame")}]); }
					catch { warn(t("Could not read this frame.")); }
					finally { read(false); }
				}}><Mark name="frame" size={15}/>{reading ? t("Opening…") : t("At playhead")}</button>}
		</div>}
		{error && <p role="alert">{error}</p>}
	</div>;
}
