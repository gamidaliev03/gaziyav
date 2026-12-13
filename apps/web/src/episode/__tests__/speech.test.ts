import { describe, expect, test } from "bun:test";
import { speechWav } from "../../web/local/tts-wav";
import { planEpisode, suggestedRoles } from "../plan";
import { actor, lineFile, mouthAt, reading, takeFor } from "../speech";

describe("Cartoon dialogue", () => {
	test("the stool story uses both voices and a pitched child's voice", () => {
		const film = planEpisode("семейство табуреток", true);
		const roles = suggestedRoles(film);
		expect(roles).toHaveLength(film.scenes.length);
		expect(roles.map(role => actor[role])).toEqual([2, 0, 2, 2, 1, 2, 2]);
		expect(roles.slice(0, 5).map(role => reading[role])).toEqual(["bright", 1, "bright", "bright", 0]);
		roles[0] = "mom";
		expect(suggestedRoles(film)[0]).toBe("kid");
	});
	test("custom dialogue has as many roles as shots", () => {
		const film = planEpisode("семейство котят", true);
		film.title = "Другая история";
		film.scenes = film.scenes.slice(0, 3);
		expect(suggestedRoles(film)).toHaveLength(3);
	});
	test("PCM energy is quiet before and after the line, including a partial last window", async () => {
		const pcm = new Float32Array(24001);
		pcm.fill(0.6, 8000, 16000);
		const { energy, role } = await takeFor(speechWav([pcm]), "dad");
		expect(energy.length).toBe(31);
		expect(role).toBe("dad");
		expect(mouthAt(energy, -1)).toBe(0);
		expect(mouthAt(energy, 0.5)).toBe(1);
		expect(mouthAt(energy, 0.9)).toBe(0);
		expect(mouthAt(energy, 10)).toBe(0);
		expect(mouthAt(energy, 0.5)).toBe(1);
		expect(mouthAt(energy, 9.5 / 30)).toBeCloseTo(0.5);
		expect(mouthAt(undefined, 1)).toBeUndefined();
		expect(mouthAt("///", 0)).toBe(0);
	});
	test("safe and distinct media labels even when a line has no letters", () => {
		expect(lineFile(0, "/../Мам, у нас мышь!")).toBe("01 Мам, у нас мышь.wav");
		expect(lineFile(1, "?!")).toBe("02 Voice.wav");
		expect(lineFile(2, "Я".repeat(44))).toHaveLength(47);
	});
});
