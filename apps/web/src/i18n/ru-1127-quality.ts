// Exact strings: English → Russian. Patterns: a RegExp for the English with its Russian ($1, $2… are the parts in brackets).
//
// Reused from other tables, not repeated: «Clean-up» (Очистка), «Size» (Размер), «Off» / «On», «Heavy» (Сильное),
// «Quality» (the Effects group's caption), «Applying to the clip».
export const RU_1127_QUALITY: Record<string, string> = {
	// Effects → Quality → Picture quality (one tool instead of Enhance picture, Upscale, Reduce noise)
	"Picture quality": "Качество изображения",
	Mild: "Слабое",
	Detail: "Детали",
	"As is": "Как есть",
	"To frame": "По кадру",
	"As large as the project's frame shows it": "Такого размера, каким его показывает кадр проекта",
	Improve: "Улучшить",
	"Quality improved": "Качество улучшено",
	"Less noise, more detail, more pixels: a new file made on this Mac, the original is kept.": "Меньше шума, больше деталей и пикселей: новый файл делается на этом Mac, оригинал остаётся.",
	"Select a video or a photo first": "Сначала выделите видео или фото",
	"Improving the picture": "Улучшаю изображение",
	"This photo couldn't be improved.": "Это фото не получилось улучшить.",
	// Project settings: the quiet rows under Resolution and Frame rate
	"1 clip is smaller than the frame": "1 клип меньше кадра",
	"{n} clips are smaller than the frame": "Клипов меньше кадра: {n}",
	"1 clip is below {fps} fps": "1 клип ниже {fps} кадр/с",
	"{n} clips are below {fps} fps": "Клипов ниже {fps} кадр/с: {n}",
	"Smooth frames": "Плавные кадры",
	"In-between frames made on this Mac (optical flow)": "Промежуточные кадры делаются на этом Mac (оптический поток)",
};

export const RU_1127_QUALITY_PATTERNS: Array<[RegExp, string]> = [
	// the step's name in Media, the job center and its switch: «Picture quality 2×», «Picture quality 1.78×»
	[/^Picture quality ([\d.]+)×$/, "Качество изображения $1×"],
	[/^Picture quality( [\d.]+×)? is already on this (clip|photo)$/, "Качество изображения$1 уже применено"],
];
