const labels: Readonly<Record<string, string>> = {
	"Queued on Modal": "Queued on Modal",
	"Checking the model": "Checking the model",
	"Preparing model weights on CPU": "Checking the model",
	"Saving the model": "Saving the model",
	"Starting the graphics card": "Starting the graphics card",
	"Model ready · starting GPU": "Starting the graphics card",
	"Проверяю веса": "Loading the model",
};

/** New and older Modal workers use stage strings on the same polling endpoint. */
export function modelPreparationStage(stage?: string): { label: string; ready?: number; total?: number } | undefined {
	if (!stage) return;
	const label = Object.hasOwn(labels, stage) ? labels[stage] : undefined;
	if (label) return { label };
	const download = /^Downloading the model(?: · (\d+)\/(\d+))?$/.exec(stage);
	if (!download) return;
	const ready = Number(download[1]);
	const total = Number(download[2]);
	return Number.isSafeInteger(ready) && Number.isSafeInteger(total) && total > 0 && ready <= total
		? { label: "Downloading the model", ready, total }
		: { label: "Downloading the model" };
}
