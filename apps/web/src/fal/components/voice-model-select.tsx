"use client";

// The voice model right where a voice is made (AI → Voice, Text → Text-to-speech, the Lipsync window): inside a project
// the pick is that project's (Project settings → Services shows it), outside one it is Settings' default. The speech models of WaveSpeed's three voice platforms (Qwen3 TTS, MiniMax, ElevenLabs), cheapest
// first; a row says what adding your own voice costs on its platform, where the platform can clone. Picking a model
// brings that platform's voices into every voice list (generate/service-voices.ts). Only the models of the service chosen
// for Voice (Settings → Services, or the project's pick: WaveSpeed or the own card) are listed; the quiet word beside the
// list is that service, and the switch to the other (WISHES 122).
import { useEffect } from "react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { clonePriceOf, platformOf } from "@/wavespeed/voice-platforms";
import { unitPrice, useChoice, useFal } from "../client";
import { apiOf, byPrice, comparable, type FalModel, falModel, modelsFor, usd } from "../models";
import { KEY_NAMES, keyOfApi, optionsOfService } from "@/settings/jobs";
import { chooseHere } from "@/settings/project-defaults";
import { ServiceSwitch, useJobService } from "@/settings/service-switch";

export function VoiceModelSelect({ className }: { className?: string }) {
	const t = useT();
	const current = useChoice("tts");
	// a row is marked only while the key of its own service is known to be missing (the name is that service's)
	const status = useFal((s) => s.status);
	const missing = (m: FalModel): string | null => {
		if (!status) return null;
		const k = keyOfApi(apiOf(m));
		const on = k === "kie" ? status.kie.key : k === "wavespeed" ? status.key : true;
		return on ? null : k;
	};
	// the live prices re-sort the list when they come
	useFal((s) => s.status?.models);
	// the pick is read here when nothing else asked for it yet (the default model would be shown in its place)
	useEffect(() => {
		if (!useFal.getState().status) void useFal.getState().refresh();
	}, []);
	const choose = (id: string) => void chooseHere("tts", id).catch((e) => toast.error((e as Error).message));
	// the service's models as Settings → Services lists them (the server knows the own card's key even before this page does)
	const { row, service } = useJobService("tts");
	const listed = row ? optionsOfService(row.options, service).map((o) => falModel(o.id)).filter((m): m is FalModel => !!m) : modelsFor("tts").filter((m) => String(apiOf(m)) === String(apiOf(current)));
	const models = byPrice(listed.filter((m) => platformOf(m.id)), (m) => comparable(m, unitPrice(m)));
	return (
		<div className="flex min-w-0 items-center gap-1">
		<Select value={current.id} onValueChange={choose}>
			<SelectTrigger className={cn("h-8 text-xs", className)} data-voice-model-trigger data-voice-platform={platformOf(current.id)?.id} aria-label={t("Voice model")}>
				<SelectValue>
					<span className="truncate">{current.title}</span>
				</SelectValue>
			</SelectTrigger>
			<SelectContent>
				{models.map((m) => {
					const clone = clonePriceOf(m.id);
					const noKey = missing(m);
					return (
						<SelectItem key={m.id} value={m.id} className="text-xs" data-voice-model={m.id} data-voice-model-platform={platformOf(m.id)?.id} data-model-no-key={noKey ?? undefined}>
							<span className="flex w-full min-w-0 items-baseline gap-2">
								<span className="font-medium">{m.title}</span>
								{noKey ? (
									<span className="truncate text-amber-500">{t("needs a {api} key", { api: KEY_NAMES[noKey] ?? noKey })}</span>
								) : (
									clone !== null && (
										<span className="text-muted-foreground truncate" data-voice-model-clone={clone}>
											{t("new voice {p}", { p: usd(clone) })}
										</span>
									)
								)}
								<span className="ml-auto shrink-0 tabular-nums">{usd(unitPrice(m))}/1k</span>
							</span>
						</SelectItem>
					);
				})}
			</SelectContent>
		</Select>
		<ServiceSwitch job="tts" />
		</div>
	);
}
