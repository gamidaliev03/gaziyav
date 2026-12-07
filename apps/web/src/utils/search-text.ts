const searchable = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) ?? [];

export function matchesSearch(query: string, text: string): boolean {
	const words = searchable(text).join(" ");
	return searchable(query).every((word) => words.includes(word));
}
