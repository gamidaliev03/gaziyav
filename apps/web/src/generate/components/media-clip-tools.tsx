"use client";

// A Media clip's «Lipsync…» and «Translate…» when it is not on the timeline (studio/client/media-tools.ts): one small
// dialog with the dialog anatomy — what to say (or the language), the voice of the Voice-over tool, the button.
// The result lands in Media; nothing is placed.
import { useState } from "react";
import { toast } from "sonner";
import { DUB_LANGUAGES } from "@/assist/languages";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { lipsyncMediaClip, translateMediaClip } from "@/studio/client/media-tools";
import { useDraft } from "../run";
import { OwnResumeLine } from "@/owngpu/components/machine-line";

const LANGUAGES = DUB_LANGUAGES.filter((l) => l.local);

export function MediaClipToolDialog({ asset, kind, onClose }: { asset: MediaAsset; kind: "lipsync" | "translate"; onClose: () => void }) {
	const t = useT();
	const [text, setText] = useState("");
	const [language, setLanguage] = useState("en");
	const [lips, setLips] = useState(asset.type === "video");
	const [busy, setBusy] = useState<string | null>(null);
	// the Voice-over tool's own voice (its draft): the same voice the tool would speak with
	const [speaker] = useDraft("voice.speaker", "");
	const go = async () => {
		if (busy) return;
		try {
			setBusy(t("Starting"));
			const stage = (s: string) => setBusy(t(s));
			const made = kind === "lipsync" ? await lipsyncMediaClip(asset, { text: text.trim(), speaker, lang: "auto" }, stage) : await translateMediaClip(asset, { language, speaker, lips }, stage);
			toast.success(made ? t("{name} added to Media", { name: made.name }) : t("The voice is in Media"));
			onClose();
		} catch (e) {
			toast.error((e as Error).message.split("\n\nDetails:")[0]);
		} finally {
			setBusy(null);
		}
	};
	return (
		<Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
			<DialogContent className="max-w-sm" data-media-clip-tool={kind}>
				<DialogHeader>
					<DialogTitle>{t(kind === "lipsync" ? "Lipsync" : "Translate")}</DialogTitle>
				</DialogHeader>
				<DialogBody className="gap-3">
					<span className="text-muted-foreground truncate text-xs" data-no-translate>
						{asset.name}
					</span>
					{kind === "lipsync" ? (
						<Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t("What they say")} className="field-sizing-content min-h-20 max-h-48 resize-none text-sm" data-media-clip-tool-text />
					) : (
						<>
							<Select value={language} onValueChange={setLanguage}>
								<SelectTrigger aria-label={t("Translate into")} className="h-8 w-full text-xs">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{LANGUAGES.map((l) => (
										<SelectItem key={l.code} value={l.code} className="text-xs">
											{l.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							{asset.type === "video" && (
								<label htmlFor="media-tool-lips" className="flex h-7 cursor-pointer items-center gap-2 text-xs">
									<Switch id="media-tool-lips" checked={lips} onCheckedChange={setLips} />
									{t("With lipsync")}
								</label>
							)}
						</>
					)}
					{busy && <span className="text-muted-foreground text-xs">{busy}</span>}
				</DialogBody>
				<DialogFooter>
					<Button variant="ghost" disabled={!!busy} onClick={onClose}>
						{t("Cancel")}
					</Button>
					<OwnResumeLine job={kind === "lipsync" ? "lipsync" : "tts"} />
					<Button disabled={!!busy || (kind === "lipsync" && !text.trim())} onClick={() => void go()} data-media-clip-tool-run>
						{busy && <Spinner className="size-3" />}
						{t(kind === "lipsync" ? "Lipsync" : "Translate")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
