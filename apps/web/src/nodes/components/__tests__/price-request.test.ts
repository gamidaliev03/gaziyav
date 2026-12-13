import { expect, test } from "bun:test";
import { requestPrice } from "../price-request";

test("a board that's been closed cannot publish an estimate", async () => {
	const results: (number | null)[] = [];
	const receive = (price: number | null) => results.push(price);
	const closed = requestPrice(async () => 7, receive, 1);
	closed();
	await new Promise<void>((done) => {
		const cancel = requestPrice(async () => {
			cancel();
			done();
			return 9;
		}, receive, 0);
	});
	await Promise.resolve();
	expect(results).toEqual([]);
});

test("a failed, throwing or stalled estimate offers retry and discards late prices", async () => {
	const results: (number | null)[] = [];
	const check = (get: () => Promise<number>) => new Promise<void>((done) => {
		requestPrice(get, (price) => {
			results.push(price);
			done();
		}, 0, 10);
	});
	await check(() => { throw new Error("engine offline"); });
	await check(() => Promise.reject(new Error("provider offline")));
	let delayed!: (price: number) => void;
	await check(() => new Promise<number>((resolve) => { delayed = resolve; }));
	await check(async () => 0);
	delayed(22);
	await Promise.resolve();
	expect(results).toEqual([null, null, null, 0]);
});
