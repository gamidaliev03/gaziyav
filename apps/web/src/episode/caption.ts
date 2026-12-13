import { FORMATS } from "@/agent/director/plan";

export function episodeFormat(portrait: boolean) {
	return FORMATS[portrait ? "9:16" : "16:9"];
}

export function episodeCaption(content: string, portrait: boolean) {
	const format = episodeFormat(portrait);
	return {
		content, fontSize: portrait ? 3.2 : 5.5, fontWeight: "800",
		fontFamily: "Golos Text", "box.width": 84, "box.autoFit": true,
		"box.maxLines": portrait ? 3 : 2, textAlign: "center",
		"transform.positionY": Math.round(format.height * (portrait ? -0.31 : -0.36)),
		color: "#fff9ef", "stroke.enabled": true, "stroke.color": "#162337", "stroke.width": 6,
		"anim.in": "fade", "anim.inDuration": 0.1, "anim.out": "fade", "anim.outDuration": 0.08,
	};
}
