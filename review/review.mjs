import { fingerprint, pack, unpack, timecode } from "./core.mjs";

const $ = id => document.getElementById(id);
const video = document.querySelector("video");
const input = $("text");
const progress = document.querySelector("progress");
const params = new URLSearchParams(location.search);
let ru = (params.get("lang") || navigator.language).toLowerCase().startsWith("ru");
const tr = (r, e) => ru ? r : e;
const english = {
	review: "Review", editor: "Editor ↗", eyebrow: "For creators and clients",
	headline: "Which part needs work?",
	intro: "Open the video you received. Pause at the right moment and describe the change. Send back just your notes.",
	pick: "Open a video", sample: "Try a sample", sampleNote: "Leave just the sound of the water here.",
	stop: "Cancel", back: "Back to video", compare: "Compare versions", at: "At", clear: "Clear",
	empty: "Start a note to pause playback.", read: "Open notes", copy: "Copy list",
	share: "Send the downloaded JSON and this page link to the editor. They’ll need the same video file. Save your notes before closing this tab.",
	local: "Your video is processed on this device. It is never uploaded.",
};
const words = Array.from(document.querySelectorAll("[data-word]"), el => [el, el.textContent]);
function localize() {
	document.documentElement.lang = tr("ru", "en");
	document.title = tr("Согласование", "Review") + " · Gaziyav";
	for (const [el, original] of words) el.textContent = tr(original, english[el.dataset.word]);
	$("language").textContent = tr("EN", "RU");
	$("home").href = tr("../ru/", "../?lang=en");
	$("editor").href = "../editor/?start&lang=" + document.documentElement.lang;
	$("compare").title = tr("Открыть второе видео на той же отметке", "Open a second video at this timecode");
	$("versions").setAttribute("aria-label", tr("Сравнить на той же отметке", "Compare at the same timecode"));
	input.placeholder = tr("Что здесь изменить?", "What needs changing here?");
}
localize();

const message = text => { $("status").textContent = text; };
const nameOf = item => item.name ?? tr("Пример", "Sample");
const code = item => item.key.slice(3, 11);
const encode = item => pack(item.key, item.duration, item.notes);
const draftKey = item => "gz:review:" + item.key;
let active, other, cancel, revision = 0;
let pendingMs = null;
const current = () => pendingMs ?? Math.min(active.duration, Math.round(video.currentTime * 1000));
const unsaved = item => item && (item.dirty || item.draft.trim());
function beforeLeave(event) {
	event.preventDefault();
	event.returnValue = true;
}
function guardExit() {
	if (unsaved(active) || unsaved(other)) window.addEventListener("beforeunload", beforeLeave);
	else window.removeEventListener("beforeunload", beforeLeave);
}
function mayReplace(item) {
	if (!unsaved(item)) return true;
	const name = other ? item.letter + " · " + nameOf(item) : nameOf(item);
	return confirm(tr("Закрыть «" + name + "»? Есть несохранённые замечания.", "Close “" + name + "”? You have unsaved notes."));
}
function keep() {
	guardExit();
	const { draft, pin, dirty } = active;
	try {
		sessionStorage.setItem(draftKey(active), JSON.stringify({ data: encode(active), draft, pin, dirty }));
	} catch {
		message(tr("Скачайте замечания до закрытия страницы.", "Download the notes before leaving this page."));
	}
}
function restore(item) {
	try {
		const saved = JSON.parse(sessionStorage.getItem(draftKey(item)));
		if (!saved) return;
		item.notes = unpack(saved.data, item.key, item.duration);
		item.dirty = !!saved.dirty;
		if (typeof saved.draft === "string" && Number.isInteger(saved.pin) && saved.pin >= 0 && saved.pin <= item.duration) {
			item.draft = saved.draft.slice(0, 500);
			item.pin = saved.pin;
		}
	} catch { /* The in-memory versions also work without sessionStorage. */ }
}
function updateClock() {
	const ms = current();
	$("clock").textContent = timecode(ms);
	$("pin").textContent = timecode(active.pin ?? ms);
}
function update() {
	const { notes } = active;
	const total = notes.length;
	$("count").textContent = total ? "· " + notes.filter(n => n.done).length + " / " + total : "";
	$("empty").hidden = total > 0;
	$("save").disabled = $("copy").disabled = !total;
	$("reset").hidden = !input.value;
	$("submit").disabled = input.disabled || !input.value.trim() || total >= 200;
	if (total >= 200) message(tr("Лимит страницы — 200 заметок. Скачайте список.", "Limit reached. Download your 200 notes."));
	updateClock();
}
function render() {
	const { notes } = active;
	notes.sort((a,b) => a.ms - b.ms);
	const list = $("list");
	list.replaceChildren();
	for (const note of notes) {
		const row = document.createElement("li");
		const jump = document.createElement("button");
		const stamp = document.createElement("time");
		stamp.textContent = timecode(note.ms);
		jump.append(stamp, document.createTextNode(note.text));
		jump.dir = "auto";
		jump.onclick = () => {
			video.pause();
			if (pendingMs != null) pendingMs = note.ms;
			if (video.readyState) video.currentTime = note.ms / 1000;
			updateClock();
			if (video.getBoundingClientRect().bottom < 100) video.scrollIntoView({ block: "center" });
		};
		const label = document.createElement("label");
		const done = document.createElement("input");
		done.type = "checkbox";
		done.checked = note.done;
		done.setAttribute("aria-label", tr("Готово", "Resolved") + " · " + stamp.textContent + " · " + note.text.slice(0,72));
		done.onchange = () => {
			note.done = done.checked;
			active.dirty = true;
			message("");
			keep();
			update();
		};
		label.append(done);
		row.append(jump, label);
		list.append(row);
	}
	update();
}

