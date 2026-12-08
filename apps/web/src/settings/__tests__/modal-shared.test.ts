import { expect, test } from "bun:test";
import { DEFAULT_MODAL_DAILY_LIMIT, MODAL_TOKEN_ID_KEY, MODAL_TOKEN_SECRET_KEY, modalSpendView, parseModalDailyLimit } from "../modal-shared";

test("Modal uses two separate secure-value ids", () => {
	expect(MODAL_TOKEN_ID_KEY).toBe("modal-token-id");
	expect(MODAL_TOKEN_SECRET_KEY).toBe("modal-token-secret");
	expect(MODAL_TOKEN_ID_KEY).not.toBe(MODAL_TOKEN_SECRET_KEY);
});

test("the daily cap is finite, non-negative and rounded to cents", () => {
	expect(DEFAULT_MODAL_DAILY_LIMIT).toBe(0.8);
	expect(parseModalDailyLimit(0)).toBe(0);
	expect(parseModalDailyLimit("0.00")).toBe(0);
	expect(parseModalDailyLimit("0.805")).toBe(0.81);
	expect(parseModalDailyLimit("1.239")).toBe(1.24);
	for (const value of ["", "abc", "-1", -0.01, "0.004", "1e-324", Number.POSITIVE_INFINITY, Number.NaN, null, undefined]) {
		expect(parseModalDailyLimit(value)).toBeNull();
	}
});

test("Modal spend reads today's statistic and never invents a zero", () => {
	expect(modalSpendView({ today: { spent_today_usd: 0.125 }, daily_cap_usd: 2 }, 0.8)).toEqual({ spent: 0.125, limit: 2 });
	expect(modalSpendView({ daily: { dailySpentUsd: 0.04, dailyLimitUsd: 1.5 } }, 0.8)).toEqual({ spent: 0.04, limit: 1.5 });
	expect(modalSpendView({ total_usd: 20 }, 0.8)).toEqual({ spent: null, limit: 0.8 });
	expect(modalSpendView(null, 0.8)).toEqual({ spent: null, limit: 0.8 });
});
