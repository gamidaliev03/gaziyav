import { expect, spyOn, test } from "bun:test";
import * as posts from "@/share/server/posts";
import * as late from "@/share/server/late-posts";
import { POST } from "../[...path]/route";

test("both posting paths reject unknown privacy before touching the queue and preserve valid choices", async () => {
	const scheduler = spyOn(posts, "startScheduler").mockImplementation(() => {});
	const local = spyOn(posts, "create").mockReturnValue([]);
	const connected = spyOn(late, "createLate").mockReturnValue([]);
	const submit = (data: Record<string, unknown>) => POST(new Request("http://localhost/api/share/post", {
		method: "POST", headers: { Host: "localhost", "X-Studio": "1", "Content-Type": "application/json" }, body: JSON.stringify(data),
	}), { params: Promise.resolve({ path: ["post"] }) });
	try {
		for (const target of [{}, { targets: [] }]) {
			for (const value of ["friends", "", null, false]) {
				const response = await submit({ ...target, privacy: value });
				expect(response.status).toBe(400);
				expect((await response.json()).error).toBe("Choose who can watch this post.");
			}
		}
		expect(scheduler).not.toHaveBeenCalled();
		expect(local).not.toHaveBeenCalled();
		expect(connected).not.toHaveBeenCalled();
		for (const privacy of [undefined, "private", "unlisted", "public"] as const) {
			expect((await submit({ privacy })).status).toBe(200);
			expect(local.mock.lastCall?.[0].privacy).toBe(privacy ?? "public");
			expect((await submit({ privacy, targets: [] })).status).toBe(200);
			expect(connected.mock.lastCall?.[0].privacy).toBe(privacy ?? "public");
		}
	} finally {
		connected.mockRestore();
		local.mockRestore();
		scheduler.mockRestore();
	}
});