function showVersions() {
	const suffix = other ? " " + active.letter : "";
	$("versions").hidden = $("close").hidden = !other;
	$("compare").hidden = $("clip").hidden = !!other;
	$("clip").textContent = nameOf(active);
	$("clip").title = nameOf(active);
	$("switch").textContent = other ? tr("Заменить", "Replace") + suffix : tr("Сменить видео", "Change video");
	$("close").textContent = tr("Закрыть", "Close") + suffix;
	$("notes").textContent = tr("Замечания", "Notes") + suffix;
	$("submit").textContent = other ? tr("Добавить ·", "Add to") + suffix : tr("Добавить", "Add note");
	$("save").textContent = tr("Скачать замечания", "Download notes") + suffix;
	video.setAttribute("aria-label", (other ? active.letter + " · " : "") + nameOf(active));
	if (!other) return;
	for (const item of [active, other]) {
		const button = $(item.letter);
		button.setAttribute("aria-pressed", String(item === active));
		button.querySelector("bdi").textContent = button.title = nameOf(item);
		button.querySelector("small").textContent = timecode(item.duration).split(".")[0] + " · " + code(item);
	}
}

// If B ends before the chosen point in A, keep that point for the return trip.
let beyondEnd = null;
function comparisonPoint() {
	const ms = current();
	return ms === active.duration && beyondEnd != null ? beyondEnd : ms;
}
function showLimit() {
	$("notice").textContent = beyondEnd == null ? "" : tr(
		"Версия " + active.letter + " короче. Показан конец.",
		"Version " + active.letter + " is shorter. Showing the end.",
	);
}
function show(item, peer, ms) {
	revision++;
	video.pause();
	active = item;
	other = peer;
	beyondEnd = peer && ms > item.duration ? ms : null;
	showLimit();
	pendingMs = Math.min(ms, item.duration);
	$("frame").textContent = tr("Открываем кадр…", "Opening frame…");
	$("frame").hidden = false;
	input.disabled = true;
	video.src = item.url;
	video.load();
	message("");
	input.value = item.draft;
	$("list").scrollTop = 0;
	showVersions();
	render();
	guardExit();
}
function select(letter) {
	if (other?.letter !== letter || cancel) return;
	show(other, active, comparisonPoint());
	$(letter).focus({ preventScroll: true });
}
for (const letter of ["A", "B"]) $(letter).onclick = () => select(letter);
$("versions").onkeydown = event => {
	if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
	event.preventDefault();
	select(other.letter);
};
// Reattaching a paused video can stall later seeks in WebKit. Keep one player
// mounted and carry the requested time across rapid switches until its frame is ready.
video.onloadedmetadata = () => {
	if (video.currentSrc !== active?.url || !pendingMs) return;
	video.currentTime = pendingMs / 1000;
};
video.onloadeddata = video.onseeked = video.ontimeupdate = video.onpause = () => {
	if (video.currentSrc !== active?.url || video.readyState < 2 || video.seeking) return;
	if (pendingMs != null) {
		pendingMs = null;
		$("frame").hidden = true;
		input.disabled = false;
		update();
	}
	if (beyondEnd != null && current() < active.duration) {
		beyondEnd = null;
		$("notice").textContent = "";
	}
	updateClock();
};
video.onerror = () => {
	if (video.currentSrc !== active?.url) return;
	$("frame").hidden = false;
	$("frame").textContent = tr("Кадр недоступен. Откройте видео заново.", "Frame unavailable. Reopen the video.");
};

