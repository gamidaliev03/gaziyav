"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { getMedia, quote, resultUrl, submit, type Quote, type WaveTask } from "./wave-api";

const titles = { image: "Z-Image Turbo · 1024 × 1024", video: "Wan 2.2 · 5 s · 832 × 480", wavevoice: "Qwen3 TTS", lipsync: "Sync Lipsync 2" };

export function WavePanel({ task, ru, text, accept, lock }: {
	task: WaveTask; ru: boolean; text: string; accept: (file: File) => void; lock: (busy: boolean) => void;
}) {
	const say = (a: string, b: string) => ru ? a : b;
	const secret = useRef<HTMLInputElement>(null);
	const running = useRef<AbortController | null>(null);
	const [offer, setOffer] = useState<Quote>();
	const [video, setVideo] = useState<File>();
	const [audio, setAudio] = useState<File>();
	const [voice, setVoice] = useState("Vivian");
	const [stage, status] = useState("");
	const [issue, warn] = useState("");
	const [url, link] = useState("");
	const [job, remember] = useState("");
	const [entered, enable] = useState(false);
	const [uncertain, hold] = useState(false);
	const busy = !!stage;
	const lip = task === "lipsync";
	const caution = say("Проверьте историю WaveSpeed перед повтором. Задача могла быть оплачена.", "Check WaveSpeed history before trying again. You may already have been charged.");
	useLayoutEffect(() => {
		return () => { running.current?.abort(); running.current = null; lock(false); };
	}, [lock]);
	useLayoutEffect(() => { setOffer(undefined); warn(""); }, [text, voice, video, audio]);

	function stop() {
		running.current?.abort();
		running.current = null;
		status(""); lock(false);
		warn(say("Остановлено только ожидание. Проверьте историю WaveSpeed.", "Only waiting stopped. Check your WaveSpeed history."));
	}

	async function run() {
		const key = secret.current?.value.trim();
		if (!key || running.current || uncertain && !job) return;
		const controller = new AbortController();
		const { signal } = controller;
		running.current = controller;
		lock(true);
		warn("");
		let submitted = !!job;
		try {
			if (!offer && !job) {
				status(say("Узнаём цену…", "Checking price…"));
				const price = await quote(task, text, voice, video && audio ? [video, audio] : [], key, signal);
				if (!signal.aborted) setOffer(price);
				return;
			}
			status(say("Ждём результат WaveSpeed…", "Waiting for WaveSpeed…"));
			let id = job;
			if (offer && !id) {
				submitted = true;
				hold(true);
				setOffer(undefined);
				id = await submit(offer, key, signal);
				signal.throwIfAborted();
				remember(id);
			}
			for (let i = 0; i < 180; i++) {
				signal.throwIfAborted();
				const output = await resultUrl(id, key, signal);
				signal.throwIfAborted();
				if (output) {
					link(output);
					status(say("Получаем файл…", "Getting the file…"));
					const file = await getMedia(output, task, signal);
					signal.throwIfAborted();
					accept(file);
					return;
				}
				await new Promise(resolve => setTimeout(resolve, 3000));
			}
			throw Error("wait");
		} catch (e) {
			if (signal.aborted) return;
			const code = e instanceof Error ? e.message : "";
			warn(code === "key" ? say("Проверьте ключ WaveSpeed.", "Check your WaveSpeed key.") :
				code === "balance" ? say("Недостаточно средств WaveSpeed.", "Insufficient WaveSpeed balance.") :
				code === "files" ? say("Выберите видео и звук до 50 МБ каждый.", "Choose video and audio, up to 50 MB each.") :
				submitted ? caution : say("Не удалось узнать цену. Генерация не запущена.", "No quote available. Generation did not start."));
		} finally {
			if (running.current === controller) {
				running.current = null;
				status(""); lock(false);
			}
		}
	}
	return <div className="gz-create" data-wave="">
		<strong>{titles[task]}</strong>
		{lip && <>{(["video", "audio"] as const).map(kind => <label key={kind} className="gz-create-pick">
			<bdi>{(kind === "audio" ? audio : video)?.name || (kind === "audio" ? say("Выбрать речь", "Choose audio") : say("Выбрать видео", "Choose video"))}</bdi>
			<input type="file" accept={kind + "/*"} disabled={busy || uncertain} onChange={e => (kind === "audio" ? setAudio : setVideo)(e.target.files?.[0])} />
		</label>)}</>}
		{task === "wavevoice" && <select aria-label={say("Голос","Voice")} value={voice} disabled={busy || uncertain} onChange={e => setVoice(e.target.value)}>
			{["Vivian","Serena","Ryan","Aiden","Dylan","Eric","Sohee","Uncle_Fu","Ono_Anna"].map(v => <option key={v}>{v}</option>)}
		</select>}
		<input data-wave-key="" type="password" autoComplete="off" spellCheck={false} autoCapitalize="none" ref={secret}
			placeholder={say("Ваш ключ WaveSpeed API","Your WaveSpeed API key")} aria-label="WaveSpeed API key" disabled={busy}
			onChange={e => { setOffer(undefined); enable(!!e.target.value.trim()); }} />
		{!uncertain && <p>{lip ? say("При расчёте цены видео и звук отправятся в WaveSpeed. До 50 МБ каждый. Используйте материалы с разрешения участников.", "Quoting sends both files to WaveSpeed. Up to 50 MB each. Get consent from participants.") :
			say("Для расчёта отправим текст в WaveSpeed.", "Pricing sends your text to WaveSpeed.")} {say("Ключ не сохраняется в проекте. Используйте только личное устройство.", "The key stays out of the project. Use a trusted device.")}</p>}
		{busy ? <><p role="status">{stage}</p><progress /><button type="button" onClick={stop}>{say("Перестать ждать","Stop waiting")}</button></> :
			!url && (!uncertain || job) && <button type="button" className="gz-create-main" data-wave-price={!offer && !job ? "" : undefined}
				data-wave-run={offer ? "" : undefined} disabled={!entered || (!job && (lip ? !audio || !video : !text.trim()))} onClick={() => void run()}>
				{job ? say("Проверить без повторной оплаты", "Check again without resubmitting") : offer ?
					say("Запустить за ≈ $", "Generate for ≈ $") + offer.usd : lip ? say("Отправить файлы и узнать цену", "Upload and get price") : say("Узнать цену", "Get price")}
			</button>}
		{issue && <p role="alert">{issue}</p>}
		{job && <p>WaveSpeed · <bdi>{job}</bdi></p>}
		{url && !busy && <a href={url} target="_blank" rel="noreferrer noopener">{say("Скачать и добавить файл вручную", "Download for manual import")} ↗</a>}
		{!busy && <a href="https://wavespeed.ai/accesskey" target="_blank" rel="noreferrer noopener">{say("Ключ WaveSpeed", "WaveSpeed API key")} ↗</a>}
	</div>;
}
