import { expect, test } from "bun:test";
import { type ServicesState, useServices } from "../services-store";

const state = (pick: string): ServicesState => ({
	keyRows: [], jobs: [], project: { projectId: "fixture", picks: { image: pick } }, live: {},
});

test("late settings reads cannot overwrite a newly saved model or clear a newer request", async () => {
	const original = globalThis.fetch;
	const previousState = useServices.getState();
	const replies: Array<(value: Response) => void> = [];
	try {
		globalThis.fetch = ((..._args: Parameters<typeof fetch>) => new Promise<Response>((resolve) => replies.push(resolve))) as unknown as typeof fetch;
		const stale = useServices.getState().load();
		useServices.getState().set(state("chosen"));
		const next = useServices.getState().load();
		expect(replies.length).toBe(2);
		replies[0](Response.json(state("old")));
		expect((await stale)?.project?.picks.image).toBe("chosen");
		expect(useServices.getState().state?.project?.picks.image).toBe("chosen");
		expect(useServices.getState().load()).toBe(next);
		replies[1](Response.json(state("confirmed")));
		expect((await next)?.project?.picks.image).toBe("confirmed");
	} finally {
		globalThis.fetch = original;
		useServices.setState(previousState, true);
	}
});
