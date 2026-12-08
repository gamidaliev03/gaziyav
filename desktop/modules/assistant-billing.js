"use strict";

function isBillingRejection(error) {
	const code = String(error?.code ?? "").toLowerCase();
	if (code === "billing" || code === "payment_required" || code === "402" || error?.status === 402) return true;
	const message = String(error?.message ?? error ?? "");
	return /can(?:not|'t) use your (?:Claude |ChatGPT )?subscription|payment is past due|payment required|credit balance is too low/i.test(message);
}

function billingMessage(agent, ru) {
	const name = agent === "codex" ? "ChatGPT" : "Claude";
	return ru
		? `${name} отклонил запрос из-за состояния подписки. Проверьте оплату или выберите другого ассистента под полем чата.`
		: `${name} rejected the request because of a billing issue. Check your subscription or choose the other assistant below the message box.`;
}

module.exports = { isBillingRejection, billingMessage };