// Verify the incoming file without disturbing the visible frame or either review.
function firstFrame(url, signal) {
	const probe = document.createElement("video");
	return new Promise((resolve, reject) => {
		const close = () => {
			probe.onloadeddata = probe.onerror = null;
			signal.removeEventListener("abort", failure);
		};
		const failure = () => { close(); reject(new Error("video")); };
		probe.onloadeddata = () => {
			if (!Number.isFinite(probe.duration) || probe.duration <= 0 || !probe.videoWidth) return failure();
			close();
			resolve(Math.round(probe.duration * 1000));
		};
		probe.onerror = failure;
		signal.addEventListener("abort", failure, { once: true });
		probe.playsInline = true;
		probe.preload = "auto";
		probe.src = url;
	}).finally(() => {
		probe.removeAttribute("src");
		probe.load();
	});
}
function intro(visible) {
	$("intro").hidden = !visible;
	$("desk").hidden = visible;
	$("back").hidden = !active;
	$("error").textContent = "";
}
async function openFile(file, action) {
	if (cancel) return;
	const controller = new AbortController();
	cancel = controller;
	const { signal } = controller;
	revision++;
	video.pause();
	const at = active && comparisonPoint();
	const adding = action === "compare";
	let item, error = "";
	let focus = active && !adding ? $("switch") : $(action);
	$("intro").hidden = $("desk").hidden = $("language").disabled = true;
	$("busy").hidden = false;
	progress.removeAttribute("value");
	$("phase").textContent = tr("Открываем видео…", "Opening video…");
	$("stop").focus();
	try {
		if (!file) {
			const response = await fetch("../hero-coast.mp4", { signal });
			if (!response.ok) throw new Error("sample");
			file = await response.blob();
		}
		signal.throwIfAborted();
		item = {
			letter: adding ? (active.letter === "A" ? "B" : "A") : active?.letter ?? "A",
			url: URL.createObjectURL(file), name: file.name,
			notes: [], dirty: false, draft: "", pin: null,
		};
		item.duration = await firstFrame(item.url, signal);
		$("phase").textContent = tr("Проверяем версию видео на устройстве…", "Checking the video version on this device…");
		item.key = await fingerprint(file, signal, fraction => { progress.value = fraction; });
		signal.throwIfAborted();
		const duplicate = [active, other].find(version => version?.key === item.key);
		if (duplicate) {
			const label = other ? " " + duplicate.letter : "";
			error = tr("Версия" + label + " уже открыта. Выберите другой файл.", "Version" + label + " is already open. Choose a different file.");
			return;
		}
		if (!adding && !mayReplace(active)) return;
		restore(item);
		const replaced = adding ? null : active;
		const peer = adding ? active : other;
		show(item, peer, peer ? at : item.pin ?? 0);
		if (replaced) URL.revokeObjectURL(replaced.url);
		focus = peer ? $(item.letter) : video;
	} catch {
		if (!signal.aborted) error = tr("Не удалось открыть ролик. Попробуйте MP4 с видео H.264 в браузере с поддержкой HTTPS.", "Couldn’t open the video. Try an H.264 MP4 in a browser with HTTPS support.");
	} finally {
		if (item && item !== active) URL.revokeObjectURL(item.url);
		cancel = null;
		$("busy").hidden = true;
		$("language").disabled = false;
		intro(!active);
		if (error) $(active ? "notice" : "error").textContent = error;
		focus.focus();
	}
}
let source = "pick";
function choose(action) {
	video.pause();
	source = action;
	$("movie").click();
}
$("movie").onchange = event => {
	const file = event.target.files[0];
	event.target.value = "";
	if (file) openFile(file, source);
};
$("movie").oncancel = () => $(source).focus();
$("pick").onclick = () => choose("pick");
$("sample").onclick = () => openFile(null, "sample");
$("compare").onclick = () => choose("compare");
$("switch").onclick = () => {
	if (other) return choose("switch");
	video.pause();
	revision++;
	source = "pick";
	intro(true);
	$("pick").focus();
};
$("back").onclick = () => {
	intro(false);
	$("switch").focus();
};
$("close").onclick = () => {
	if (!mayReplace(active)) return $("close").focus();
	const removed = active;
	show(other, null, comparisonPoint());
	URL.revokeObjectURL(removed.url);
	$("compare").focus();
};
$("stop").onclick = () => cancel?.abort();
document.addEventListener("keydown", event => {
	if (event.key !== "Escape") return;
	if (cancel) cancel.abort();
	else if (!$("intro").hidden && active) $("back").click();
});
$("language").onclick = () => {
	ru = !ru;
	history.replaceState(null, "", "?lang=" + tr("ru", "en"));
	localize();
	$("error").textContent = "";
	message("");
	if (active) {
		showLimit();
		showVersions();
		render();
	}
};

