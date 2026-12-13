// The bundled chat is a separate Lexical page shared by Claude and Codex.
// Offer editable starters through its plain-text paste path. No clipboard read,
// provider call, keystroke simulation or access to the editor's project data.
(() => {
	const root = document.getElementById("of-chat");
	if (!root) return;
	const prompts = {
		ru: [
			["Рилс", "Собери динамичный вертикальный ролик 9:16 до 15 секунд из выбранных материалов. Если выделения нет, используй медиапул этого проекта. Начни с самого выразительного кадра и проверь кадрирование на склейках. Сохрани существующий монтаж. Только мои материалы, без платных операций."],
			["Речь", "Сократи затянутые паузы и повторы в выбранной записи. Не обрезай слова и естественные вдохи. Сохрани синхронность титров и звука. Проверь стыки. Используй только локальные инструменты."],
			["В ритм", "Собери клип из выбранных кадров под музыку из проекта. Найди сильные доли и смени план в акцентах. Сохрани мой монтаж и проверь последний кадр. Без платных операций."],
			["Проверка", "Проверь готовность ролика к публикации. Посмотри начало, переходы и финал, проверь уровни звука, читаемость титров и края кадра. Назови три самые важные правки с таймкодами. Ничего не изменяй и не публикуй."],
		],
		en: [
			["Reel", "Make a fast 9:16 reel up to 15 seconds long from selected media, or this project's Media if nothing is selected. Open with the strongest shot and check framing across cuts. Keep the existing edit. Only use my material and no paid tools."],
			["Speech", "Tighten long pauses and retakes in the selected recording. Keep words and natural breaths intact. Preserve caption and audio sync. Check joins. Use only local tools."],
			["To the beat", "Cut selected shots to music already in this project. Find the downbeats and change shots on accents. Keep my existing edit and check the ending. No paid tools."],
			["Review", "Check the opening, joins and final frame, sound levels, title readability and safe margins for publishing. Suggest the three most important fixes with timestamps. Make no changes and do not post."],
		],
	};
	let editor;
	let strip;
	let language;
	const sync = () => {
		if (!editor?.isConnected || !strip?.isConnected) return;
		strip.hidden = !editor.isContentEditable || Boolean(editor.textContent.trim()) || Boolean(editor.querySelector("[data-pill-kind]"));
	};
	const contents = new MutationObserver(sync);
	function offer(text) {
		const target = editor;
		if (!target?.isConnected || strip.hidden || !target.isContentEditable || target.textContent.trim()) return;
		target.focus();
		const selection = window.getSelection();
		if (!selection || !target.contains(selection.anchorNode)) {
			const range = document.createRange();
			range.selectNodeContents(target);
			range.collapse(false);
			selection?.removeAllRanges();
			selection?.addRange(range);
		}
		const data = new DataTransfer();
		data.setData("text/plain", text);
		target.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
	}
	function mount() {
		const lang = document.documentElement.lang === "ru" ? "ru" : "en";
		if (editor?.isConnected && strip?.isConnected && lang === language) return;
		const next = root.querySelector("[data-composer-cards] [data-prompt-shell] [data-prompt-editor]");
		if (!next || next === editor && lang === language && strip?.isConnected) return;
		contents.disconnect();
		strip?.remove();
		editor = next;
		language = lang;
		strip = document.createElement("div");
		strip.className = "gz-briefs";
		strip.setAttribute("role", "group");
		strip.setAttribute("aria-label", lang === "ru" ? "Подставить задание в чат" : "Draft an editing brief");
		for (const [label, text] of prompts[lang]) {
			const button = document.createElement("button");
			button.type = "button";
			button.title = text;
			button.textContent = label;
			button.addEventListener("click", () => offer(text));
			strip.append(button);
		}
		editor.closest("[data-prompt-shell]").before(strip);
		contents.observe(editor, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["contenteditable"] });
		sync();
	}
	// Reattach if the native page changes conversation, account or UI language.
	const host = new MutationObserver(mount);
	host.observe(root, { childList: true, subtree: true });
	host.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
	mount();
})();
