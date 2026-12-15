"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "@/i18n";
import { DEMO } from "@/demo/flag";
import { type CreationIntent, type Shape } from "./intent";
import { Mark } from "./icon";
import { sampleIntent, studioSamples, studioUrl, type Sample } from "./samples";
import "./launch.css";

const tabs = {
	video: ["Video","Create a video","A black horse gallops across wet sand. The camera follows it along the shore."],
	story: ["Film story", "Create a short film", "A family of wooden stools hears that new chairs arrive tomorrow. Overnight, they turn the kitchen into a circus."],
	image: ["Image","Create an image","A black horse on a volcanic beach. Silver light, a single red ribbon in the wind."],
	audio: ["Voice","Record a voice-over","Write the words to be spoken…"],
	edit: ["Edit","Edit footage",""],
} as const;
type Tab = keyof typeof tabs;
export const freshLaunch = {
	tab: "video" as Tab, prompts: {video:"", story:"", image:"", audio:""}, frame: undefined as File | undefined,
	shape: "16:9" as Shape,
};
export type LaunchDraft = typeof freshLaunch;

export function useObjectUrl(file?: Blob) {
	const [link, set] = useState<{ file: Blob; url: string }>();
	useEffect(() => {
		if (!file) { set(undefined); return; }
		const url = URL.createObjectURL(file);
		set({ file, url });
		return () => URL.revokeObjectURL(url);
	},[file]);
	return link?.file === file ? link?.url : undefined;
}

type Props = {
	start: (intent: CreationIntent) => void;
	draft: LaunchDraft;
	change: (draft: LaunchDraft) => void;
	disabled?: boolean;
	warm?: () => void;
	children: ReactNode;
};

