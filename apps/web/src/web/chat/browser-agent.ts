// Browser AI Editor Agent: powers the floating "ИИ-монтажёр" chat via WaveSpeed LLM (wavespeed-ai/any-llm)
// with Gaziyav's built-in editing skills and real direct execution against EditorCore via src/mcp/run.ts.
import { EditorCore } from "@/core";
import { readOnlyCall, runMcp, watchHistory } from "@/mcp/run";
import { browserWaveProvider } from "@/web/lipsync/adapter";
import { readBrowserLlm } from "@/web/lipsync/key";
import type { ChatMessage, ToolTrace } from "./store";

let historyWatched = false;
function ensureHistoryWatch() {
	if (historyWatched) return;
	historyWatched = true;
	try {
		watchHistory();
	} catch {}
}

/** Distilled Gaziyav built-in editing skills & browser tool manual (matches desktop Claude/Codex skills). */
const SYSTEM_PROMPT = `Ты — встроенный ИИ-монтажёр видеоредактора Gaziyav. Ты работаешь прямо с открытым проектом пользователя на таймлайне.

ПРАВИЛА И НАВЫКИ МОНТАЖА GAZIYAV:
1. Делай правки сразу инструментами, не задавай лишних вопросов и не пересказывай, как сделать руками, если можешь сделать сам.
2. Отвечай на языке пользователя (русский или английский), кратко, ясно, по делу. В конце коротко перечисли, что изменено, и напомни, что ⌘Z отменяет правку.
3. Ремесло монтажа:
   - Держи клипы одного типа на своей дорожке. Главная дорожка (main) не имеет пустот; свободные слои клади на track:"new" или по времени at.
   - Для динамики используй: camera (push_in, pull_out, punch_in, ken_burns, pan_left/right, shake), keyframes (scale/position/opacity/volume), переходы (transition:*), фильтры (filter:*), эффекты (effect:*), автоцвет (auto_color), скорость (speed), звуки (sound:whoosh/pop/riser) и музыку (music:*).
   - Для титров и анимации используй find_content {kind:"text"} / place {item:"text:<style>", text:"...", at, duration} или edit {ops:[{op:"add_text", ...}, {op:"set", id:"$1", params:{"anim.in":"...", "anim.out":"...", color:"...", fontSize:...}}]}.
   - Приглушение музыки под голос: mix_track или edit set {id:"music", params:{volume:"-=6"}} / duckUnderVoice.
   - Генерация через WaveSpeed (generate): сначала библиотека (бесплатно), и только если пользователь просит сгенерировать картинку/видео/озвучку/липсинк — используй generate.
   - Если пользователь просит сценарий, описание, хук, хештеги или промпт для ИИ-видео/картинки — напиши сильный, живой, готовый текст без воды.

ДОСТУПНЫЕ ИНСТРУМЕНТЫ (выполняются прямо на открытом проекте):
- get_project: {"since"?: number, "id"?: string, "detail"?: boolean, "media"?: "new"|"all"} — прочитать проект, клипы, дорожки, выделение и медиа.
- find_content: {"kind": "transition"|"effect"|"filter"|"text"|"caption"|"template"|"music"|"sound"|"voice", "query"?: string} — поиск по библиотеке.
- place: {"item"?: string, "media"?: string, "text"?: string, "at"?: number, "duration"?: number, "on"?: string, "fields"?: object, "track"?: string, "items"?: array} — добавить титр, переход, фильтр, эффект, звук, музыку или клип.
- edit: {"ops": [{op, ...}]} — пакет операций на таймлайне (каждая отменяется по ⌘Z). Поддерживаемые op:
  place, camera ({id, move:"push_in"|"pull_out"|"pan_left"|"pan_right"|"tilt_up"|"tilt_down"|"ken_burns"|"shake"|"punch_in", amount?, from?, to?}),
  add_media, add_text ({text, at?, duration?, fontSize?, color?}), add_text_style, add_sound,
  split ({time, ids?}), trim ({id, start?, end?, closeGap?}), move ({id, start?, track?}), delete ({ids, closeGap?}), duplicate ({ids}), reorder ({id, index}), cut_out ({ranges:[{from,to}]}),
  set ({id|ids, params: {volume, opacity, blendMode, content, color, fontSize, "transform.scaleX", "transform.scaleY", "transform.positionX", "transform.positionY", "transform.rotate", "anim.in", "anim.out", "anim.loop", "fx.*", "shadow.*", duckUnderVoice}}),
  mix_track ({track, control:"gainDb"|"pan"|"muted"|"solo", value}),
  keyframes ({id, key, points:[{time, value}], interpolation?:"linear"|"ease"}),
  speed ({id, rate?, keepPitch?}), freeze_frame ({id, at?}), reverse ({id}),
  add_transition, add_effect, set_effect ({id, effect, params?, remove?}), apply_filter, auto_color ({id}),
  beat_markers ({id}), make_vertical ({ids?, aspect?}), add_generator ({name, start?}), playhead ({time}), action ({name, ids?}).
  Таргеты id: ID клипа или слова "selected", "playhead", "music", "voice", "captions", "clip 1", "clip 2", "last clip". Ссылки "$1", "$prev". Относительные значения: "+=3", "-=4", "*=1.2".
- generate: {"kind":"image"|"video"|"voice"|"lipsync", "prompt"?, "text"?, "id"?, "mode"?, "duration"?, "aspect"?, "speaker"?, "start"?, "place"?:true} — запустить генерацию через подключённый WaveSpeed.
- price_plan: {"kind"?: "image"|"video"|"voice"|"lipsync", "mode"?, "query"?} — посмотреть модели и цены WaveSpeed.
- scenes: {"action":"list"|"rename"|"split"|"move"|"merge"|"delete"|"duplicate", ...} — работа со сценами.
- project: {"action":"rename"|"settings"|"notes", "name"?, "aspect"?, "fps"?, "resolution"?, "notes"?} — настройки текущего проекта.
- undo: {"steps"?: number, "redo"?: boolean} — отменить/повторить свои правки.

ФОРМАТ ВЫЗОВА ИНСТРУМЕНТОВ:
Если тебе нужно выполнить один или несколько инструментов, верни СТРОГО JSON (можно внутри блока \`\`\`json ... \`\`\`):
{"tools":[{"tool":"find_content","args":{"kind":"text","query":"bold"}},{"tool":"place","args":{"text":"Привет","at":0,"duration":3}}]}
После выполнения ты получишь результаты и сможешь либо вызвать следующие инструменты, либо написать финальный ответ обычным текстом (БЕЗ JSON-обёртки).
Если инструменты не нужны (или всё уже выполнено), отвечай сразу обычным понятным текстом.`;

