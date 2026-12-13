// The installed onnxruntime-web ships this declaration but omits it from its package exports.
declare module "onnxruntime-web" {
	export * from "onnxruntime-common";
}
