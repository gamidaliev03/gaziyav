"""Pinned Hugging Face revisions and exact byte counts for the H3/Qwen weight layouts.

Source: https://huggingface.co/api/models/{repository}/revision/{commit}?blobs=true
For LFS weights the size matches both the Git LFS pointer and the Hub blob metadata.
The byte counts detect incomplete files without reading entire weights on a warm volume.
"""

REVISIONS = {
    "Comfy-Org/MiniMax-H3": "4b53a35191437de05370da548e59aeabe2a5a09a",
    "Comfy-Org/MiniMax-H3-Image": "a70325ac34ca5c0c83df578bb5e02237460c1d8d",
    "Comfy-Org/Qwen-Image-2.1": "aacf31a6d48e707f352ecba714cee0680da3479b",
    "Qwen/Qwen3-TTS-12Hz-1.7B-Base": "fd4b254389122332181a7c3db7f27e918eec64e3",
    "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice": "0c0e3051f131929182e2c023b9537f8b1c68adfe",
    "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign": "5ecdb67327fd37bb2e042aab12ff7391903235d3",
}

FILE_BYTES = {
    "Comfy-Org/MiniMax-H3": {
        "diffusion_models/minimax_h3_fl2va_bf16.safetensors": 66_280_487_368,
        "diffusion_models/minimax_h3_fl2va_pruned_bf16.safetensors": 40_225_724_176,
        "diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors": 20_970_379_616,
        "diffusion_models/minimax_h3_ref2va_pruned_bf16.safetensors": 40_225_724_176,
        "diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors": 20_970_379_616,
        "loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors": 1_956_193_000,
        "loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors": 1_956_193_000,
        "text_encoders/qwen3vl_32b_minimax_h3_bf16.safetensors": 51_506_295_256,
        "text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors": 27_141_342_152,
        "text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors": 15_687_142_551,
        "vae/minimax_h3_audio_vae_fp32.safetensors": 605_254_808,
        "vae/minimax_h3_video_vae_int8_convrot.safetensors": 2_811_065_184,
    },
    "Comfy-Org/MiniMax-H3-Image": {
        "diffusion_models/minimax_h3_image_pruned_bf16.safetensors": 40_234_657_162,
        "diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors": 20_979_314_802,
        "vae/minimax_h3_image_vae_fp16.safetensors": 1_168_505_312,
    },
    "Comfy-Org/Qwen-Image-2.1": {
        "diffusion_models/qwen_image_2.1_bf16.safetensors": 14_230_280_616,
        "text_encoders/qwen3vl_8b_bf16.safetensors": 17_534_334_616,
        "vae/qwen_image_2.1_vae_bf16.safetensors": 675_509_688,
    },
    "Qwen/Qwen3-TTS-12Hz-1.7B-Base": {
        "config.json": 4_494,
        "generation_config.json": 245,
        "merges.txt": 1_671_839,
        "model.safetensors": 3_857_413_744,
        "preprocessor_config.json": 127,
        "speech_tokenizer/config.json": 2_336,
        "speech_tokenizer/configuration.json": 76,
        "speech_tokenizer/model.safetensors": 682_293_092,
        "speech_tokenizer/preprocessor_config.json": 234,
        "tokenizer_config.json": 7_344,
        "vocab.json": 2_776_833,
    },
    "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice": {
        "config.json": 4_908,
        "generation_config.json": 245,
        "merges.txt": 1_671_839,
        "model.safetensors": 3_833_402_552,
        "preprocessor_config.json": 127,
        "speech_tokenizer/config.json": 2_336,
        "speech_tokenizer/configuration.json": 76,
        "speech_tokenizer/model.safetensors": 682_293_092,
        "speech_tokenizer/preprocessor_config.json": 234,
        "tokenizer_config.json": 7_344,
        "vocab.json": 2_776_833,
    },
    "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign": {
        "config.json": 4_421,
        "generation_config.json": 245,
        "merges.txt": 1_671_839,
        "model.safetensors": 3_833_402_552,
        "preprocessor_config.json": 127,
        "speech_tokenizer/config.json": 2_336,
        "speech_tokenizer/configuration.json": 76,
        "speech_tokenizer/model.safetensors": 682_293_092,
        "speech_tokenizer/preprocessor_config.json": 234,
        "tokenizer_config.json": 7_344,
        "vocab.json": 2_776_833,
    },
}
