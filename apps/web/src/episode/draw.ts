import type { Action, Cast } from "./plan";

type Canvas = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Paint = string | CanvasGradient;

const { sin, cos, PI, abs, max, min } = Math;
const TAU = 2 * PI;
const ink = "#382338";
const cream = "#fff2cf";

/* eslint-disable opencut/prefer-object-params -- Scalar interpolation and Canvas path primitives follow coordinate order. */
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const part = (t: number, a: number, b: number) =>
	max(0, min(1, (t - a) / (b - a)));
function ease(t: number, a: number, b: number) {
	const u = part(t, a, b);
	return u * u * (3 - 2 * u);
}
function arc(t: number, a: number, b: number) {
	const u = part(t, a, b);
	return 4 * u * (1 - u);
}
const pulse = (t: number, center: number, radius: number) =>
	ease(radius - abs(t - center), 0, radius);

function wash(c: Canvas, y: number, bottom: number, a: string, b: string) {
	const g = c.createLinearGradient(0, y, 0, bottom);
	g.addColorStop(0, a);
	g.addColorStop(1, b);
	return g;
}

function glow(c: Canvas, x: number, y: number, radius: number, color: string) {
	const light = c.createRadialGradient(x, y, 0, x, y, radius);
	light.addColorStop(0, color);
	light.addColorStop(1, "#ffcf5200");
	c.fillStyle = light;
	c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function oval(
	c: Canvas,
	color: Paint,
	x: number,
	y: number,
	rx: number,
	ry: number,
	turn = 0,
) {
	c.fillStyle = color;
	c.beginPath();
	c.ellipse(x, y, rx, ry, turn, 0, TAU);
	c.fill();
}

function polygon(c: Canvas, color: Paint, ...points: number[]) {
	c.beginPath();
	c.moveTo(points[0], points[1]);
	for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
	c.fillStyle = color;
	c.fill();
}

function stroke(c: Canvas, color: Paint, width: number) {
	c.strokeStyle = color;
	c.lineWidth = width;
	c.stroke();
}

function curve(
	c: Canvas,
	color: Paint,
	width: number,
	x: number,
	y: number,
	cx: number,
	cy: number,
	endX: number,
	endY: number,
) {
	c.beginPath();
	c.moveTo(x, y);
	c.quadraticCurveTo(cx, cy, endX, endY);
	stroke(c, color, width);
}

function fill(c: Canvas, color: Paint, border = ink, width = 3) {
	c.closePath();
	c.fillStyle = color;
	c.fill();
	stroke(c, border, width);
}

function leaf(
	c: Canvas,
	x: number,
	y: number,
	dx: number,
	dy: number,
	color: string,
) {
	c.beginPath();
	c.moveTo(x, y);
	c.quadraticCurveTo(
		x + dx * 0.3 - dy * 0.5,
		y + dy * 0.3 + dx * 0.5,
		x + dx,
		y + dy,
	);
	c.quadraticCurveTo(x + dx * 0.6 + dy * 0.3, y + dy * 0.6 - dx * 0.3, x, y);
	c.fillStyle = color;
	c.fill();
}

/* eslint-enable opencut/prefer-object-params */

type Shot = { w: number; h: number; t: number; action: Action };
type Stage = Shot & {
	c: Canvas;
	edge: number;
	pan: number;
	rise: number;
	zoom: number;
	moonlit: boolean;
};

function moonlight({ stage, sea, x }: { stage: Stage; sea: number; x: number }) {
	const { c, w, h, pan, t } = stage;
	const sky = wash(c, 0, sea, "#0b143e", "#b27eae");
	sky.addColorStop(0.52, "#1d4184");
	sky.addColorStop(0.84, "#5065a6");
	c.fillStyle = sky;
	c.fillRect(0, 0, w, h);
	const y = h * (w < h ? 0.325 : 0.304);
	const r = min(w, h) * 0.071;
	// Keep star positions fixed across cuts. Only the larger stars breathe.
	for (let i = 1; i <= 42; i++) {
		const sx = w * ((i * 47) % 97) / 97 - pan * 0.018;
		const sy = h * (0.018 + ((i * 31) % 71) / 171);
		if ((sx - x) ** 2 + (sy - y) ** 2 < (1.4 * r) ** 2) continue;
		if (i % 5) {
			const size = 0.8 + (i % 3) * 0.4;
			oval(c, i % 2 ? "#d2f3ffb8" : "#fff5bfde", sx, sy, size, size);
			continue;
		}
		const a = 3.8 + (i % 3) + 0.9 * cos(TAU * t + i);
		const b = a * 0.25;
		polygon(c, "#fff2b9", sx, sy - a * 1.35, sx + b, sy - b, sx + a, sy,
			sx + b, sy + b, sx, sy + a * 1.35, sx - b, sy + b, sx - a, sy, sx - b, sy - b);
	}
	const halo = c.createRadialGradient(x, y, 0, x, y, 3 * r);
	halo.addColorStop(0, "#fff2ac94");
	halo.addColorStop(0.48, "#acd9ff32");
	halo.addColorStop(1, "#acd9ff00");
	oval(c, halo, x, y, 3 * r, 3 * r);
	c.save();
	c.translate(x, y);
	c.rotate(-0.52);
	const angle = Math.acos(0.4);
	c.beginPath();
	c.arc(0, 0, r, -angle, angle, true);
	c.arc(0.8 * r, 0, r, PI - angle, PI + angle);
	c.fillStyle = wash(c, -r, r, "#fffef2", "#ffda83");
	c.fill();
	c.restore();
}

// The distant headlands barely move during a dolly. The sail and the lighthouse sit
// on different planes, with the warm plaster of the quay closest to the viewer.
function harbor(stage: Stage) {
	const { c, w, h, t, action, pan, rise, moonlit } = stage;
	const night = moonlit || action === "home";
	const dusk = !moonlit && action === "dance";
	const horizon =
		action === "race"
			? 0.45
			: action === "jump"
				? 0.475
				: action === "stack"
					? 0.55
					: 0.515;
	const sea = h * horizon + rise * 0.25;
	const lightX = w * (moonlit ? 0.79 : night ? 0.724 : 0.76) - pan * 0.035;
	if (moonlit) {
		moonlight({ stage, sea, x: lightX });
	} else {
		c.fillStyle = night
			? wash(c, 0, sea, "#171b49", "#856eaa")
			: dusk
				? wash(c, 0, sea, "#bb7594", "#ffce84")
				: wash(c, 0, sea, "#58bdd2", "#fff1c7");
		c.fillRect(0, 0, w, h);
		const sy = sea - h * (dusk ? 0.055 : night ? 0.19 : 0.17);
		const r = min(w, h) * (dusk ? 0.097 : 0.068);
		glow(c, lightX, sy, r * 3.2, dusk ? "#ffed9ca1" : "#ffed9c54");
		oval(c, night ? "#fff3cf" : "#fff7cf", lightX, sy, r, r);
	}
	if (night && !moonlit) {
		for (let i = 0; i < 23; i++) {
			oval(
				c,
				"#fffeec",
				w * (((i * 37) % 67) / 67),
				sea * (0.12 + ((i * 29) % 41) / 55),
				1.3,
				1.4 + 0.5 * sin(i + TAU * t),
			);
		}
	} else if (!night) {
		const cloud = dusk ? "#ffe7ae85" : "#fff9e4bc";
		for (let i = 0; i < 3; i++) {
			const x = w * (0.15 + 0.31 * i) + t * 24 - pan * 0.025;
			const y = sea - h * (i === 1 ? 0.1 : i ? 0.16 : 0.21);
			c.beginPath();
			c.ellipse(x, y, 62 - 7 * i, 6, 0, 0, TAU);
			c.moveTo(x + 33, y - 6);
			c.ellipse(x + 8, y - 6, 25, 10, 0, 0, TAU);
			c.fillStyle = cloud;
			c.fill();
			oval(c, cloud, x - 65, y + 12, 32, 2);
		}
	}
	const ridge = night ? "#4d4e89" : dusk ? "#c57673" : "#88b8b0";
	const cliff = night ? "#2b3c69" : dusk ? "#925779" : "#4d9399";
	c.beginPath();
	c.moveTo(0, sea + 2);
	for (let i = 0; i < 3; i++) {
		const x = (i * w) / 3;
		c.bezierCurveTo(
			x + w * 0.14,
			sea - 80 + 17 * i,
			x + w * 0.22,
			sea - 15,
			x + w / 3,
			sea - 24 + i * 9,
		);
	}
	c.lineTo(w, sea + 2);
	c.fillStyle = ridge;
	c.fill();
	c.fillStyle = wash(
		c,
		sea,
		h * 0.74,
		moonlit ? "#467fa9" : night ? "#294274" : dusk ? "#bf797d" : "#20979e",
		night ? "#192f5e" : dusk ? "#82527c" : "#80d8be",
	);
	c.fillRect(0, sea, w, h - sea);
	for (let i = 0; i < 22; i++) {
		const x =
			((w * ((i * 47) % 101)) / 101 + 11 * sin(i + t * 4) - pan * 0.05 + w) % w;
		oval(
			c,
			moonlit ? "#a8e5ff62" : "#fff3cf61",
			x,
			sea + 4 + ((i * 13) % 75),
			5 + ((i * 29) % 24),
			0.9,
		);
	}
	for (let i = 0; i < 10; i++) {
		const x = lightX + 15 * sin(i * 5 + t * 6);
		const span = 8 + i + 7 * cos(i + t * 3);
		if (moonlit) {
			const y = sea + 2 + i * h * 0.011;
			oval(c, "#ffe6a945", x, y, span + 17, 2.6);
			oval(c, "#fff2bbdb", x - 3, y, span, 1.4);
		} else oval(c, "#fff7c69e", x, sea + i * 6, span, 1.4);
	}

	// A cluster of whitewashed houses, steps and trees on the bluff.
	c.save();
	c.translate(w * 0.23 - pan * 0.105, sea);
	c.scale(w < 700 ? 0.8 : 1, 1);
	polygon(
		c,
		cliff,
		-600,
		-90,
		-108,
		-80,
		-15,
		-44,
		26,
		-26,
		91,
		10,
		70,
		18,
		-600,
		18,
	);
	const plaster = night ? "#68729a" : dusk ? "#ffd197" : "#fff2ce";
	const side = night ? "#3e4e83" : dusk ? "#d78570" : "#e5b78d";
	for (let i = 0; i < 7; i++) {
		const x = -208 + i * 35;
		const y = -95 + i * 11 - (i % 3) * 10;
		if (i % 2) {
			oval(c, cliff, x - 2, y + 4, 8, 35);
			c.fillStyle = plaster;
			c.fillRect(x + 24, y - 19, 7, 16);
		}
		c.fillStyle = plaster;
		c.fillRect(x, y, 38, 35);
		c.fillStyle = side;
		c.fillRect(x, y, 12, 35);
		polygon(
			c,
			night ? "#39436a" : "#cb6951",
			x - 3,
			y,
			x + 9,
			y - 10,
			x + 34,
			y - 10,
			x + 41,
			y,
		);
		polygon(
			c,
			night ? side : "#eb9e65",
			x + 9,
			y - 10,
			x + 34,
			y - 10,
			x + 41,
			y,
			x + 16,
			y,
		);
		if (moonlit) glow(c, x + 25, y + 12, 18, "#ffab4899");
		c.fillStyle = moonlit ? "#ffe599" : night ? "#ffc773" : "#52818a";
		c.fillRect(x + 18, y + 7, 5, 10);
		c.fillRect(x + 28, y + 7, 5, 10);
	}
	polygon(c, cliff, -460, -65, -150, -45, -70, -25, 9, -19, 78, 11, -460, 11);
	for (let i = 0; i < 7; i++)
		oval(c, cliff, i * 23 - 156, -41 + 4 * i, 15, 9 + (i % 3) * 3);
	c.restore();

	c.save();
	c.translate(w * 0.92 - pan * 0.079, sea + 6);
	polygon(c, cliff, -82, 0, -37, -15, 17, -22, 79, -50, 500, -60, 500, 0);
	polygon(c, plaster, -15, -14, -9, -78, 9, -78, 15, -14);
	polygon(
		c,
		night ? "#9a5369" : "#e06448",
		-13,
		-36,
		-11,
		-52,
		11,
		-52,
		13,
		-36,
	);
	polygon(c, "#5a555f55", -15, -14, -9, -78, -1, -78, -5, -14);
	c.fillStyle = cliff;
	c.fillRect(-13, -82, 26, 5);
	if (moonlit) glow(c, 0, -89, 44, "#ffcb66c2");
	c.fillStyle = night ? "#ffde90" : "#31657a";
	c.fillRect(-8, -95, 16, 13);
	polygon(c, night ? "#493e72" : "#c35043", -13, -95, 0, -106, 13, -95);
	c.restore();

	const sail = w * (action === "jump" ? 0.32 : 0.57) - 46 * t - pan * 0.09;
	c.save();
	c.translate(sail, sea + 21 + 2 * sin(t * TAU));
	c.rotate(0.07 * sin(t * TAU));
	polygon(c, night ? "#7f88af" : cream, -19, -4, 0, -40, 0, -4);
	polygon(c, night ? "#52628a" : "#f88756", 3, -30, 15, -5, 3, -5);
	polygon(c, cliff, -24, -1, 22, -1, 15, 5, -15, 5);
	c.restore();
	if (!night) {
		for (let i = 0; i < 3; i++) {
			const x = w * (0.32 + i * 0.041) + 75 * t - pan * 0.04;
			const y = sea - 87 - (i % 2) * 16 + sin(t * 5 + i) * 5;
			const wing = sin(11 * t - i) * 5;
			for (const d of [-1, 1])
				curve(c, "#386276", 2, x, y, x + d * 3, y - 5, x + d * 9, y - 4 + wing);
		}
	}
}

function floor({ c, w, h, edge, pan, action, moonlit }: Stage) {
	const home = action === "home";
	const sunset = action === "dance";
	const shadow = moonlit ? "#28264c" : home ? "#42263f" : sunset ? "#984660" : "#b9604e";
	const tile = moonlit ? "#383c73" : home ? "#ae5547" : sunset ? "#eb8356" : "#e78d57";
	c.fillStyle = wash(
		c,
		edge,
		h,
		moonlit ? "#858cbe" : home ? "#e49b62" : sunset ? "#ffcb7e" : "#ffdf98",
		tile,
	);
	c.fillRect(0, edge, w, h - edge + 1);
	c.fillStyle = shadow;
	c.fillRect(0, edge - 6, w, 6);
	c.fillStyle = moonlit ? "#b3cdea" : home ? "#89454b" : "#ffeab4";
	c.fillRect(0, edge - 10, w, 5);
	const depth = h - edge;
	for (const y of [0.16, 0.44, 0.86]) {
		c.fillStyle = moonlit ? "#303264" : home ? "#924339" : "#ab4b3c65";
		c.fillRect(0, edge + y * depth, w, 1.8);
		c.fillStyle = "#ffefc461";
		c.fillRect(0, edge + y * depth + 2, w, 1.5);
	}
	const pitch = w < 700 ? 122 : 165;
	for (
		let x = w / 2 - pitch / 2 - (pan % pitch) - pitch * 5;
		x < w + pitch;
		x += pitch
	) {
		const far = w / 2 + (x - w / 2) * 0.68;
		const near = w / 2 + (x - w / 2) * 1.5;
		polygon(
			c,
			moonlit ? "#27295787" : home ? "#a54935a8" : "#aa493c5c",
			far - 0.7,
			edge,
			far + 0.7,
			edge,
			near + 2,
			h,
			near - 2,
			h,
		);
	}
	// Sun filtered by the awning. Keep the main acting area in the light.
	polygon(c, "#81385733", 0, edge, w * 0.26, edge, 0, edge + depth * 0.6);
	polygon(c, "#67264e36", w, h, w * 0.52, h, w, edge + depth * 0.49);
	if (home) {
		oval(c, "#733450", w / 2, h * 0.8, w * 0.458, depth * 0.4);
		oval(c, "#a4424d", w / 2, h * 0.8, w * 0.439, depth * 0.365);
		oval(c, "#f4ae6485", w / 2, h * 0.8, w * 0.413, depth * 0.316);
		oval(c, "#c54d45", w / 2, h * 0.8, w * 0.406, depth * 0.301);
	}
}

// Mooring posts slide past the runners. Project the finish line onto the same
// plane as the tile joints so it stays painted on the ground during the pan.
function raceTrack({ c, w, h, edge, pan }: Stage) {
	const gap = 205;
	const line = 383 - pan;
	const far = (x: number) => w / 2 + 0.68 * x;
	const near = (x: number) => w / 2 + 1.5 * x;
	const start = (far(line) % gap) - gap;
	for (let x = start; x < w + gap; x += gap) {
		curve(
			c,
			"#985744",
			6,
			x,
			edge - 56,
			x + gap / 2,
			edge + 5,
			x + gap,
			edge - 56,
		);
		stroke(c, "#ffe4aa", 3.5);
		c.fillStyle = "#2c5463";
		c.fillRect(x - 11, edge - 73, 22, 74);
		c.fillStyle = "#538486";
		c.fillRect(x, edge - 73, 11, 73);
		c.fillStyle = "#de6247";
		c.fillRect(x - 13, edge - 75, 26, 14);
		oval(c, "#ffb35e", x, edge - 75, 13, 3);
		c.fillStyle = cream;
		c.fillRect(x - 11, edge - 53, 22, 6);
	}
	if (far(line) > w + 22) return;
	polygon(
		c,
		cream,
		far(line - 24),
		edge,
		far(line + 24),
		edge,
		near(line + 24),
		h,
		near(line - 24),
		h,
	);
	const rows = w < 700 ? 20 : 13;
	for (let i = 0; i < rows; i++) {
		const u = i / rows;
		const v = (i + 1) / rows;
		const x = line - (i % 2) * 24;
		const y = mix(edge, h, u);
		const bottom = mix(edge, h, v);
		polygon(
			c,
			"#314a64",
			mix(far(x), near(x), u),
			y,
			mix(far(x + 24), near(x + 24), u),
			y,
			mix(far(x + 24), near(x + 24), v),
			bottom,
			mix(far(x), near(x), v),
			bottom,
		);
	}
}

// From the darkest edge of the paint to its sunlit rim.
const colors = [
	{ dark: "#175467", paint: "#138887", light: "#39c6ad", rim: "#94edcd" },
	{ dark: "#9e3640", paint: "#ee5847", light: "#ff8c61", rim: "#ffca8e" },
	{ dark: "#b85429", paint: "#ffa323", light: "#ffda57", rim: "#fff3a0" },
];
type Dye = (typeof colors)[number];
type Pose = {
	id: number;
	x: number;
	y: number;
	size: number;
	air: number;
	tilt: number;
	stretch: number;
	gait: number;
	stride: number;
	look: number;
	up: number;
	eyes: number;
	speech?: number;
	mouth: "smile" | "oh" | "laugh" | "sleep" | "race";
};

type Character = { c: Canvas; p: Pose; cast: Cast };
type Body = { c: Canvas; dye: Dye; pose: Pose };

function stool({ c, dye }: Body) {
	// Deep apron under the seat, with a little of the turned wood showing.
	c.beginPath();
	c.moveTo(-82, -44);
	c.lineTo(82, -44);
	c.lineTo(78, 20);
	c.bezierCurveTo(76, 50, -76, 50, -78, 20);
	fill(c, wash(c, -27, 39, dye.paint, dye.dark));
	c.beginPath();
	c.moveTo(-63, -31);
	c.bezierCurveTo(-67, 11, -57, 36, 3, 35);
	c.quadraticCurveTo(75, 32, 76, 17);
	c.lineTo(78, -35);
	c.fillStyle = dye.paint;
	c.fill();
	curve(c, dye.light, 4, 70, -21, 71, -7, 69, 1);
	curve(c, dye.light, 3, -69, 24, 0, 49, 67, 24);
	c.beginPath();
	c.ellipse(0, -41, 89, 23, 0, 0, TAU);
	fill(c, dye.dark);
	c.beginPath();
	c.ellipse(0, -49, 89, 23, 0, 0, TAU);
	fill(c, wash(c, -72, -27, dye.rim, dye.light));
	curve(c, dye.rim, 3.8, -79, -45, -17, -17, 68, -40);
	curve(c, dye.paint, 2, -66, -52, -33, -66, 32, -60);
	curve(c, dye.paint, 1.6, -37, -45, -16, -55, 23, -53);
	curve(c, dye.paint, 1.6, 9, -42, 44, -40, 55, -50);
	oval(c, "#fff6d1", 62, -56, 10, 2.4, 0.15);
}

function cup({ c, dye, pose }: Body) {
	c.save();
	if (pose.id === 0) c.scale(-1, 1);
	c.beginPath();
	c.moveTo(60, -25);
	c.bezierCurveTo(124, -63, 121, 34, 52, 28);
	stroke(c, ink, 23);
	stroke(c, dye.paint, 17);
	stroke(c, dye.light, 7);
	c.restore();
	c.beginPath();
	c.moveTo(-41, 47);
	c.lineTo(41, 47);
	c.quadraticCurveTo(54, 65, 0, 65);
	c.quadraticCurveTo(-54, 65, -41, 47);
	fill(c, dye.dark);
	c.beginPath();
	c.moveTo(-78, -47);
	c.bezierCurveTo(-77, 13, -66, 56, 0, 56);
	c.bezierCurveTo(66, 56, 77, 13, 78, -47);
	fill(c, wash(c, -14, 49, dye.light, dye.paint));
	curve(c, dye.dark, 6, -66, -27, -63, 23, -40, 35);
	curve(c, cream, 5, 68, -24, 67, -9, 64, -1);
	curve(c, cream, 3, -48, 31, -2, 54, 48, 31);
	c.beginPath();
	c.ellipse(0, -47, 78, 20, 0, 0, TAU);
	fill(c, cream);
	oval(c, "#8b4939", 0, -46, 68, 14);
	oval(c, "#542d32", -4, -43, 55, 10);
	curve(c, "#ffdaa4", 2.5, 14, -39, 57, -47, 26, -51);
	oval(c, cream, 40, -48, 3, 1.8);
}

function box({ c, dye, pose }: Body) {
	const flap =
		18 * sin(pose.gait + pose.id) * pose.stride + 90 * (1 - pose.stretch);
	c.beginPath();
	c.moveTo(-79, -50);
	c.lineTo(-56, -71);
	c.lineTo(78, -60);
	c.lineTo(76, 40);
	c.lineTo(53, 57);
	c.lineTo(-78, 47);
	fill(c, dye.paint);
	polygon(c, dye.dark, 54, 54, 54, -38, 76, -59, 74, 39);
	polygon(c, dye.rim, -77, -50, -56, -69, 76, -59, 54, -38);
	polygon(
		c,
		"#ffdda0",
		-25,
		-45,
		-3,
		-65,
		17,
		-64,
		-5,
		-44,
		-6,
		-24,
		-13,
		-29,
		-17,
		-24,
		-25,
		-27,
	);
	polygon(c, "#ffdda0", -25, 49, -25, 37, -5, 39, -5, 51);
	curve(c, ink, 2.8, 54, -38, 54, 4, 53, 55);
	curve(c, ink, 2.8, -77, -50, -3, -43, 54, -38);
	for (const d of [-1, 1]) {
		const x = d < 0 ? -78 : 54;
		const y = d < 0 ? -50 : -38;
		c.beginPath();
		c.moveTo(x, y);
		c.lineTo(x + 22, y - 21);
		c.lineTo(x + 22 + d * 24, y - 34 + flap);
		c.lineTo(x + d * 24, y - 13 + flap);
		fill(c, dye.light);
	}
}

function cat({ c, dye, pose }: Body) {
	c.beginPath();
	c.moveTo(-66, -17);
	c.bezierCurveTo(-62, 12, -49, 31, -53, 60);
	c.bezierCurveTo(-51, 100, 51, 100, 53, 60);
	c.quadraticCurveTo(47, 32, 66, -17);
	fill(c, dye.paint);
	oval(c, "#ffdeb0", 0, 52, 30, 32);
	c.beginPath();
	c.moveTo(-68, -23);
	c.quadraticCurveTo(-70, -91, -58, -84);
	c.lineTo(-28, -57);
	c.quadraticCurveTo(0, -63, 28, -57);
	c.quadraticCurveTo(63, -95, 65, -78);
	c.lineTo(69, -24);
	c.bezierCurveTo(104, 72, -104, 72, -68, -23);
	fill(c, wash(c, -62, 39, dye.light, dye.paint));
	for (const d of [-1, 1]) {
		polygon(c, "#a84646", 59 * d, -70, 42 * d, -51, 60 * d, -40);
		for (let i = 0; i < 2; i++) {
			leaf(c, d * 70, -9 + 12 * i, d * -19, 4, dye.dark);
			curve(
				c,
				ink,
				1.9,
				46 * d,
				10 + i * 6,
				70 * d,
				10 + i * 7,
				85 * d,
				4 + i * 16,
			);
		}
		if (pose.id !== 2) oval(c, dye.light, d * 39, 60, 12, 21, d * -0.25);
	}
	for (let n = -1; n <= 1; n++)
		leaf(c, n * 17, -56, -2 * n, 16 - 5 * abs(n), dye.paint);
	oval(c, "#fff0cd", pose.look * 5, 17, 30, 17);
}

function face({ c, p, cast }: Character) {
	c.save();
	c.translate(
		p.look * 7 + (cast === "boxes" ? -10 : 0),
		cast === "cats" ? -4 : cast === "stools" ? 4 : 0,
	);
	const child = p.id === 2;
	const eye = child ? 14 : 11.8;
	const laugh = p.mouth === "laugh";
	const keen = p.mouth === "race";
	const asleep = p.mouth === "sleep";
	for (const d of [-1, 1]) {
		const x = (child ? 25 : 23) * d;
		oval(c, child ? "#f96a46" : "#ffad76", x * 1.71, 10, 8.4, 4.1, d * -0.11);
		if (p.eyes > 0.17) {
			c.save();
			c.translate(x, -2);
			c.scale(1, p.eyes);
			oval(c, ink, 0, 0, eye + 1.9, eye * 1.22 + 1.9);
			oval(c, "#fff6df", 0, 0, eye, eye * 1.22);
			const px = p.look * 4.1;
			const py = 1 - p.up * 5.3;
			oval(c, ink, px, py, eye * 0.58, eye * 0.79);
			oval(c, "#ffffff", px + 2.3, py - 4, 2.8, 3.2);
			c.restore();
		} else {
			curve(c, ink, 4.5, x - 10, -2, x, asleep ? 8 : -13, x + 10, -2);
		}
		if (!asleep && cast !== "stools") {
			curve(
				c,
				ink,
				3.6,
				x - 8 * d,
				keen ? -18 : -24,
				x,
				-29 - p.up * 3,
				x + 9 * d,
				-25,
			);
		}
	}
	if (cast === "cats") {
		oval(c, "#7b3941", 0, 12, 5.2, 3.6);
	}
	if (p.speech !== undefined) {
		const open = p.speech;
		const half = 8 + 4 * open;
		if (open < 0.1) {
			curve(c, ink, 3, -half, 18, 0, 22, half, 18);
		} else {
			c.beginPath();
			c.moveTo(-half, 17);
			c.quadraticCurveTo(0, 20 - 5 * open, half, 17);
			c.bezierCurveTo(half, 21 + 13 * open, -half, 21 + 13 * open, -half, 17);
			fill(c, ink, ink, 1.8);
			if (open > 0.28) oval(c, "#ff9077", 0, 19 + open * 7, half * 0.48, 2.5 * open);
		}
	} else if (asleep) {
		curve(c, ink, 2.8, -6, 19, 0, 23, 6, 19);
	} else if (p.mouth === "oh") {
		oval(c, ink, 0, 20, 6, 7);
		oval(c, "#f78977", 0, 23.4, 3.5, 2);
	} else if (laugh) {
		c.beginPath();
		c.moveTo(-14, 14);
		c.quadraticCurveTo(0, 17, 14, 14);
		c.bezierCurveTo(11, 34, -11, 34, -14, 14);
		fill(c, ink, ink, 2);
		oval(c, "#ff9077", -1, 24.2, 7.3, 3.4);
	} else {
		curve(c, ink, 3.9, -11, 16, 0, keen ? 22 : 29, 11, keen ? 13 : 16);
	}
	c.restore();
}

function legs({
	c,
	p,
	cast,
	rear,
	bx,
	by,
}: Character & { rear: boolean; bx: number; by: number }) {
	const dye = colors[p.id];
	const furniture = cast === "stools";
	const hip = furniture ? 52 : cast === "cups" ? 29 : 37;
	const top = furniture ? 24 : cast === "cats" ? 68 : 43;
	for (const d of [-1, 1]) {
		const phase = p.gait + (d > 0 !== rear ? PI : 0);
		const tuck = min(1, p.air / 60);
		const step = p.stride * sin(phase);
		const reach = p.stride * max(0, cos(phase));
		const shoulder = d * (hip - (rear ? 13 : 0));
		const x0 = bx + shoulder * cos(p.tilt) - top * sin(p.tilt);
		const y0 = by + top * p.stretch + shoulder * sin(p.tilt);
		const x =
			d * (hip + (furniture ? 12 : 2) - (rear ? 23 : 0)) +
			step * 34 +
			d * tuck * 12;
		const y = -8 - (rear ? 15 : 0) - reach * 29 - tuck * (d > 0 ? 29 : 11);
		const kneeX =
			(x0 + x) / 2 + d * ((1 - p.stretch) * 41 + 8 * tuck) + 12 * reach;
		const kneeY = (y0 + y) / 2;
		const size = cast === "cats" ? 21 : furniture ? 15 : 12;
		curve(c, ink, size + 5.5, x0, y0, kneeX, kneeY, x, y);
		curve(
			c,
			rear ? dye.dark : furniture ? "#d77a43" : dye.paint,
			size,
			x0,
			y0,
			kneeX,
			kneeY,
			x,
			y,
		);
		if (!rear && furniture)
			curve(c, "#ffbb66", 4, x0 + 3, y0, kneeX + 3, kneeY, x + 3, y);
		oval(c, ink, x, y, size * 0.72 + 2, 9);
		oval(
			c,
			rear ? dye.dark : cast === "cats" ? cream : dye.paint,
			x,
			y - 1,
			size * 0.72,
			7,
		);
	}
}

function actor({ c, p, cast, t }: Character & { t: number }) {
	const dye = colors[p.id];
	c.save();
	c.translate(p.x, p.y - p.air);
	c.scale(p.size, p.size);
	const bx = sin(p.tilt) * 94;
	const by = -105 * p.stretch;
	if (cast === "cats") {
		const side = p.id === 1 ? 1 : -1;
		const tail = sin(8 * t + p.id * 3);
		const tip = (95 + 8 * tail) * side;
		c.beginPath();
		c.moveTo(18 * side, -29);
		c.bezierCurveTo(
			103 * side,
			-9,
			(124 + 17 * tail) * side,
			-105,
			tip,
			-83 - tail * 11,
		);
		stroke(c, ink, 21);
		stroke(c, dye.paint, 15);
		oval(c, cream, tip, -83 - tail * 11, 7, 8, -0.6 * side);
	}
	if (cast === "stools") legs({ c, p, cast, rear: true, bx, by });
	legs({ c, p, cast, rear: false, bx, by });
	c.translate(bx, by);
	c.rotate(p.tilt);
	c.scale(1 / Math.sqrt(p.stretch), p.stretch);
	// The youngest wears a red neckerchief. The loose end lags behind the stride.
	if (p.id === 2) {
		const flutter =
			10 * sin(3 * TAU * t) + 28 * p.stride - 60 * (p.stretch - 1);
		c.beginPath();
		c.moveTo(-34, 32);
		c.quadraticCurveTo(-78, 9, -116, 48 - flutter);
		c.lineTo(-95, 51 - flutter);
		c.lineTo(-105, 68 - flutter);
		c.quadraticCurveTo(-74, 40, -32, 51);
		fill(c, "#ee4035");
	}
	const body = { c, dye, pose: p };
	if (cast === "stools") stool(body);
	else if (cast === "cups") cup(body);
	else if (cast === "cats") cat(body);
	else box(body);
	if (p.id === 2) {
		const y = cast === "cups" ? 50 : cast === "boxes" ? 45 : 35;
		curve(c, ink, 16, -51, y - 5, -8, y + 16, 46, y - 1);
		curve(c, "#f23c30", 11, -51, y - 5, -8, y + 16, 46, y - 1);
		oval(c, "#ac2c38", -47, y, 12, 9, 0.6);
		oval(c, "#ff6751", -45, y - 3, 9, 6, 0.6);
	}
	face({ c, p, cast });
	c.restore();
}

// All motion is a function of local scene time, so seeking, undo and rendering out
// of order give the same frame. A pose's origin is the floor under the feet.
function direct({ w, h, action, t }: Shot) {
	const wide = part(w, 560, 1000);
	const close = 1 - wide;
	const spread = mix(100, 174, wide);
	const group: Pose[] = [0, 1, 2].map((id) => ({
		id,
		x: id === 2 ? 0 : (id ? 1 : -1) * spread,
		y: id === 2 ? 31 + 48 * close : -46 * close,
		size: id === 2 ? 0.72 + 0.085 * close : id ? 1 : 1.1,
		air: 0,
		tilt: 0,
		stretch: 1,
		gait: 0,
		stride: 0,
		look: id === 1 ? -0.85 : 0.85,
		up: id === 2 ? 0.4 : -0.25,
		eyes:
			1 - pulse(t, 0.19 + 0.17 * id, 0.027) - pulse(t, 0.89 - id * 0.07, 0.025),
		mouth: "smile",
	}));
	const [left, right, kid] = group;
	let zoom = 1.1;
	let pan = 0;
	let rise = 0;
	let follow = 0;
	const pot = 136 + 29 * wide;
	const stackStart = 56 + 18 * close;
	const run = ({
		p,
		phase,
		energy,
		direction,
	}: {
		p: Pose;
		phase: number;
		energy: number;
		direction: number;
	}) => {
		p.stride = energy;
		p.gait = TAU * phase * direction;
		p.air = 13 * abs(sin(p.gait)) * energy;
		p.stretch += 0.056 * energy * sin(p.gait * 2 - 0.7);
		p.tilt += (0.1 * direction + 0.042 * sin(p.gait)) * energy;
		p.look = direction;
	};
	switch (action) {
		case "gather": {
			const meet = ease(t, 0, 0.84);
			zoom = 0.92 + (0.18 + wide * 0.16) * meet;
			pan = -41 * (1 - meet);
			follow = (10 + 21 * wide) * (1 - meet);
			for (const p of group) {
				const arrival = ease(t, p.id * 0.074 - 0.06, 0.67 + p.id * 0.08);
				const motion = sin(PI * arrival);
				if (p === kid) {
					p.x = -67 * (1 - arrival);
					p.y -= 114 * (1 - arrival);
					p.size -= 0.23 * (1 - arrival);
					run({ p, phase: 2.6 * arrival, energy: motion, direction: 1 });
					p.look = 1 - 2 * ease(t, 0.73, 0.81);
					p.mouth = "laugh";
				} else {
					const side = p.id ? 1 : -1;
					p.x += side * (66 + 125 * wide) * (1 - arrival);
					run({ p, phase: 2 * arrival, energy: motion, direction: -side });
					p.tilt -= side * 0.12 * ease(t, 0.72, 0.94);
					p.stretch -= 0.1 * pulse(t, 0.8 + 0.06 * p.id, 0.12);
				}
			}
			break;
		}
		case "jump": {
			const flight = arc(t, 0.24, 0.75);
			const strike = pulse(t, 0.773, 0.056);
			kid.air = (162 + 234 * close) * flight + 18 * arc(t, 0.81, 0.93);
			kid.x = (2 * ease(t, 0.24, 0.75) - 1) * (20 + wide * 32);
			kid.stretch =
				1 -
				0.27 * pulse(t, 0.18, 0.13) +
				0.2 * pulse(t, 0.26, 0.07) -
				0.22 * strike;
			kid.tilt =
				-0.14 +
				0.42 * ease(t, 0.19, 0.42) -
				0.49 * ease(t, 0.45, 0.7) +
				0.22 * ease(t, 0.72, 0.95);
			kid.eyes = 1 - pulse(t, 0.185, 0.062) - pulse(t, 0.763, 0.034);
			kid.mouth = t > 0.23 ? "laugh" : "oh";
			kid.look = 0.9 - 1.8 * ease(t, 0.6, 0.84);
			for (const p of [left, right]) {
				const watch = arc(t, 0.26 + 0.04 * p.id, 0.79);
				p.up = 1.19 * watch - 0.34;
				p.eyes = 1 - pulse(t, 0.807 + 0.019 * p.id, 0.03);
				p.mouth = watch > 0.15 ? "oh" : "smile";
				p.tilt = (p.id ? -1 : 1) * (0.07 - 0.2 * watch);
				p.stretch =
					1 + watch * 0.085 - 0.08 * pulse(t, 0.82 + p.id * 0.04, 0.074);
			}
			zoom = 1 + 0.22 * wide + 0.09 * ease(t, 0, 0.18) - 0.16 * flight;
			follow = -kid.x * 0.46;
			rise = kid.air * (0.22 - 0.12 * close) + 6 * strike;
			break;
		}
		case "race": {
			const race = ease(t, 0.07, 0.98);
			const speed = arc(t, 0.07, 0.98);
			pan = (race - 0.5) * 1040;
			zoom = 0.99 + (0.065 + 0.115 * wide) * speed;
			rise = 7 * sin(3 * PI * race);
			const pass = ease(t, 0.3, 0.78);
			left.x = (-0.14 - 0.9 * pass) * spread - 24 * close;
			right.x = (0.94 - 0.94 * pass) * spread + 25 * close;
			kid.x = (-1.28 + 2.44 * pass) * spread;
			left.y = -35 - close * 69;
			left.size = 0.86;
			right.y = -9 - close * 16;
			kid.y = 44 + 37 * close;
			kid.size = 0.82;
			for (const p of group) {
				const lean = pulse(t, 0.084, 0.084);
				p.stretch -= lean * 0.16;
				run({
					p,
					phase: 6 * race + (p === kid ? 3 * pass : 0.27 * p.id),
					energy: speed,
					direction: 1,
				});
				p.tilt += 0.13 * lean - 0.16 * pulse(t, 0.89 + p.id * 0.025, 0.085);
				p.up = 0;
				p.mouth =
					p === kid && pass > 0.72
						? "laugh"
						: p !== kid && pass > 0.7
							? "oh"
							: "race";
			}
			kid.look -= 1.9 * ease(t, 0.82, 0.96);
			break;
		}
		case "hide": {
			const duck = ease(t, 0.03, 0.39);
			const peek = ease(t, 0.53, 0.69) - ease(t, 0.71, 0.82);
			const found = ease(t, 0.815, 0.96);
			const crouch = duck - peek - found;
			kid.x =
				pot -
				(1 - duck) * (163 + 39 * wide) -
				peek * (89 + 3 * wide) -
				found * 150;
			kid.y = 32 + 13 * crouch;
			kid.size = 0.68;
			run({
				p: kid,
				phase: 2 * duck - 1.3 * found,
				energy: sin(PI * duck) + 0.65 * sin(PI * found),
				direction: 1,
			});
			kid.stretch += 0.07 * peek - 0.16 * crouch;
			kid.look -= 2 * ease(t, 0.37, 0.46);
			kid.tilt -= 0.27 * peek + 0.18 * found;
			kid.mouth = found ? "laugh" : "smile";
			left.x = -pot - 21 - 29 * wide;
			right.x = left.x + 121 + 46 * wide;
			left.size = 0.9;
			right.size = 0.82;
			left.y = -51 - 47 * close;
			right.y = -65 - 64 * close;
			for (const p of [left, right]) {
				const seek = ease(t, 0.39 + p.id * 0.04, 0.46 + p.id * 0.04);
				const turn = ease(t, 0.56 + p.id * 0.06, 0.7 + p.id * 0.06);
				p.look = -0.9 + 1.85 * turn;
				p.eyes = seek;
				p.tilt = -0.14 * seek + 0.33 * turn;
				p.stretch += 0.095 * pulse(t, 0.86, 0.09);
				p.mouth = t > 0.68 && t < 0.91 ? "oh" : "smile";
			}
			zoom =
				0.9 +
				0.12 * wide +
				(0.055 + 0.125 * wide) * ease(t, 0.24, 0.73) -
				0.07 * found;
			follow = -(0.15 + 0.23 * wide) * pot * ease(t, 0.26, 0.73) + 21 * found;
			pan = -0.3 * follow;
			rise = 13 * wide * ease(t, 0.23, 0.68);
			break;
		}
		case "stack": {
			kid.size = 0.72;
			const join = ease(t, 0, 0.34);
			const lift = part(t, 0.32, 0.76);
			const land = pulse(t, 0.785, 0.067);
			const sway = 0.085 * sin(23 * (t - 0.74)) * arc(t, 0.74, 1);
			for (const p of [left, right]) {
				const direction = p.id ? -1 : 1;
				p.x = -direction * mix(spread + 22, 83, join);
				p.y = -12;
				p.size = 0.98;
				run({ p, phase: join, energy: sin(PI * join), direction });
				p.stretch = 1 - 0.16 * land;
				p.tilt += sway;
				p.mouth = land > 0.3 ? "oh" : "smile";
				p.up = -0.35 + 1.2 * ease(t, 0.32, 0.48);
			}
			kid.x = -29 * (1 - lift) + sway * 100;
			// Raise the landing plane with the arc. The feet unfold onto the two seats.
			const seat = left.y - 156 * left.size * left.stretch;
			kid.y = mix(stackStart, seat, 1 - (1 - lift) ** 2);
			kid.air = 72 * arc(t, 0.32, 0.76);
			kid.stretch =
				1 -
				0.26 * pulse(t, 0.257, 0.094) +
				0.14 * pulse(t, 0.35, 0.07) -
				0.15 * land;
			kid.tilt = 0.25 * sin(TAU * lift) + 2 * sway;
			kid.mouth = t >= 0.76 ? "laugh" : "oh";
			kid.up = 0.6 - ease(t, 0.4, 0.72);
			zoom =
				1.12 +
				0.18 * join -
				(0.42 - 0.33 * close) * ease(t, 0.31, 0.6) +
				0.131 * ease(t, 0.73, 1);
			rise = 14 * ease(t, 0.31, 0.55) + 5 * land;
			break;
		}
		case "dance": {
			const beat = t * 3;
			const dancing = ease(t, 0, 0.09) * (1 - ease(t, 0.88, 1));
			for (const p of group) {
				const step = beat - p.id * 0.16;
				const cycle = 1 + step - Math.floor(1 + step);
				const bounce = arc(cycle, 0.18, 0.95) * dancing;
				p.gait = PI * step;
				p.stride = 0.65 * bounce;
				p.air = bounce * (p === kid ? 61 : 33);
				p.tilt = (p === right ? -1 : 1) * 0.26 * sin(PI * step) * dancing;
				p.stretch = 1 - 0.135 * pulse(cycle, 0.1, 0.1) + 0.05 * bounce;
				p.x += 13 * sin(PI * step) * dancing;
				p.mouth = "laugh";
				p.eyes = 1 - ease(bounce, 0.64, 0.91);
			}
			zoom = 0.94 + 0.155 * wide + 0.04 * sin(beat * TAU);
			rise = wide * 13;
			follow = 13 * cos(t * TAU);
			pan = -1.6 * follow;
			break;
		}
		case "home": {
			const rest = ease(t, 0.09, 0.79);
			for (const p of group) {
				const settle = ease(t, 0.22 + p.id * 0.1, 0.76 + p.id * 0.085);
				if (p !== kid) {
					const direction = p.id ? -1 : 1;
					p.x = -direction * mix(spread + 20, 85, rest);
					run({ p, phase: rest, energy: 0.52 * sin(PI * rest), direction });
					p.tilt += direction * 0.06 * settle;
					p.y -= 21 * wide;
				} else {
					p.tilt = -0.18 * settle;
					p.y -= 30 * close * settle;
				}
				p.eyes = 1 - ease(settle, 0.6, 0.84);
				p.mouth = settle > 0.57 ? "sleep" : p === kid ? "oh" : "smile";
				p.stretch += 0.029 * sin(9 * t + p.id) - settle * 0.09;
			}
			zoom = 0.89 + (0.29 + 0.16 * wide) * ease(t, 0, 1);
			follow = 28 * (1 - rest);
			break;
		}
	}
	// Raise the framing slightly in tall shots, where the family stands in depth.
	rise -= 31 * close;
	return { group, zoom, pan, rise, follow, pot, stackStart, ground: h * 0.787 };
}

function lemonPot({ c, t }: Stage) {
	oval(c, "#842e4380", -19, 3, 97, 14);
	const rustle = arc(t, 0.3, 0.53) - arc(t, 0.8, 1);
	for (let i = 0; i < 9; i++) {
		const side = i < 5 ? 1 : -1;
		const x =
			side * (26 + ((i * 37) % 90)) +
			6 * sin(7 * t + i) +
			11 * rustle * sin(60 * t + i);
		const y = -193 - ((i * 51) % 95);
		curve(c, "#265d4b", 5, 0, -130, 0.75 * x, y + 5, x, y);
		leaf(
			c,
			x * 0.75,
			y + 13,
			side * (42 - i),
			-39,
			i % 2 ? "#387c51" : "#30654c",
		);
		leaf(c, x * 0.52, y + 37, side * 67, -13, i % 2 ? "#93ad47" : "#529346");
		if (i % 3 === 1) {
			oval(c, "#ec8f23", x, y + 20, 15, 20, side * 0.4);
			oval(c, "#ffe559", x + 3, y + 16, 12, 16, side * 0.4);
		}
	}
	c.beginPath();
	c.moveTo(-92, -129);
	c.bezierCurveTo(-107, -32, -72, 3, -45, 1);
	c.lineTo(48, 1);
	c.bezierCurveTo(90, -7, 104, -79, 92, -129);
	fill(c, wash(c, -116, 0, "#e68148", "#9e4132"), "#843e37");
	polygon(c, "#a84834", -93, -125, -65, -123, -50, -3, -72, -13, -89, -52);
	c.fillStyle = "#a24636";
	c.fillRect(-104, -148, 208, 31);
	c.fillStyle = "#ffae61";
	c.fillRect(-104, -147, 208, 19);
	curve(c, "#ffdc93", 4, -89, -98, 0, -83, 91, -98);
	curve(c, "#ffdc93", 4, -86, -62, 0, -47, 86, -62);
	for (let i = -3; i <= 3; i++) {
		const x = 25 * i;
		const y = -72 - i * i * 0.59;
		polygon(c, "#ffdb8a", x, y - 12, x + 10, y, x, y + 12, x - 10, y);
	}
}

// Pass a close branch on the way into the square. It recedes into the corner
// faster than the houses as the camera pushes towards the family.
function foreground({ c, w, h, zoom, t }: Stage) {
	const size = mix(0.69, 1, part(w, 560, 1000));
	c.save();
	c.translate(w + (zoom - 0.95) * 192 * size, h + 6);
	c.scale(-size, size);
	c.rotate(0.022 * sin(7 * t));
	curve(c, "#264b48", 11, -25, 18, 51, -95, 125, -65);
	leaf(c, 32, -30, -16, -102, "#165256");
	leaf(c, 63, -61, 56, -65, "#237869");
	leaf(c, 72, -59, 55, -51, "#4e9e65");
	leaf(c, 108, -69, 89, -3, "#296a55");
	oval(c, "#d98028", 130, -35, 24, 32, 0.45);
	oval(c, "#ffcd41", 134, -41, 21, 26, 0.45);
	oval(c, "#fff487", 142, -54, 4, 7, 0.52);
	leaf(c, 56, -6, 64, -66, "#185955");
	leaf(c, 13, -35, 64, -43, "#337e5d");
	leaf(c, 21, 14, 84, -41, "#123f4c");
	leaf(c, 97, 12, 90, -42, "#164a50");
	c.restore();
}

function windowFrame({ c, w, h, edge, t }: Stage) {
	const inset = w * 0.085;
	const arch = ({ margin, paint }: { margin: number; paint: Paint }) => {
		c.beginPath();
		c.moveTo(0, 0);
		c.lineTo(0, edge);
		c.lineTo(margin, edge);
		c.lineTo(margin, edge * 0.66);
		c.bezierCurveTo(
			margin,
			0.02 * h,
			w - margin,
			0.02 * h,
			w - margin,
			edge * 0.66,
		);
		c.lineTo(w - margin, edge);
		c.lineTo(w, edge);
		c.lineTo(w, 0);
		c.fillStyle = paint;
		c.fill();
	};
	arch({ margin: inset, paint: "#e98951" });
	arch({ margin: inset - 5, paint: "#542941" });
	arch({ margin: inset - 27, paint: wash(c, 0, edge, "#562b49", "#be6048") });
	c.fillStyle = "#6e364b";
	c.fillRect(inset, edge * 0.83, w - 2 * inset, 9);
	for (const side of [0, 1]) {
		const x = side ? w - inset : inset;
		c.fillStyle = "#63324a";
		c.fillRect(x, edge * 0.6, 3, edge * 0.38);
		const y = edge * 0.59;
		polygon(c, "#592b44", x - 18, y - 16, x, y - 30, x + 18, y - 16);
		polygon(
			c,
			"#ffb248",
			x - 14,
			y - 16,
			x + 14,
			y - 16,
			x + 11,
			y + 13,
			x - 11,
			y + 13,
		);
		oval(c, "#fff1a1", x, y + 2, 8, 13);
		c.fillStyle = "#4f2842";
		c.fillRect(x - 14, y + 12, 28, 6);
		glow(c, x, y, 90 + 7 * sin(16 * t + side), "#ffd8668c");
	}
}

function festival({ c, w, h, t, pan, moonlit }: Stage) {
	const start = (moonlit ? 0.325 : 0.26) * h;
	const sag = h * 0.112;
	curve(c, "#783754", 2, -24, start, w / 2, start + sag * 2, w + 24, start);
	for (let i = 0; i < 13; i++) {
		const u = (i + 0.5) / 13 - pan / (2 * w);
		const x = -24 + (w + 48) * u;
		const y = start + 4 * sag * u * (1 - u);
		const dx = 4 * sin(t * 6 + i * 0.42);
		oval(c, "#783754", x, y + 3, 4, 5);
		oval(c, "#fff09440", x + dx, y + 12, 15, 15);
		if (moonlit) {
			oval(c, "#ffd577", x + dx, y + 12, 7, 7);
			oval(c, "#fff5cf", x + dx, y + 10, 4, 4);
		} else oval(c, "#fff5ae", x + dx, y + 12, 6, 8, -dx / 10);
	}
}

function shadow({ c, p, cast }: Character) {
	c.save();
	c.translate(p.x, p.y);
	c.scale(p.size, p.size);
	const height = p.air / p.size;
	// The projected shadow travels left as a character rises. The contact shadow stays put.
	c.globalAlpha *= 0.23 * (1 - min(0.74, height / 250));
	const x = -53 - height * 0.4;
	const foot = cast === "cups" ? 54 : 72;
	c.beginPath();
	c.ellipse(x, -23, 79, 15, 0, 0, TAU);
	c.moveTo(x - 76, -20);
	c.lineTo(x + 78, -24);
	c.lineTo(foot - 3, 0);
	c.lineTo(-foot + 7, 0);
	c.fillStyle = "#692e42";
	c.fill();
	c.globalAlpha *= 1.22 * (1 - min(1, height / 90));
	oval(c, "#5a2334", 0, -4, foot, 10);
	c.restore();
}

/** A continuous, opaque shot. The upper quarter is left clear for the editor's titles. */
// eslint-disable-next-line opencut/prefer-object-params -- Shared episode renderer signature.
export function drawScene(
	ctx: Canvas,
	width: number,
	height: number,
	cast: Cast,
	action: Action,
	t: number,
	speech?: { actor: number; openness: number },
	moonlit = false,
): void {
	if (!(width > 0 && height > 0)) return;
	t = Number.isFinite(t) ? max(0, min(1, t)) : 0;
	const scale = min(width / 560, height / 562.5);
	const w = width / scale;
	const h = height / scale;
	const shot = { w, h, action, t };
	const { group, zoom, pan, rise, follow, pot, stackStart, ground } =
		direct(shot);
	if (speech) {
		const speaker = group.find(p => p.id === speech.actor);
		if (speaker) speaker.speech = speech.openness;
	}
	const edge = ground - h * 0.155 * zoom + rise;
	const stage = { ...shot, c: ctx, edge, pan, rise, zoom, moonlit };
	ctx.save();
	try {
		ctx.scale(scale, scale);
		ctx.beginPath();
		ctx.rect(0, 0, w, h);
		ctx.clip();
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		harbor(stage);
		if (action === "home") windowFrame(stage);
		if (action === "dance") festival(stage);
		floor(stage);
		if (action === "race") raceTrack(stage);
		ctx.save();
		ctx.translate(w / 2 + follow, ground + rise);
		ctx.scale(zoom, zoom);
		for (const p of group) {
			if (action === "stack" && p.id === 2) {
				ctx.save();
				ctx.globalAlpha *= 1 - ease(t, 0.32, 0.45);
				shadow({ c: ctx, p: { ...p, y: stackStart }, cast });
				ctx.restore();
			} else shadow({ c: ctx, p, cast });
		}
		for (const p of group) {
			if (action === "stack" && p.id === 2 && t > 0.65) {
				ctx.save();
				ctx.globalAlpha *= ease(t, 0.65, 0.76);
				for (const d of [-1, 1])
					oval(ctx, "#58253966", p.x + d * 40, p.y - 4, 24, 8);
				ctx.restore();
			}
			actor({ c: ctx, p, cast, t: action === "home" ? t * 0.35 : t });
		}
		if (action === "hide") {
			ctx.translate(pot, 65);
			ctx.scale(mix(0.95, 1, part(w, 560, 1000)), 1);
			lemonPot(stage);
		}
		ctx.restore();
		if (action === "gather" || action === "stack") foreground(stage);
		if (!moonlit && (action === "home" || action === "dance")) {
			const tint =
				action === "home"
					? wash(ctx, edge, h, "#41144900", "#41144966")
					: wash(ctx, edge, h, "#ff985215", "#6a224d36");
			ctx.fillStyle = tint;
			ctx.fillRect(0, 0, w, h);
		}
	} finally {
		ctx.restore();
	}
}
