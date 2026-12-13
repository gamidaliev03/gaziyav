import { t } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import type { Episode } from "./plan";
import { drawScene } from "./draw";

export function Preview({ film, index, ru, select }: {
	film: Episode; index: number; ru: boolean; select: (i: number) => void;
}) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const subtitle = useRef<HTMLSpanElement>(null);
	const [playing, play] = useState(false);
	const [frame, show] = useState(index);
	const active = playing ? frame : index;
	useEffect(() => {
		const source = canvas.current;
		const context = source?.getContext("2d");
		if (!source || !context) return;
		const { width, height } = source;
		const paint = (i: number, fraction: number) => {
			const scene = film.scenes[i];
			drawScene(context, width, height, film.cast, scene.action, fraction);
			if (subtitle.current && subtitle.current.textContent !== scene.line) subtitle.current.textContent = scene.line;
		};
		if (!playing) {
			paint(index, 0.36);
			return;
		}
		let timer = 0;
		let last = -100;
		let current = index;
		let start = performance.now();
		const tick = (now: number) => {
			const elapsed = (now - start) / 1000;
			const { seconds } = film.scenes[current];
			if (elapsed >= seconds) {
				if (current + 1 === film.scenes.length) {
					play(false);
					select(0);
					return;
				}
				show(++current);
				start = now;
				last = -100;
			}
			if (now - last >= 1000 / 30 - 1) {
				paint(current, Math.max(0, (now - start) / 1000 / film.scenes[current].seconds));
				last = now;
			}
			timer = requestAnimationFrame(tick);
		};
		timer = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(timer);
	}, [film, index, playing, select]);
	return <div className="ep-frames" data-tall={film.portrait}>
		<button type="button" className="ep-monitor" data-episode-preview="" data-tall={film.portrait}
			aria-label={playing ? t("Stop preview") : t("Play from this scene")}
			onClick={() => { if (playing) select(active); else show(index); play(!playing); }}>
			<canvas width={film.portrait ? 360 : 640} height={film.portrait ? 640 : 360} ref={canvas} />
			<span ref={subtitle} className="ep-line" />
			<span className="ep-play">{playing ? "Ⅱ" : "▶"} {active + 1} / {film.scenes.length}</span>
		</button>
		<div className="ep-sequence" role="group" aria-label={ru ? "Сцены" : "Scenes"}>
			{film.scenes.map((scene, i) => (
				<button type="button" key={i} aria-pressed={active === i} title={scene.line} aria-label={`${i + 1} · ${scene.line}`} data-scene={i}
					onClick={() => { play(false); select(i); }}>{i + 1}</button>
			))}
		</div>
	</div>;
}
