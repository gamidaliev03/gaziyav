"use client";

// The selected generation service determines the available speech models.
import { useEffect } from "react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { clonePriceOf, platformOf } from "@/wavespeed/voice-platforms";
import { keysOf, unitPrice, useChoice, useFal } from "../client";
import { apiOf, byPrice, comparable, type FalModel, modelsFor, priceLine, usd } from "../models";
import { KEY_NAMES, keyOfApi } from "@/settings/jobs";
import { chooseHere } from "@/settings/project-defaults";


export function VoiceModelSelect({ className }: { className?: string }) {
	const t = useT();
	const current = useChoice("tts");
	// a row is marked only while the key of its own service is known to be missing (the name is that service's)
	const status = useFal((s) => s.status);
	const missing = (m: FalModel): string | null => {
		if (!status) return null;
		const k = keyOfApi(apiOf(m));
		const on = k === "wavespeed" ? status.wavespeed ?? status.key : status.modal ?? status.key;
		return on ? null : k;
	};
	// the live prices re-sort the list when they come
	useFal((s) => s.status?.models);
	// the pick is read here when nothing else asked for it yet (the default model would be shown in its place)
	useEffect(() => {
		if (!useFal.getState().status) void useFal.getState().refresh();
	}, []);
	const service = apiOf(current) === "wavespeed" ? "WaveSpeed" : "Modal";
	const title = current.title.includes(service) ? current.title : `${current.title} · ${service}`;
	const choose = (id: string) => void chooseHere("tts", id).catch((e) => toast.error((e as Error).message));
	const listed = modelsFor("tts", keysOf(status));
	const models = byPrice(listed.filter((m) => platformOf(m.id)), (m) => comparable(m, unitPrice(m)));
	return (
		<div className="flex min-w-0 items-center gap-1">
		<Select value={current.id} onValueChange={choose}>
			<SelectTrigger className={cn("h-8 text-xs", className)} data-voice-model-trigger data-voice-platform={platformOf(current.id)?.id} aria-label={t("Voice model")}>
				<SelectValue>
					<span className="truncate">{title}</span>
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
								<span className="ml-auto shrink-0 tabular-nums">{priceLine(m, unitPrice(m), t)}</span>
							</span>
						</SelectItem>
					);
				})}
			</SelectContent>
		</Select>
		</div>
	);
}
