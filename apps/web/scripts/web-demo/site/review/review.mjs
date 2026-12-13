import { fingerprint, pack, unpack, timecode } from "./core.mjs";

const $ = id => document.getElementById(id);
const video = document.querySelector("video");
const progress = document.querySelector("progress");
const params = new URLSearchParams(location.search);
const ru = (params.get("lang") || navigator.language).toLowerCase().startsWith("ru");
const tr = (r, e) => ru ? r : e;
const english = {
	review: "Review", editor: "Editor ↗", eyebrow: "For creators and clients",
	headline: "Which part needs work?",
	intro: "Open the video you received. Pause at the right moment and describe the change. Send back just your notes.",
	pick: "Open a video", sample: "Try a sample", sampleNote: "Leave just the sound of the water here.",
	stop: "Cancel", switch: "Change video", notes: "Notes", at: "At", add: "Add note", clear: "Clear",
	empty: "Start a note to pause playback.", save: "Download notes", read: "Open notes", copy: "Copy list",
	share: "Send the downloaded JSON and this page link to the editor. They’ll need the same video file. Save your notes before closing this tab.",
	local: "Your video is processed on this device. It is never uploaded.",
};
if (!ru) {
	document.documentElement.lang = "en";
	for (const el of document.querySelectorAll("[data-word]")) el.textContent = english[el.dataset.word];
	$("language").textContent = "RU";
} else {
	$("home").href = "../ru/";
	document.title = "Согласование · Gaziyav";
}
const input = $("text");
input.placeholder = tr("Что здесь изменить?", "What needs changing here?");
const message = text => { $("status").textContent = text; };
let cancel, url, key, duration, pin = null, notes = [], dirty = false;
const current = () => Math.min(duration, Math.round(video.currentTime * 1000));
const draftKey = () => "gz:review:" + key;
const encode = () => pack(key, duration, notes);
const keep = () => {
	if (!key) return;
	try {
		sessionStorage.setItem(draftKey(), JSON.stringify({ data: encode(), draft: input.value, pin, dirty }));
	} catch {
		message(tr("Скачайте замечания до закрытия страницы.", "Download the notes before leaving this page."));
	}
};
function restore() {
	try {
		const saved = JSON.parse(sessionStorage.getItem(draftKey()));
		if (!saved) return;
		notes = unpack(saved.data, key, duration);
		dirty = !!saved.dirty;
		if (typeof saved.draft === "string" && Number.isInteger(saved.pin) && saved.pin >= 0 && saved.pin <= duration) {
			input.value = saved.draft.slice(0, 500);
			pin = saved.pin;
			video.currentTime = pin / 1000;
		}
	} catch { /* A private session may not have storage. */ }
}
function updateClock() {
	if (!key) return;
	const ms = current();
	$("clock").textContent = timecode(ms);
	$("pin").textContent = timecode(pin ?? ms);
}
function update() {
	const total = notes.length;
	$("count").textContent = total ? "· " + notes.filter(n => n.done).length + " / " + total : "";
	$("empty").hidden = total > 0;
	$("save").disabled = $("copy").disabled = !total;
	$("reset").hidden = !input.value;
	$("submit").disabled = !input.value.trim() || total >= 200;
	if (total >= 200) message(tr("Лимит страницы — 200 заметок. Скачайте список.", "Limit reached. Download your 200 notes."));
	updateClock();
}
function render() {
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
			video.currentTime = note.ms / 1000;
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
			dirty = true;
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
function clearVideo() {
	video.pause();
	video.removeAttribute("src");
	video.load();
	if (url) URL.revokeObjectURL(url);
	url = key = null;
	notes = [];
	input.value = "";
	pin = null;
	dirty = false;
	$("clip").textContent = "";
	$("list").replaceChildren();
	$("desk").hidden = $("busy").hidden = true;
	$("intro").hidden = false;
}
function loadVideo(file, signal) {
	return new Promise((resolve, reject) => {
		const close = () => {
			video.onloadedmetadata = video.onerror = null;
			signal.removeEventListener("abort", failure);
		};
		const failure = () => { close(); reject(new Error("video")); };
		video.onloadedmetadata = () => {
			if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) return failure();
			close();
			resolve(Math.round(video.duration * 1000));
		};
		video.onerror = failure;
		signal.addEventListener("abort", failure);
		url = URL.createObjectURL(file);
		video.src = url;
	});
}
async function openFile(file) {
	if (cancel) return;
	const controller = new AbortController();
	cancel = controller;
	const { signal } = controller;
	message("");
	$("intro").hidden = true;
	$("busy").hidden = false;
	progress.removeAttribute("value");
	$("phase").textContent = tr("Открываем видео…", "Opening video…");
	try {
		const sample = !file;
		if (sample) {
			const response = await fetch("../h3-sample.mp4", { signal });
			if (!response.ok) throw new Error("sample");
			file = await response.blob();
		}
		duration = await loadVideo(file, signal);
		$("phase").textContent = tr("Проверяем версию видео на устройстве…", "Checking the video version on this device…");
		key = await fingerprint(file, signal, fraction => { progress.value = fraction; });
		if (signal.aborted) throw new Error("cancel");
		$("clip").textContent = sample ? tr("Пример", "Sample") : file.name;
		restore();
		$("busy").hidden = true;
		$("desk").hidden = false;
		render();
		video.focus({ preventScroll: true });
	} catch {
		clearVideo();
		if (!signal.aborted) message(tr("Не удалось открыть ролик. Попробуйте MP4 с видео H.264 в браузере с поддержкой HTTPS.", "Couldn’t open the video. Try an H.264 MP4 in a browser with HTTPS support."));
	} finally { cancel = null; }
}
function pick(id, handler) {
	$(id).onchange = event => {
		const file = event.target.files[0];
		event.target.value = "";
		if (file) handler(file);
	};
}
pick("movie", openFile);
$("pick").onclick = () => $("movie").click();
$("sample").onclick = () => openFile();
$("stop").onclick = () => cancel?.abort();
const mayLeave = () => !(dirty || input.value.trim()) || confirm(tr("Список останется только в этой вкладке. Продолжить без скачивания?", "The list stays in this tab only. Continue without downloading?"));
$("switch").onclick = () => {
	if (!mayLeave()) return;
	keep();
	clearVideo();
	message("");
	$("pick").focus();
};
$("language").onclick = () => {
	if (key && !mayLeave()) return;
	keep();
	location.search = "?lang=" + (ru ? "en" : "ru");
};
for (const event of ["timeupdate", "pause", "seeked"]) video.addEventListener(event, updateClock);
input.onfocus = () => {
	video.pause();
	updateClock();
};
input.oninput = () => {
	if (!input.value) pin = null;
	else if (pin == null) { video.pause(); pin = current(); }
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
	input.value = "";
	pin = null;
	update();
	keep();
}
$("reset").onclick = reset;
$("add").onsubmit = e => {
	e.preventDefault();
	if (!input.value.trim() || notes.length >= 200 || !key) return;
	const note = { ms: pin ?? current(), text: input.value.trim(), done: false };
	notes.push(note);
	dirty = true;
	message("");
	reset();
	render();
	const list = $("list");
	const row = list.children[notes.indexOf(note)];
	list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
};
$("save").onclick = () => {
	const object = URL.createObjectURL(new Blob([encode()], { type: "application/json" }));
	const a = document.createElement("a");
	a.href = object;
	a.download = "Gaziyav-" + key.slice(3,11) + ".json";
	a.click();
	setTimeout(() => URL.revokeObjectURL(object), 15000);
	dirty = false;
	keep();
	message(tr("В файл входят только добавленные заметки и отметки о выполнении.", "Only submitted notes and their status are included."));
};
$("read").onclick = () => $("feedback").click();
pick("feedback", async file => {
	const target = key;
	try {
		if (file.size > 1048576) throw new Error("invalid");
		const text = await file.text();
		if (target !== key) return;
		const imported = unpack(text, key, duration);
		if (notes.length && !confirm(tr("Заменить текущий список списком из файла?", "Replace your current list with the one in the file?"))) return;
		notes = imported;
		dirty = false;
		message(tr("Версия совпала. Нажмите на заметку, чтобы перейти к кадру.", "Version matched. Select a note to jump to its frame."));
		render();
		keep();
	} catch (err) {
		message(err.message === "mismatch" ? tr("Это замечания к другой версии видео. Список сохранён.", "These notes belong to a different video version. Your list is unchanged.") : tr("Не удалось прочитать список. Выберите JSON из Gaziyav.", "Choose a JSON file exported from Gaziyav Review."));
	}
	$("status").focus();
});
$("copy").onclick = async () => {
	const lines = notes.map(n => `${n.done ? "[x]" : "[ ]"} ${timecode(n.ms)}  ${n.text}`).join("\n");
	try {
		await navigator.clipboard.writeText(lines);
		message(tr("Список с таймкодами скопирован.", "Timecoded notes copied."));
	} catch {
		message(lines);
		const range = document.createRange();
		range.selectNodeContents($("status"));
		getSelection()?.removeAllRanges();
		getSelection()?.addRange(range);
	}
};
