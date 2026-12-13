// Indices from egnch/tiny-voca-ru/onnx/model.json. Stress runs parallel to the phonemes.
const phones = [
	"<pad>", "<bos>", "<eos>", "<sp>", "<unk>", ",", ".", "?", "!", ";", ":", '"', "'", "(", ")", "—", "…",
	"p", "pʲ", "b", "bʲ", "t", "tʲ", "d", "dʲ", "k", "kʲ", "ɡ", "ɡʲ", "f", "fʲ", "v", "vʲ", "s", "sʲ", "z", "zʲ",
	"ʂ", "ʐ", "ɕ", "x", "xʲ", "ts", "tɕ", "m", "mʲ", "n", "nʲ", "l", "lʲ", "r", "rʲ", "j",
	"a", "o", "e", "i", "u", "ɨ", "ɐ", "ə",
];
const vowels: Record<string, string> = { а: "a", я: "a", о: "o", ё: "o", у: "u", ю: "u", э: "e", е: "e", и: "i", ы: "ɨ" };
const consonants: Record<string, string> = {
	б: "b", в: "v", г: "ɡ", д: "d", ж: "ʐ", з: "z", й: "j", к: "k", л: "l", м: "m", н: "n",
	п: "p", р: "r", с: "s", т: "t", ф: "f", х: "x", ц: "ts", ч: "tɕ", ш: "ʂ", щ: "ɕ",
};
const devoice: Record<string, string> = { б: "п", в: "ф", г: "к", д: "т", ж: "ш", з: "с" };

// Each run stays well below the decoder's 512 tokens / 3000 frames, even with inserted glides.
export function phrases(text: string): string[] {
	const out: string[] = [];
	let part = "";
	for (const token of text.replace(/[«»„“”"'()]/g, " ").replace(/[–—]/g, " — ").replace(/-/g, " ")
		.match(/[а-яё+]+|[.,:;!?…—]+/g) ?? []) {
		if (/^[а-яё+]/.test(token)) {
			if (part.length + token.length > 160) {
				out.push(part + ".");
				part = "";
			}
			part += (part ? " " : "") + token;
		} else if (part) {
			const end = token.match(/[.!?…]/)?.[0];
			if (end) {
				out.push(part + end);
				part = "";
			} else part += token[0];
		}
	}
	if (part) out.push(part + ".");
	return out;
}

export async function phonemes({ text, predict }: { text: string; predict: (word: string) => Promise<number> }) {
	const tokens: number[] = [];
	const stress: number[] = [];
	function emit({ phone, stressed = false }: { phone: string; stressed?: boolean }) {
		const id = phones.indexOf(phone);
		if (id < 0) throw new Error("Не удалось разобрать произношение.");
		tokens.push(id);
		stress.push(Number(stressed));
	}
	emit({ phone: "<bos>" });
	for (const token of text.match(/[а-яё+]+|[^ ]/g) ?? []) {
		if (phones.includes(token)) {
			emit({ phone: token });
			continue;
		}
		if (tokens[tokens.length - 1] >= phones.indexOf("p")) emit({ phone: "<sp>" });
		const written = token.replace("+", "");
		const word = written.replace(/^сегодня/, "севодня").replace(/^что/, "што")
			.replace(/ть?ся$/, "ца").replace(/вств/g, "ств").replace(/лнц/g, "нц").replace(/стн/g, "сн");
		const positions = Array.from(word, (_, i) => i).filter((i) => vowels[word[i]]);
		// Predict on the original spelling. Cluster reduction can move a vowel but preserves its syllable.
		let mark = token.indexOf("+");
		if (mark < 0) mark = written.indexOf("ё");
		if (mark < 0 && positions.length > 1) mark = await predict(written);
		const syllable = mark < 0 ? 0 : written.slice(0, mark).match(/[аеёиоуыэюя]/g)?.length ?? 0;
		const accent = positions[syllable];

		for (let i = 0; i < word.length; i++) {
			const c = word[i];
			const prev = word[i - 1] ?? "";
			const next = word[i + 1] ?? "";
			if (c === "ь" || c === "ъ") continue;
			if (consonants[c]) {
				const quiet = (!next && word !== "в") || (next === "ь" && i + 2 === word.length) || /[пткфсшхцчщ]/.test(next);
				const phone = consonants[quiet ? devoice[c] ?? c : c];
				emit({ phone: /[еёиюяь]/.test(next) && phones.includes(phone + "ʲ") ? phone + "ʲ" : phone });
				continue;
			}
			if ((/[еёюя]/.test(c) && (!prev || vowels[prev] || /[ьъ]/.test(prev))) || (c === "и" && prev === "ь")) emit({ phone: "j" });
			let sound = vowels[c];
			if (c === "и" && /[жшц]/.test(prev)) sound = "ɨ";
			if (i !== accent) {
				if (/[ао]/.test(c)) sound = i === 0 || i === positions[syllable - 1] ? "ɐ" : "ə";
				if (/[ея]/.test(c)) sound = /[жшц]/.test(prev) ? "ɨ" : "i";
			}
			emit({ phone: sound, stressed: i === accent });
		}
	}
	emit({ phone: "<eos>" });
	return { tokens, stress };
}