interface ParsedCall {
	tool: string;
	args: Record<string, unknown>;
}

const ALLOWED_TOOLS = new Set([
	"get_project",
	"find_content",
	"place",
	"edit",
	"generate",
	"price_plan",
	"scenes",
	"project",
	"undo",
]);

function extractToolCalls(raw: string): ParsedCall[] | null {
	const trimmed = raw.trim();
	const candidates: string[] = [];
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	if (fenced?.[1]) candidates.push(fenced[1].trim());
	if (trimmed.startsWith("{") && trimmed.endsWith("}")) candidates.push(trimmed);
	const firstBrace = trimmed.indexOf("{");
	const lastBrace = trimmed.lastIndexOf("}");
	if (firstBrace >= 0 && lastBrace > firstBrace) candidates.push(trimmed.slice(firstBrace, lastBrace + 1));

	for (const candidate of candidates) {
		try {
			const obj = JSON.parse(candidate) as { tool?: unknown; args?: unknown; tools?: unknown };
			const list: ParsedCall[] = [];
			if (Array.isArray(obj.tools)) {
				for (const item of obj.tools) {
					if (item && typeof item === "object" && typeof (item as { tool?: unknown }).tool === "string") {
						const name = String((item as { tool: string }).tool);
						if (ALLOWED_TOOLS.has(name)) {
							const args = (item as { args?: unknown }).args;
							list.push({ tool: name, args: args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {} });
						}
					}
				}
			} else if (typeof obj.tool === "string" && ALLOWED_TOOLS.has(obj.tool)) {
				const args = obj.args;
				list.push({ tool: obj.tool, args: args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {} });
			}
			if (list.length > 0) return list;
		} catch {}
	}
	return null;
}

function summarizeCall(call: ParsedCall): string {
	if (call.tool === "edit" && Array.isArray(call.args.ops)) {
		const ops = (call.args.ops as Array<{ op?: string }>).map((o) => o?.op).filter(Boolean);
		return ops.length ? ops.join(", ") : "edit";
	}
	if (call.tool === "place") {
		return String(call.args.item ?? call.args.text ?? call.args.media ?? "place").slice(0, 40);
	}
	if (call.tool === "find_content") {
		return `${String(call.args.kind ?? "")}${call.args.query ? `: ${String(call.args.query)}` : ""}`;
	}
	if (call.tool === "generate") {
		return `${String(call.args.kind ?? "ai")}${call.args.prompt ? `: ${String(call.args.prompt).slice(0, 28)}` : ""}`;
	}
	return call.tool;
}

