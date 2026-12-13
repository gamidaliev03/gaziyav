import { loadBundledFont } from "@/fonts/bundled";
import { useContainerSize } from "@/hooks/use-container-size";
import { t } from "@/i18n";
import { buildTextPaintFromElement, getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import { drawStyledTextLayout } from "@/text/primitives";
import { DEFAULTS } from "@/timeline/defaults";
import { useEffect, useRef, useState } from "react";
import { episodeCaption, episodeFormat } from "./caption";
import type { Episode } from "./plan";
import type { PlayingLine } from "./audition";
import { actor, mouthAt } from "./speech";
import { drawScene } from "./draw";
import { episodeAtNight } from "./night";

export function Preview({ film, index, ru, select, playback, play, stop }: {
	film: Episode; index: number; ru: boolean; select: (i: number) => void;
	playback: "story" | "loading" | PlayingLine | null; play: (value: "story") => void; stop: () => void;
}) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const subtitle = useRef<HTMLCanvasElement>(null);
	const playing = playback === "story";
	const [frame, show] = useState(index);
	const active = playing ? frame : index;
	const { portrait } = film;
	const { width, height } = episodeFormat(portrait);
	const line = film.scenes[active]?.line ?? "";
	const { width: displayWidth } = useContainerSize({ containerRef: subtitle });
	const scale = displayWidth ? Math.min(1, displayWidth * window.devicePixelRatio / width) : 0;

	// Measure in project pixels, then draw at screen resolution only on a line or size change.
	useEffect(() => {
		const layer = subtitle.current;
		const ctx = layer?.getContext("2d");
		if (!layer || !ctx || !scale) return;
		ctx.clearRect(0, 0, layer.width, layer.height);
		const params = episodeCaption(line, portrait);
		let cancelled = false;
		void loadBundledFont(params.fontFamily).then(() => {
			if (cancelled) return;
			const element = { ...DEFAULTS.text.element, id: "episode-preview", params };
			const layout = measureTextElement({
				element, canvasWidth: width, canvasHeight: height, localTime: 0, ctx: getTextMeasurementContext(),
			});
			const style = buildTextPaintFromElement({ element, textColor: params.color });
			ctx.save();
			ctx.scale(layer.width / width, layer.height / height);
			ctx.translate(width / 2, height / 2 + params["transform.positionY"]);
			drawStyledTextLayout({ ctx, layout, style });
			ctx.restore();
		});
		return () => { cancelled = true; };
	}, [line, portrait, width, height, scale]);

	useEffect(() => {
		const source = canvas.current;
		const context = source?.getContext("2d");
		if (!source || !context) return;
		const { width, height } = source;
		const night = episodeAtNight(film);
		const paint = ({ i, fraction }: { i: number; fraction: number }) => {
			const scene = film.scenes[i];
			drawScene(context, width, height, film.cast, scene.action, fraction, undefined, night);
		};
		if (!playback || playback === "loading") {
			paint({ i: index, fraction: 0.36 });
			return;
		}
		let timer = 0;
		let last = -100;
		let current = index;
		let start = performance.now();
		const tick = (now: number) => {
			if (playback !== "story") {
				if (now - last >= 1000 / 30 - 1) {
					const { take, duration } = playback;
					const elapsed = playback.elapsed();
					const scene = film.scenes[index];
					drawScene(context, width, height, film.cast, scene.action, elapsed / Math.max(scene.seconds, duration),
						{ actor: actor[take.role], openness: mouthAt(take.energy, elapsed) ?? 0 }, night);
					last = now;
				}
				timer = requestAnimationFrame(tick);
				return;
			}
			const elapsed = (now - start) / 1000;
			const { seconds } = film.scenes[current];
			if (elapsed >= seconds) {
				if (current + 1 === film.scenes.length) {
					stop();
					select(0);
					return;
				}
				show(++current);
				start = now;
				last = -100;
			}
			if (now - last >= 1000 / 30 - 1) {
				paint({ i: current, fraction: Math.max(0, (now - start) / 1000 / film.scenes[current].seconds) });
				last = now;
			}
			timer = requestAnimationFrame(tick);
		};
		timer = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(timer);
	}, [film, index, playback, select, stop]);
	return <div className="ep-frames" data-tall={film.portrait}>
		<button type="button" className="ep-monitor" data-episode-preview="" data-tall={film.portrait}
			aria-label={playback ? t("Stop preview") : t("Play from this scene")}
			onClick={() => {
				if (playback) { select(active); stop(); }
				else { show(index); play("story"); }
			}}>
			<canvas width={film.portrait ? 360 : 640} height={film.portrait ? 640 : 360} ref={canvas} />
			<canvas ref={subtitle} className="ep-caption" width={Math.round(width * scale)}
				height={Math.round(height * scale)}>{line}</canvas>
			<span className="ep-play">{playback ? "Ⅱ" : "▶"} {active + 1} / {film.scenes.length}</span>
		</button>
		<div className="ep-sequence" role="group" aria-label={ru ? "Сцены" : "Scenes"}>
			{film.scenes.map((scene, i) => (
				<button type="button" key={i} aria-pressed={active === i} title={scene.line} aria-label={`${i + 1} · ${scene.line}`} data-scene={i}
					onClick={() => { stop(); select(i); }}>{i + 1}</button>
			))}
		</div>
	</div>;
}
