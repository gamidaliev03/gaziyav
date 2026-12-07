// One OpenAI-compatible chat client for every text agent but Claude (OpenAI, Gemini, Grok, DeepSeek, OpenRouter, any
// other address such as LM Studio or Ollama). Media generation and its spend ledger are entirely separate, on Modal.
import type { ActiveAgent } from "./agent-keys";
import { type AttemptBudget, postJson } from "./http";
import { chatBody } from "@/studio/shared/chat-body";

export { chatBody };

export async function compatChat(
	a: ActiveAgent,
	o: { messages: unknown[]; tools?: unknown[]; json?: boolean; maxTokens: number; temperature?: number; thinking?: boolean; timeout?: number; signal?: AbortSignal; budget?: AttemptBudget },
): Promise<{ content: string; tool_calls?: unknown[]; finish?: string }> {
	// A rejected key, "busy" or no internet come back as one clear sentence (http.ts); only a refusal the provider made
	// itself is asked again (an answer that was lost may already have been paid for). Every OpenAI-compatible provider
	// uses its own Bearer credential.
	const r = await postJson(`${a.base}/chat/completions`, a.key ? { Authorization: `Bearer ${a.key}` } : {}, chatBody(a, o), {
		signal: o.signal,
		service: a.name,
		timeout: o.timeout ?? 180,
		retry: "chat",
		...(o.budget ? { budget: o.budget } : {}),
	});
	const choice = r?.choices?.[0];
	return { content: choice?.message?.content ?? "", tool_calls: choice?.message?.tool_calls ?? undefined, finish: choice?.finish_reason };
}