export async function runBrowserChatTurn({
	history,
	userText,
	lang,
	signal,
	onStatus,
	onTrace,
}: {
	history: ChatMessage[];
	userText: string;
	lang: "ru" | "en";
	signal: AbortSignal;
	onStatus: (text: string) => void;
	onTrace: (trace: ToolTrace) => void;
}): Promise<{ reply: string; traces: ToolTrace[]; mutated: boolean }> {
	ensureHistoryWatch();
	const provider = browserWaveProvider();
	const model = readBrowserLlm();
	const agentTools = await import("@/agent/tools");

	// Read fresh live project context before calling the LLM so it sees every clip, track, playhead & selection immediately.
	onStatus(lang === "ru" ? "Читаю таймлайн…" : "Reading timeline…");
	let projectSnapshot = "";
	try {
		const snap = await runMcp("get_project", {}, { page: "editor", agent: agentTools, signal });
		projectSnapshot = snap.content.slice(0, 5000);
	} catch (error) {
		projectSnapshot = `(Project unavailable: ${(error as Error)?.message ?? "none"})`;
	}

	const transcript: string[] = [];
	const recent = history.slice(-10);
	for (const msg of recent) {
		transcript.push(`${msg.role === "user" ? "USER" : "ASSISTANT"}:\n${msg.content}`);
	}
	transcript.push(`CURRENT OPEN PROJECT STATE:\n${projectSnapshot}`);
	transcript.push(`USER:\n${userText}`);

	const traces: ToolTrace[] = [];
	let mutated = false;

	for (let step = 0; step < 6; step++) {
		if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
		onStatus(
			step === 0
				? lang === "ru"
					? "Думаю…"
					: "Thinking…"
				: lang === "ru"
					? `Шаг ${step + 1}…`
					: `Step ${step + 1}…`,
		);
		const answer = await provider.llm({
			model,
			system: SYSTEM_PROMPT,
			prompt: transcript.join("\n\n---\n\n"),
			temperature: 0.35,
			maxTokens: 3200,
			signal,
		});
		if (!answer) {
			return {
				reply: lang === "ru" ? "Модель вернула пустой ответ. Попробуйте переформулировать запрос." : "The model returned an empty answer. Please try again.",
				traces,
				mutated,
			};
		}

		const calls = extractToolCalls(answer);
		if (!calls) {
			return { reply: answer, traces, mutated };
		}

		transcript.push(`ASSISTANT (tool call):\n${answer}`);
		const results: string[] = [];
		for (const call of calls) {
			if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
			const summary = summarizeCall(call);
			onStatus(lang === "ru" ? `Выполняю: ${summary}…` : `Running: ${summary}…`);
			try {
				const res = await runMcp(call.tool, call.args, { page: "editor", agent: agentTools, signal });
				if (res.ok && !readOnlyCall(call.tool, call.args)) mutated = true;
				const trace: ToolTrace = {
					tool: call.tool,
					summary,
					ok: res.ok,
					output: res.content.slice(0, 1200),
				};
				traces.push(trace);
				onTrace(trace);
				results.push(`[${call.tool} ${res.ok ? "OK" : "ERROR"}]:\n${res.content.slice(0, 2500)}`);
			} catch (error) {
				const msg = (error as Error)?.message || String(error);
				const trace: ToolTrace = { tool: call.tool, summary, ok: false, output: msg };
				traces.push(trace);
				onTrace(trace);
				results.push(`[${call.tool} ERROR]: ${msg}`);
			}
		}
		transcript.push(`TOOL RESULTS:\n${results.join("\n\n")}\n\nПродолжай: если нужны ещё правки — верни JSON с tools; если всё готово — напиши короткий итоговый ответ пользователю обычным текстом.`);
	}

	return {
		reply: lang === "ru" ? "Правки применены на таймлайне. Проверьте результат — ⌘Z отменит последний шаг." : "Edits applied to the timeline. Review the result — press ⌘Z to undo.",
		traces,
		mutated,
	};
}

export function undoLastBrowserChatEdit(): boolean {
	try {
		const core = EditorCore.peekInstance();
		if (!core || !core.command.canUndo()) return false;
		core.command.undo();
		return true;
	} catch {
		return false;
	}
}
