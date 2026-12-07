// One confirmed purchase per source card until its new job has been recorded in the editor.
export interface CardVariantPurchase {
	take: string;
	variantAccount: string;
	allowed: number;
}

export async function startCardVariant<T>(
	source: { id: string; projectId: string; backend: string },
	approve: () => Promise<Omit<CardVariantPurchase, "take"> | undefined>,
	start: (purchase: CardVariantPurchase) => Promise<T>,
	storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage,
): Promise<T | undefined> {
	const key = "gaziyav-pending-variant:" + JSON.stringify([source.projectId, source.backend, source.id]);
	const submit = async () => {
		const saved = storage.getItem(key);
		let purchase: CardVariantPurchase;
		if (saved !== null) {
			purchase = JSON.parse(saved);
			if (!purchase || !/^[0-9a-f-]{36}$/.test(purchase.take) || !/^[0-9a-f]{64}$/.test(purchase.variantAccount) ||
				!Number.isFinite(purchase.allowed) || purchase.allowed < 0) throw new Error("Cannot verify the previous variant purchase.");
		} else {
			const consent = await approve();
			if (!consent) return;
			purchase = { ...consent, take: crypto.randomUUID() };
			storage.setItem(key, JSON.stringify(purchase));
		}
		const job = await start(purchase);
		storage.removeItem(key);
		return job;
	};
	// Different editor windows must not claim the same source card simultaneously.
	if (typeof navigator !== "undefined" && navigator.locks) {
		return navigator.locks.request(key, { ifAvailable: true }, lock => lock ? submit() : undefined);
	}
	return submit();
}
