from studio import workflows


FILES_IMAGE = {"unet": "/models/diffusion_models/unet.safetensors", "clip": "/models/text_encoders/clip.safetensors", "vae": "/models/vae/vae.safetensors"}
FILES_VIDEO = {
    "unet": "/models/diffusion_models/unet.safetensors",
    "clip": "/models/text_encoders/clip.safetensors",
    "video_vae": "/models/vae/video.safetensors",
    "audio_vae": "/models/vae/audio.safetensors",
    "lora": "/models/loras/turbo.safetensors",
}


def test_h3_image_t2i():
    graph = workflows.build_h3_image(files=FILES_IMAGE, prompt="hello", width=1024, height=1024, steps=6, seed=1, prefix="p")
    assert graph["4"]["class_type"] == "MiniMaxH3ImageConditioning"
    assert graph["4"]["inputs"]["prompt"] == "hello"
    assert "images.image_0" not in graph["4"]["inputs"]
    assert graph["6"]["class_type"] == "KSampler"
    assert graph["8"]["class_type"] == "SaveImage"
    assert graph["6"]["inputs"]["latent_image"] == ["4", 1]


def test_h3_image_edit_with_references():
    graph = workflows.build_h3_image(
        files=FILES_IMAGE, prompt="edit", width=1024, height=1024, steps=6, seed=1, prefix="p", images=["a.png", "b.png"]
    )
    assert graph["4"]["inputs"]["images.image_0"] == ["20", 0]
    assert graph["4"]["inputs"]["images.image_1"] == ["21", 0]
    assert graph["20"]["inputs"]["image"] == "a.png"


def test_h3_video_first_and_last_frame():
    graph = workflows.build_h3_video(
        files=FILES_VIDEO,
        prompt="move",
        width=1280,
        height=736,
        frames=124,
        fps=24,
        steps=8,
        seed=1,
        prefix="p",
        first_frame="first.png",
        last_frame="last.png",
        audio=True,
    )
    assert graph["6"]["inputs"]["first_frame"] == ["30", 0]
    assert graph["6"]["inputs"]["last_frame"] == ["31", 0]
    assert graph["6"]["inputs"]["length"] == 124
    assert graph["11"]["inputs"]["latent_image"] == ["6", 1]
    assert graph["13"]["class_type"] == "VAEDecodeAudio"
    assert graph["14"]["class_type"] == "CreateVideo"
    assert graph["15"]["class_type"] == "SaveVideo"
    assert graph["5"]["class_type"] == "LoraLoaderModelOnly"
    assert graph["9"]["inputs"]["steps"] == 8


def test_h3_video_without_audio():
    graph = workflows.build_h3_video(
        files={k: v for k, v in FILES_VIDEO.items() if k != "lora"},
        prompt="move",
        width=1280,
        height=736,
        frames=124,
        fps=24,
        steps=20,
        seed=1,
        prefix="p",
        audio=False,
    )
    assert "13" not in graph
    assert "audio" not in graph["14"]["inputs"]
    assert "5" not in graph


def test_h3_extend_uses_source_frame_as_i2v_start_not_fake_last_frame():
    graph = workflows.build_h3_video(
        files=FILES_VIDEO,
        prompt="continue",
        width=864,
        height=480,
        frames=124,
        fps=24,
        steps=8,
        seed=7,
        prefix="extend",
        first_frame="job_extend_last.png",
        audio=True,
    )
    assert graph["6"]["class_type"] == "MiniMaxH3ImageToVideo"
    assert graph["6"]["inputs"]["first_frame"] == ["30", 0]
    assert "last_frame" not in graph["6"]["inputs"]
    assert graph["30"]["inputs"]["image"] == "job_extend_last.png"


def test_hidden_h3_reference_adapter_has_real_reference_nodes():
    graph = workflows.build_h3_reference(
        files=FILES_VIDEO,
        prompt="reference",
        width=864,
        height=480,
        frames=124,
        fps=24,
        steps=20,
        seed=1,
        prefix="ref",
        ref_images=["person.png"],
        ref_videos=["motion.mp4"],
        ref_audios=["voice.wav"],
    )
    assert graph["6"]["class_type"] == "MiniMaxH3ReferenceToVideo"
    assert graph["6"]["inputs"]["ref_images.ref_image_0"] == ["60", 0]
    assert graph["6"]["inputs"]["ref_videos.ref_video_0"] == ["80", 0]
    assert graph["6"]["inputs"]["ref_audios.ref_audio_0"] == ["90", 0]
    assert graph["70"]["class_type"] == "LoadVideo"


def test_qwen_image_adapter_builds_qwen21_graph():
    graph = workflows.build_qwen_image(
        files=FILES_IMAGE,
        prompt="portrait",
        negative="blur",
        width=1024,
        height=1024,
        steps=20,
        seed=3,
        prefix="qwen",
    )
    assert graph["2"]["inputs"]["type"] == "qwen_image"
    assert graph["4"]["class_type"] == "TextEncodeQwenImage21"
    assert graph["5"]["inputs"]["width"] == 1024
    assert graph["4"]["inputs"]["resolution"] == 1024
    assert graph["6"]["inputs"]["steps"] == 20
    graph_2k = workflows.build_qwen_image(
        files=FILES_IMAGE,
        prompt="portrait",
        negative="",
        width=2048,
        height=2048,
        steps=20,
        seed=3,
        prefix="qwen",
    )
    assert graph_2k["4"]["inputs"]["resolution"] == 2048
