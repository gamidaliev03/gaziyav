"use client";

// «Another take» on a clip's result (lip5): the same request with a new seed. The price is on the button before the
// click; the take joins the piece's versions, the earlier ones stay. (The «Lip strength» knob went with the old
// LatentSync wire: WaveSpeed's lipsync request takes only the video and the sound.)

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";

export function TakeButton({ price, disabled, onTake }: { modelId?: string; price: string; disabled: boolean; onTake: (o: { seed: number; guidance?: number }) => void }) {
	const t = useT();
	return (
		<div className="flex flex-col gap-1.5" data-lipsync-take>
			<Button
				variant="outline"
				size="sm"
				className="min-w-0 w-full justify-between gap-2 whitespace-nowrap tabular-nums"
				disabled={disabled || !price}
				data-take-go
				onClick={() => onTake({ seed: Math.floor(Math.random() * 2 ** 31) })}
			>
				<span>{t("Another take")}</span>
				<span className="opacity-80" data-take-price>
					{price || <Spinner className="size-3" />}
				</span>
			</Button>
		</div>
	);
}
