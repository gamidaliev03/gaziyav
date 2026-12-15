// These choices are directions in the prompt. They are never passed as imaginary model parameters.
export const moves = {
	auto: ["Follow the scene", ""],
	still: ["Locked off", "Locked-off camera. The frame stays completely still while the subject moves."],
	in: ["Push in", "The camera slowly dollies forward, keeping the subject in focus. Subtle foreground parallax."],
	out: ["Pull back", "The camera tracks backwards, gradually revealing the surroundings."],
	orbit: ["Orbit", "The camera arcs smoothly around the subject from left to right, maintaining distance and eye level."],
	track: ["Tracking", "The camera travels beside the moving subject, matching its pace, background moving past in parallax."],
	rise: ["Crane up", "The camera rises above the subject and tilts down to reveal the entire scene."],
	handheld: ["Handheld", "Handheld documentary camera with restrained natural movement, following the action."],
} as const;
export const lenses = {
	auto: ["Natural", ""],
	wide: ["18 mm", "18mm wide-angle lens, deep focus and a strong sense of space."],
	normal: ["35 mm", "35mm lens, natural perspective and subtle depth of field."],
	portrait: ["85 mm", "85mm portrait lens, shallow depth of field with a softly blurred background."],
	macro: ["Macro", "Extreme macro close-up, detailed texture and a narrow plane of focus."],
} as const;

export type Move = keyof typeof moves;
export type Lens = keyof typeof lenses;
export function direct(prompt: string, move: Move, lens: Lens): string {
	return prompt.trim() ? [prompt.trim(), moves[move][1], lenses[lens][1]].filter(Boolean).join("\n") : "";
}
