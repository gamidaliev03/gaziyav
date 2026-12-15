// One 24px grid for the small controls on the launch page and in the viewer.
const paths = {
	video: "M4 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM16 10l6-4v12l-6-4",
	image: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-6 5 6M8 7h.1",
	audio: "M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4",
	edit: "M3 6h18M3 18h18M7 3v6m10 6v6M3 12h5m8 0h5M12 10v4",
	next: "M4 12h16m-7-7 7 7-7 7",
	back: "M20 12H4m7-7-7 7 7 7",
	close: "m6 6 12 12M18 6 6 18",
	plus: "M12 4v16M4 12h16",
	down: "m6 9 6 6 6-6",
	save: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
	play: "M7 4v16l12-8Z",
	repeat: "M4 10a8 8 0 1 1 1 7M4 4v6h6",
	frame: "M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M9 9h6v6H9Z",
	camera: "M3 7h4l2-3h6l2 3h4v13H3ZM15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z",
	layers: "m12 3-10 5 10 5 10-5Z M2 12l10 5 10-5M2 16l10 5 10-5",
	key: "M14 4a5 5 0 1 1-1 9l-3 3H7v3H4v-4l6-6a5 5 0 0 1 4-5ZM16 8h.2",
	checked: "m4 12 5 5L20 6",
	up: "M12 19V5m-6 6 6-6 6 6",
};
export function Mark({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
	return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