export function Launch({start,draft,change,disabled,warm,children}: Props) {
	const t = useT();
	const { tab, frame, shape, prompts } = draft;
	const visual = tab === "video" || tab === "image";
	const [error,warn] = useState("");
	const [loading,busy] = useState<Sample>();
	const request = useRef<AbortController | null>(null);
	const picker = useRef<HTMLInputElement>(null);
	const box = useRef<HTMLTextAreaElement>(null);
	const url = useObjectUrl(frame);
	const prompt = tab === "edit" ? "" : prompts[tab];
	useEffect(() => () => request.current?.abort(),[]);
	function attach(file?: File) {
		if (!file) return;
		if (!file.type.startsWith("image/") || file.size > 50e6 || !file.size) {
			warn(t("Choose a picture under 50 MB.")); return;
		}
		warn("");
		change({ ...draft, frame:file });
		box.current?.focus();
		warm?.();
	}
	function launch() {
		if (disabled || loading || tab === "edit") return;
		const mode = tab === "audio" ? "speech" : tab === "image" ? frame ? "retouch" : "picture" : visual && frame ? "image" : "text";
		start({ mode, story:tab==="story", prompt:prompt.trim(), shape, files: visual && frame ? { image:[frame] } : undefined });
	}
	async function useExample(sample: Sample) {
		if (request.current || disabled) return;
		const current = new AbortController();
		request.current = current;
		busy(sample); warn("");
		try {
			warm?.();
			const words = sample === "coast" && tab === "video" && prompt.trim() ? prompt.trim() : t(studioSamples[sample].prompt);
			const intent = await sampleIntent(sample,words,AbortSignal.any([current.signal,AbortSignal.timeout(15000)]));
			if (!current.signal.aborted) start(intent);
		} catch {
			if (!current.signal.aborted) warn(t("Could not open this example. Try your own photo."));
		} finally {
			request.current = null;
			if (!current.signal.aborted) busy(undefined);
		}
	}
	return <section className="gz-launch" aria-labelledby="gz-launch-heading" data-create-home="">
		<div className="gz-launch-copy">
			<div className="gz-launch-tabs" role="group" aria-label={t("Start with")}>
				{(Object.keys(tabs) as Tab[]).map(id => <button type="button" key={id} data-launch-tab={id}
					aria-pressed={tab === id} disabled={disabled || !!loading}
					onClick={() => { warn(""); change({...draft,tab:id}); }}>
					<Mark name={id==="story"?"layers":id} size={16} />{t(tabs[id][0])}
				</button>)}
			</div>
			<h1 id="gz-launch-heading">{t(tabs[tab][1])}</h1>
			{tab === "edit" ? children : <>
				<div className="gz-launch-composer"
					onDragOver={e => { if (visual && e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
					onDrop={e => {
						const file = e.dataTransfer.files[0];
						if (visual && e.dataTransfer.files.length === 1 && file?.type.startsWith("image/")) {
							e.preventDefault(); attach(file);
						}
					}}>
					<div className="gz-launch-script">
						{visual && frame && <button type="button" aria-label={t("Remove picture")} className="gz-launch-thumb"
							onClick={() => change({ ...draft, frame:undefined })}>
							{url && <img src={url} alt="" />}<span><Mark name="close" size={14} /></span>
						</button>}
						<textarea ref={box} data-create-prompt="" aria-label={tab === "audio" ? t("Voice-over text") : t("Scene description")}
							rows={3} value={prompt} disabled={disabled || !!loading}
							placeholder={visual && frame ? t(tab === "image" ? "What should change in this picture?" : "Describe the movement in this shot…") : t(tabs[tab][2])}
							onPaste={e => {
								const file = e.clipboardData.files[0];
								if (visual && file?.type.startsWith("image/")) { e.preventDefault(); attach(file); }
							}}
							onChange={e => { change({...draft,prompts:{...prompts,[tab]:e.target.value}}); if (e.target.value.trim()) warm?.(); }}
							onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); launch(); } }} />
					</div>
					<div className="gz-launch-buttons">
						{visual && <>
							<button type="button" data-launch-file="" className="gz-launch-attach" onClick={() => picker.current?.click()}
								aria-label={t(frame ? "Replace picture" : "Add a picture")} title={t(frame ? "Replace picture" : "Add a picture")}>
								<Mark name={frame ? "repeat" : "plus"} /><span>{t(frame ? "Replace" : "Photo")}</span>
							</button>
							<input ref={picker} hidden type="file" accept="image/*" onChange={e => { attach(e.target.files?.[0]); e.target.value = ""; }} />
						</>}
						{(visual || tab==="story") && <label className="gz-launch-shape">
								<select aria-label={t("Frame shape")} value={shape} onChange={e => change({ ...draft, shape:e.target.value as Shape })}>
									{["16:9","9:16","1:1"].map(x => <option key={x}>{x}</option>)}
								</select><Mark name="down" size={15} />
							</label>}
						<button type="button" className="gz-launch-open" data-start-create="" onClick={launch}
							disabled={disabled || !!loading}>{t("Open studio")}<Mark name="next" /></button>
					</div>
				</div>
				<p className="gz-launch-foot">
					{DEMO || tab==="story" ? t("WaveSpeed API key required for cloud models. Review the price before running.") :
						t("Use your connected service. Review the price before running.")}
				</p>
			</>}
			{error && <p role="alert">{error}</p>}
		</div>
		<div className="gz-launch-samples">
			{tab==="story" ? <button type="button" data-start-story="" disabled={disabled || !!loading} className="gz-cover"
				onClick={()=>start({mode:"text",shape,story:"circus",prompt:t(tabs.story[2])})}>
				<img alt="" src={studioUrl("circus.webp")}/>
				<span>{t("Kitchen Circus")} · {t("Open the sample storyboard")}<Mark name="next" size={17}/></span>
			</button> : <button type="button" data-start-coast="" disabled={disabled || !!loading} className="gz-cover" onClick={() => void useExample("coast")}>
				<img alt="" fetchPriority="high" src={studioUrl("coast.webp")} />
				<span>{loading === "coast" ? t("Opening…") : t("Animate this frame")}<Mark name="next" size={17} /></span>
			</button>}
			<button type="button" data-start-tape="" disabled={disabled || !!loading} className="gz-tape" onClick={() => void useExample("tape")}>
				<img src={studioUrl("tape.webp")} alt="" loading="lazy" />
				<span><b>{loading === "tape" ? t("Opening…") : t("Product film")}</b><small>{t("On this device · No key")}</small></span>
				<Mark name="next" size={20}/>
			</button>
		</div>
	</section>;
}
