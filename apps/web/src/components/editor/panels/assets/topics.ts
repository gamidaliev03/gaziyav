// Topics as headings inside a scrolling list (the owner, 27.11, WISHES 109): the row of topic chips over Effects,
// Transitions, Text and Motion graphics is gone; the list itself says «Music» and under it the music items, below it
// «Fitness» and its items. One list to scroll, the side filter (categories) stays the only control. Free of React.

/** The items of one topic, in the list's own order. `topic: null` — items with no topic: first, no heading. */
export interface TopicGroup<T> {
	topic: string | null;
	items: T[];
}

/**
 * The list laid out under its topics: the items with no topic first (no heading), then every topic that has items —
 * in `order`, a topic the order does not know after them (in the order met). An item stands once, under the topic
 * `topicOf` gives it (its first one); inside a topic the items keep the order they came in.
 */
export function groupByTopic<T>(items: readonly T[], topicOf: (item: T) => string | null | undefined, order: readonly string[] = []): TopicGroup<T>[] {
	const none: T[] = [];
	const byTopic = new Map<string, T[]>();
	for (const item of items) {
		const topic = topicOf(item);
		if (!topic) {
			none.push(item);
			continue;
		}
		const list = byTopic.get(topic);
		if (list) list.push(item);
		else byTopic.set(topic, [item]);
	}
	const groups: TopicGroup<T>[] = none.length > 0 ? [{ topic: null, items: none }] : [];
	const known = new Set(order);
	for (const topic of order) {
		const list = byTopic.get(topic);
		if (list) groups.push({ topic, items: list });
	}
	for (const [topic, list] of byTopic) if (!known.has(topic)) groups.push({ topic, items: list });
	return groups;
}

/**
 * A tile's topics as search words — the id, its English name and the name in the other language: «fitness» or
 * «фитнес» finds everything that suits fitness, also a tile that stands under another (its first) topic.
 */
export function topicSearchWords(topics: readonly string[], nameOf: (topic: string) => string, translate: (text: string) => string): string[] {
	return topics.flatMap((topic) => {
		const name = nameOf(topic);
		return [topic, name, translate(name)];
	});
}
