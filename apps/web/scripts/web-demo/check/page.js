const strings = {
	title: ["Проверка субтитров", "Subtitle check"],
	intro: ["Выберите один файл или целый курс. Найдите наложения реплик, повторы и места, где зритель может не успеть прочитать текст.", "Check a file or a whole course for overlaps, repeated captions and lines that may go by too quickly."],
	pick: ["Выбрать SRT или VTT", "Choose SRT or VTT"],
	limit: ["До 50 файлов по 2 МБ, всего до 20 МБ", "Up to 50 files, 2 MB each, 20 MB total"],
	sample: ["Проверить пример", "Try a sample"],
	length: ["Длина видео, если известна", "Video length, if known"],
	limits: ["Как проверяем", "How it works"],
	criteria: ["Ориентиры для чтения — до двух строк по 42 знака и до 20 знаков в секунду. Введите длину одного видео в секундах или в формате ЧЧ:ММ:СС.мс, чтобы найти выход за конец записи. Сверка с речью и вычитка остаются за редактором.", "We flag captions over two lines, 42 characters per line or 20 characters per second. To catch captions beyond the end of one video, enter seconds or HH:MM:SS.mmm. An editor still needs to check spelling and listen for sync."],
	empty: ["Две реплики видны одновременно. В отчёте будет точное время и номер второй реплики.", "Two captions appear together. The report shows the time and number of the second cue."],
	local: ["Файлы остаются на этом устройстве. Подходит для UTF-8, до 20 000 реплик в одном файле.", "Files stay on this device. Use UTF-8 and up to 20,000 cues per file."],
	reading: ["Проверяем", "Checking"],
	validTime: ["Укажите секунды или ЧЧ:ММ:СС.мс. Например, 90,5.", "Enter seconds or HH:MM:SS.mmm, for example 90.5."],
	invalid: ["Проверьте формат, кодировку и таймкоды файла", "Check the file format, encoding and timestamps"],
	overlap: ["Наложение реплик", "Overlapping captions"],
	duplicate: ["Повтор предыдущей реплики", "Repeated caption"],
	outside: ["Выходит за конец видео", "Extends past the end"],
	long: ["Больше двух строк или 42 знаков в строке", "Over two lines or 42 characters per line"],
	fast: ["Больше 20 знаков в секунду", "More than 20 characters per second"],
	overlapHint: ["Оба голоса звучат одновременно?", "Do both speakers talk at once?"],
	duplicateHint: ["Фраза звучит дважды?", "Do you hear the line twice?"],
	outsideHint: ["Сверьте конец реплики с длиной видео.", "Check the cue’s end time against the video length."],
	longHint: ["Разделите реплику или сократите текст.", "Split the cue or shorten the text."],
	fastHint: ["Сократите текст или продлите показ.", "Trim the text or allow more reading time."],
	invalidHint: ["Проверьте UTF-8 и порядок реплик.", "Check UTF-8 encoding and cue order."],
	byOrder: ["по порядку", "in file order"],
	block: ["блок", "block"],
	shortened: ["Реплика №{cue} заканчивается раньше.", "Cue #{cue} now ends earlier."],
	manual: ["Проверить вручную", "Review manually"],
	fixed: ["Исправлено в копии", "Fixed in the copy"],
	remaining: ["Осталось замечаний", "Issues left"],
	note: ["Сокращены только окончания реплик, максимум на 0,25 с. Слова сохранены.", "Only end times changed in the copy, by at most 0.25 seconds. All wording is intact."],
	language: ["EN — переключить на английский", "RU — switch to Russian"],
	file: ["Файл для просмотра", "File to review"], count: ["Реплик", "Cues"], issues: ["Замечаний", "Issues"], clean: ["Замечаний нет", "No warnings"],
	failure: ["Не удалось начать проверку. Откройте файл в другом браузере.", "Could not start the check. Try another browser."],
	report: ["Скачать отчёт", "Save report"], all: ["Общий отчёт", "Combined report"],
	copy: ["Скачать копию", "Save corrected copy"], more: ["Показать ещё", "Show more"], reset: ["Очистить", "Clear"],
};
const id = key => document.getElementById(key);
let en = (new URLSearchParams(location.search).get("lang") || (location.protocol === "file:" ? "ru" : navigator.language)).startsWith("en");
const t = key => strings[key][Number(en)];
const text = (key, value) => { id(key).textContent = value; };
const show = (key, visible) => { id(key).hidden = !visible; };
let files = [], results = [], index = 0, worker, workerUrl, timer, pending = false, message = "", visible = 40;
function translate() {
	document.documentElement.lang = en ? "en" : "ru";
	document.title = "Gaziyav · " + t("title");
	document.querySelectorAll("[data-k]").forEach(el => { el.textContent = t(el.dataset.k); });
	id("picker").setAttribute("aria-label", t("file"));
	id("lang").setAttribute("aria-label", t("language"));
	text("lang", en ? "RU" : "EN");
	render();
}
// The corrected SRT keeps the original block headers. Delivery issues use file order.
function srtNumbers(output) {
	const numbers = [];
	const seen = new Set();
	const repeated = new Set();
	let first = true;
	for (const line of output.split(/\r\n?|\n/)) {
		const value = line.trim();
		if (first && value) {
			const number = /^\d+$/.test(value) ? value : null;
			numbers.push(number);
			if (number && seen.has(number)) repeated.add(number);
			if (number) seen.add(number);
		}
		first = !value;
	}
	return { numbers, repeated };
}
function cueNumber(row, position) {
	if (row.format !== "srt") return position;
	if (row.output && !row.srtNumbers) row.srtNumbers = srtNumbers(row.output);
	const number = row.srtNumbers?.numbers[position - 1];
	if (!number) return position + " " + t("byOrder");
	return row.srtNumbers.repeated.has(number) ? `${number} (${t("block")} ${position})` : number;
}
function locationOf(issue, row) {
	if (!issue.cue) return "—";
	if (issue.kind === "invalid") return "#" + cueNumber(row, issue.cue);
	const ms = issue.atMs;
	const pad = n => String(n).padStart(2,"0");
	return "#" + cueNumber(row, issue.cue) + " · " + pad(Math.floor(ms / 3600000)) + ":" + pad(Math.floor(ms / 60000) % 60) + ":" + pad(Math.floor(ms / 1000) % 60) + "." + String(ms % 1000).padStart(3,"0");
}
function info(row) {
	return t("count") + " " + row.count + " · " + (row.issues.length ? t("issues") + " " + row.issues.length : t("clean"));
}
function copyNote(row) {
	if (!row?.output) return "";
	const fixed = row.issues.reduce((count, issue) => count + (issue.fixed ? 1 : 0), 0);
	return `${t("fixed")} — ${fixed}. ${t("remaining")} — ${row.issues.length - fixed}. ${t("note")}`;
}
function issueHint(issue, row) {
	if (!issue.fixed) return t(issue.kind + "Hint");
	// The overlap is reported on the later cue, but the previous one ends earlier.
	const cue = issue.kind === "overlap" ? issue.cue - 1 : issue.cue;
	return t("shortened").replace("{cue}", cueNumber(row, cue));
}
function render() {
	const ready = results.length && !pending && !message;
	const note = ready ? copyNote(results[index]) : "";
	text("note", note);
	show("note", !!note);
	show("warning", !!message);
	text("warning", message ? t(message) : "");
	id("duration").ariaInvalid = message === "validTime" ? "true" : null;
	if (message === "validTime") id("duration").setAttribute("aria-describedby", "warning");
	else id("duration").removeAttribute("aria-describedby");
	show("empty", !pending && !ready);
	show("result", ready);
	show("reset", files.length || message);
	show("length", files.length <= 1);
	show("progress", pending);
	text("status", pending ? t("reading") + " " + (results.length + 1) + " / " + files.length : "");
	id("progress").max = files.length || 1;
	id("progress").value = results.length;
	if (!ready) {
		id("picker").replaceChildren();
		id("rows").replaceChildren();
		text("name", "");
		text("info", "");
		return;
	}
	const row = results[index];
	show("picker", files.length > 1);
	id("picker").replaceChildren(...results.map((item, i) => new Option((i+1) + ". " + files[i].name + " · " + t("issues") + " " + item.issues.length, String(i), false, i === index)));
	text("name", files[index].name);
	text("info", info(row));
	show("copy", row.output !== null);
	text("report", t(files.length > 1 ? "all" : "report"));
	id("rows").replaceChildren(...row.issues.slice(0, visible).map(issue => {
		const li = document.createElement("li");
		const time = document.createElement("time");
		time.textContent = locationOf(issue, row);
		const where = document.createElement("div");
		where.className = "where";
		const state = document.createElement("small");
		state.textContent = t(issue.fixed ? "fixed" : "manual");
		where.append(time, state);
		const what = document.createElement("div");
		const title = document.createElement("strong");
		title.textContent = t(issue.kind);
		const hint = document.createElement("p");
		hint.textContent = issueHint(issue, row);
		what.append(title, hint);
		li.append(where, what);
		if (issue.fixed) li.className = "fixed";
		return li;
	}));
	show("more", row.issues.length > visible);
}
function release() {
	worker?.terminate();
	worker = null;
	if (workerUrl) URL.revokeObjectURL(workerUrl);
	workerUrl = null;
}
function stop() {
	clearTimeout(timer);
	release();
	pending = false;
	results = [];
	index = 0;
	visible = 40;
	message = "";
}
// file: pages in WebKit cannot launch blob workers. Use the same bundled code
// with a local message channel. Yield between files so Clear remains responsive.
function createRunner() {
	function parser(self) { __WORKER__ }
	if (location.protocol !== "file:" && typeof Worker === "function") {
		workerUrl = URL.createObjectURL(new Blob(["(", parser.toString(), ")(self)"], { type: "text/javascript" }));
		return new Worker(workerUrl);
	}
	let alive = true;
	const endpoint = { postMessage(data) { if (alive) runner.onmessage({ data }); } };
	parser(endpoint);
	const runner = {
		postMessage(data) { setTimeout(() => { if (alive) endpoint.onmessage({ data }); }, 0); },
		terminate() { alive = false; },
	};
	return runner;
}
function start(next, delay = 0) {
	if (files.length && files !== next) id("duration").value = "";
	stop();
	files = next;
	if (!files.length) return render();
	if (files.length > 50 || files.some(f => f.size > 2e6) || files.reduce((n,f) => n + f.size, 0) > 2e7) {
		files = [];
		message = "limit";
		return render();
	}
	let duration;
	const raw = id("duration").value.trim().replace(",", ".");
	if (files.length === 1 && raw) {
		if (/^(?:\d{1,3}:[0-5]\d:[0-5]\d|\d{1,7})(?:\.\d{1,3})?$/.test(raw)) {
			duration = Math.round(1000 * raw.split(":").reduce((sum,n) => 60 * sum + Number(n), 0));
		}
		if (!duration) { message = "validTime"; return render(); }
	}
	pending = true;
	render();
	const origin = document.activeElement;
	timer = setTimeout(() => {
		function fail() { stop(); message = "failure"; render(); }
		try {
			const current = worker = createRunner();
			const read = () => current.postMessage({file: files[results.length], duration});
			current.onerror = () => { if (current === worker) fail(); };
			current.onmessage = ({ data }) => {
				if (current !== worker) return;
				results.push(data);
				if (files.length === results.length) {
					pending = false;
					release();
				} else read();
				render();
				if (!pending && !delay && document.activeElement === origin) {
					if (id("result").getBoundingClientRect().top > innerHeight * .6) id("result").scrollIntoView({ block: "start" });
					id(files.length > 1 ? "picker" : "name").focus();
				}
			};
			read();
		} catch { fail(); }
	}, delay);
}
function save(name, body) {
	const a = document.createElement("a");
	const url = URL.createObjectURL(new Blob([body], {type:"text/plain;charset=utf-8"}));
	a.href = url;
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 30000);
}
id("lang").onclick = () => {
	en = !en;
	translate();
	if (location.protocol === "http:" || location.protocol === "https:") {
		const url = new URL(location.href);
		url.searchParams.set("lang", document.documentElement.lang);
		history.replaceState(history.state, "", url);
	}
};
id("duration").oninput = () => start(files, 240);
id("files").onchange = e => { if (e.target.files.length) start([...e.target.files]); e.target.value = ""; };
id("picker").onchange = e => { index = Number(e.target.value); visible = 40; render(); };
id("more").onclick = () => {
	const offset = visible;
	visible += 40;
	render();
	const first = id("rows").children[offset];
	first.tabIndex = -1;
	first.focus();
};
id("reset").onclick = () => {
	id("duration").value = "";
	start([]);
	id("drop").scrollIntoView({ block: "nearest" });
	id("files").focus();
};
id("sample").onclick = () => {
	id("duration").value = "";
	const words = en ? ["Cut to the pier.", "Let it breathe.", "Let it breathe."] : ["Сначала — причал.", "Оставим паузу.", "Оставим паузу."];
	start([new File(["1\n00:00:00,000 --> 00:00:02,120\n",words[0],"\n\n2\n00:00:02,000 --> 00:00:04,000\n",words[1],"\n\n3\n00:00:05,000 --> 00:00:07,000\n",words[2],"\n"],"Gaziyav.srt")]);
};
id("copy").onclick = () => {
	const row = results[index];
	if (row?.output) save(files[index].name.replace(/\.(srt|vtt)$/i, ".checked." + row.format), row.output);
};
id("report").onclick = () => save("Gaziyav.txt",results.map((row,i) =>
	[files[i].name.replace(/[\r\n\t]/g," "),info(row),...row.issues.map(issue => {
		const fields = [locationOf(issue, row), t(issue.kind), t(issue.fixed ? "fixed" : "manual")];
		if (issue.fixed && row.format === "srt") fields.push(issueHint(issue, row));
		return fields.join(" · ");
	})].join("\n")).join("\n\n"));
document.ondragover = e => { e.preventDefault(); id("drop").classList.add("over"); };
document.ondragleave = () => id("drop").classList.remove("over");
document.ondrop = e => { e.preventDefault(); id("drop").classList.remove("over"); if (e.dataTransfer.files.length) start([...e.dataTransfer.files]); };
translate();