input.onfocus = () => {
	video.pause();
	updateClock();
};
input.oninput = () => {
	active.draft = input.value;
	if (!input.value) active.pin = null;
	else if (active.pin == null) { video.pause(); active.pin = current(); }
	update();
	keep();
};
input.onkeydown = e => {
	if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.isComposing) {
		e.preventDefault();
		$("add").requestSubmit();
	}
};
function reset() {
	input.value = active.draft = "";
	active.pin = null;
	update();
	keep();
}
$("reset").onclick = () => { reset(); input.focus(); };
$("add").onsubmit = e => {
	e.preventDefault();
	const { pin, notes } = active;
	if (input.disabled || !input.value.trim() || notes.length >= 200) return;
	const fromButton = document.activeElement === $("submit");
	const note = { ms: pin ?? current(), text: input.value.trim(), done: false };
	notes.push(note);
	active.dirty = true;
	message("");
	reset();
	render();
	const list = $("list");
	const row = list.children[notes.indexOf(note)];
	list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
	if (fromButton) row.querySelector("button").focus({ preventScroll: true });
};
$("save").onclick = () => {
	const object = URL.createObjectURL(new Blob([encode(active)], { type: "application/json" }));
	const a = document.createElement("a");
	a.href = object;
	a.download = "Gaziyav-" + (other ? active.letter + "-" : "") + code(active) + ".json";
	a.click();
	setTimeout(() => URL.revokeObjectURL(object), 15000);
	active.dirty = false;
	keep();
	message(tr("В файл входят только добавленные заметки и отметки о выполнении.", "Only submitted notes and their status are included."));
};
$("read").onclick = () => $("feedback").click();
$("feedback").onchange = async event => {
	const file = event.target.files[0];
	event.target.value = "";
	if (!file) return;
	const target = ++revision;
	try {
		if (file.size > 1048576) throw new Error("invalid");
		const text = await file.text();
		if (target !== revision) return;
		const imported = unpack(text, active.key, active.duration);
		if (active.notes.length && !confirm(tr("Заменить текущий список списком из файла?", "Replace your current list with the one in the file?"))) return;
		active.notes = imported;
		active.dirty = false;
		message(tr("Версия совпала. Нажмите на заметку, чтобы перейти к кадру.", "Version matched. Select a note to jump to its frame."));
		render();
		keep();
	} catch (err) {
		if (target !== revision) return;
		message(err.message === "mismatch" ? tr("Это замечания к другой версии видео. Список сохранён.", "These notes belong to a different video version. Your list is unchanged.") : tr("Не удалось прочитать список. Выберите JSON из Gaziyav.", "Choose a JSON file exported from Gaziyav Review."));
	}
	$("status").focus();
};
$("copy").onclick = async () => {
	const target = ++revision;
	const heading = other ? active.letter + " · " + code(active) + "\n" : "";
	const lines = heading + active.notes.map(n => `${n.done ? "[x]" : "[ ]"} ${timecode(n.ms)}  ${n.text}`).join("\n");
	try {
		await navigator.clipboard.writeText(lines);
		if (target === revision) message(tr("Список с таймкодами скопирован.", "Timecoded notes copied."));
	} catch {
		if (target !== revision) return;
		message(lines);
		const range = document.createRange();
		range.selectNodeContents($("status"));
		getSelection()?.removeAllRanges();
		getSelection()?.addRange(range);
	}
};
