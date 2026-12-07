"""ComfyUI API-format workflow builders.

Every builder returns a plain ``dict`` that can be POSTed to ``/prompt``.
Node ids are strings; widgets are given as API inputs, not UI ``widgets_values``.

The graphs mirror the official Comfy-Org templates for MiniMax H3 but are
built by hand, so we do not need the ComfyUI frontend or subgraph flattening.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional


def _basename(path: str) -> str:
    return path.replace("\\", "/").split("/")[-1]


def _load_image(nodes: Dict[str, Any], node_id: str, filename: str) -> List[Any]:
    nodes[node_id] = {"class_type": "LoadImage", "inputs": {"image": filename}}
    return [node_id, 0]


def _find_weight(weight_files: Dict[str, str], needle: str) -> str:
    for key, value in weight_files.items():
        if needle in key or needle in value:
            return _basename(value)
    raise KeyError(f"weight not found for {needle}")


# ------------------------------------------------------------------ H3 image


def build_h3_image(
    *,
    files: Dict[str, str],
    prompt: str,
    width: int,
    height: int,
    steps: int,
    seed: int,
    prefix: str,
    images: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Text-to-image or image edit with MiniMax H3 Image.

    ``files`` maps weight ids to absolute paths; ``images`` are filenames that
    already exist in ComfyUI's input directory.
    """
    nodes: Dict[str, Any] = {
        "1": {
            "class_type": "UNETLoader",
            "inputs": {"unet_name": _basename(files["unet"]), "weight_dtype": "default"},
        },
        "2": {
            "class_type": "CLIPLoader",
            "inputs": {"clip_name": _basename(files["clip"]), "type": "minimax", "device": "default"},
        },
        "3": {
            "class_type": "VAELoader",
            "inputs": {"vae_name": _basename(files["vae"])},
        },
        "4": {
            "class_type": "MiniMaxH3ImageConditioning",
            "inputs": {
                "clip": ["2", 0],
                "vae": ["3", 0],
                "prompt": prompt,
                "width": int(width),
                "height": int(height),
            },
        },
        "5": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["4", 0]}},
        "6": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["1", 0],
                "positive": ["4", 0],
                "negative": ["5", 0],
                "latent_image": ["4", 1],
                "seed": int(seed),
                "steps": int(steps),
                "cfg": 1.0,
                "sampler_name": "euler",
                "scheduler": "simple",
                "denoise": 1.0,
            },
        },
        "7": {"class_type": "VAEDecode", "inputs": {"samples": ["6", 0], "vae": ["3", 0]}},
        "8": {
            "class_type": "SaveImage",
            "inputs": {"images": ["7", 0], "filename_prefix": prefix},
        },
    }

    for index, filename in enumerate(images or []):
        link = _load_image(nodes, str(20 + index), filename)
        nodes["4"]["inputs"][f"images.image_{index}"] = link
    return nodes


# ------------------------------------------------------------------ H3 video


def build_h3_video(
    *,
    files: Dict[str, str],
    prompt: str,
    width: int,
    height: int,
    frames: int,
    fps: int,
    steps: int,
    seed: int,
    prefix: str,
    first_frame: Optional[str] = None,
    last_frame: Optional[str] = None,
    audio: bool = True,
    lora_strength: float = 1.0,
) -> Dict[str, Any]:
    """Text-, image- or first/last-frame-to-video with synchronized audio."""
    model_link: List[Any] = ["1", 0]
    nodes: Dict[str, Any] = {
        "1": {
            "class_type": "UNETLoader",
            "inputs": {"unet_name": _basename(files["unet"]), "weight_dtype": "default"},
        },
        "2": {
            "class_type": "CLIPLoader",
            "inputs": {"clip_name": _basename(files["clip"]), "type": "minimax", "device": "default"},
        },
        "3": {
            "class_type": "VAELoader",
            "inputs": {"vae_name": _basename(files["video_vae"])},
        },
        "4": {
            "class_type": "VAELoader",
            "inputs": {"vae_name": _basename(files["audio_vae"])},
        },
    }

    if files.get("lora"):
        nodes["5"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": ["1", 0],
                "lora_name": _basename(files["lora"]),
                "strength_model": float(lora_strength),
            },
        }
        model_link = ["5", 0]

    conditioning: Dict[str, Any] = {
        "clip": ["2", 0],
        "vae": ["3", 0],
        "prompt": prompt,
        "width": int(width),
        "height": int(height),
        "length": int(frames),
    }
    if first_frame:
        conditioning["first_frame"] = _load_image(nodes, "30", first_frame)
    if last_frame:
        conditioning["last_frame"] = _load_image(nodes, "31", last_frame)

    nodes["6"] = {"class_type": "MiniMaxH3ImageToVideo", "inputs": conditioning}
    nodes["7"] = {"class_type": "BasicGuider", "inputs": {"model": model_link, "conditioning": ["6", 0]}}
    nodes["8"] = {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "res_multistep"}}
    nodes["9"] = {
        "class_type": "BasicScheduler",
        "inputs": {"model": model_link, "scheduler": "simple", "steps": int(steps), "denoise": 1.0},
    }
    nodes["10"] = {"class_type": "RandomNoise", "inputs": {"noise_seed": int(seed)}}
    nodes["11"] = {
        "class_type": "SamplerCustomAdvanced",
        "inputs": {
            "noise": ["10", 0],
            "guider": ["7", 0],
            "sampler": ["8", 0],
            "sigmas": ["9", 0],
            "latent_image": ["6", 1],
        },
    }
    nodes["12"] = {"class_type": "VAEDecode", "inputs": {"samples": ["11", 0], "vae": ["3", 0]}}

    create_video: Dict[str, Any] = {"images": ["12", 0], "fps": float(fps)}
    if audio:
        nodes["13"] = {"class_type": "VAEDecodeAudio", "inputs": {"samples": ["11", 0], "vae": ["4", 0]}}
        create_video["audio"] = ["13", 0]
    nodes["14"] = {"class_type": "CreateVideo", "inputs": create_video}
    nodes["15"] = {
        "class_type": "SaveVideo",
        "inputs": {
            "video": ["14", 0],
            "filename_prefix": prefix,
            "format": "mp4",
            "codec": "h264",
        },
    }
    return nodes


def build_h3_reference(
    *,
    files: Dict[str, str],
    prompt: str,
    width: int,
    height: int,
    frames: int,
    fps: int,
    steps: int,
    seed: int,
    prefix: str,
    ref_images: Optional[List[str]] = None,
    ref_videos: Optional[List[str]] = None,
    ref_audios: Optional[List[str]] = None,
    audio: bool = True,
) -> Dict[str, Any]:
    """MiniMax H3 Ref2VA: up to 9 images, 3 videos and 3 audio references."""
    model_link: List[Any] = ["1", 0]
    nodes: Dict[str, Any] = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": _basename(files["unet"]), "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": _basename(files["clip"]), "type": "minimax", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": _basename(files["video_vae"])}},
        "4": {"class_type": "VAELoader", "inputs": {"vae_name": _basename(files["audio_vae"])}},
    }
    if files.get("lora"):
        nodes["5"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {"model": ["1", 0], "lora_name": _basename(files["lora"]), "strength_model": 1.0},
        }
        model_link = ["5", 0]

    conditioning: Dict[str, Any] = {
        "clip": ["2", 0],
        "vae": ["3", 0],
        "audio_vae": ["4", 0],
        "prompt": prompt,
        "width": int(width),
        "height": int(height),
        "length": int(frames),
        "ref_image_size": "match",
    }
    for index, filename in enumerate(ref_images or []):
        node_id = str(60 + index)
        nodes[node_id] = {"class_type": "LoadImage", "inputs": {"image": filename}}
        conditioning[f"ref_images.ref_image_{index}"] = [node_id, 0]

    for index, filename in enumerate(ref_videos or []):
        load_id, split_id = str(70 + index), str(80 + index)
        nodes[load_id] = {"class_type": "LoadVideo", "inputs": {"file": filename}}
        nodes[split_id] = {"class_type": "GetVideoComponents", "inputs": {"video": [load_id, 0]}}
        conditioning[f"ref_videos.ref_video_{index}"] = [split_id, 0]

    for index, filename in enumerate(ref_audios or []):
        node_id = str(90 + index)
        nodes[node_id] = {"class_type": "LoadAudio", "inputs": {"audio": filename}}
        conditioning[f"ref_audios.ref_audio_{index}"] = [node_id, 0]

    nodes["6"] = {"class_type": "MiniMaxH3ReferenceToVideo", "inputs": conditioning}
    nodes["7"] = {"class_type": "BasicGuider", "inputs": {"model": model_link, "conditioning": ["6", 0]}}
    nodes["8"] = {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "res_multistep"}}
    nodes["9"] = {"class_type": "BasicScheduler", "inputs": {"model": model_link, "scheduler": "simple", "steps": int(steps), "denoise": 1.0}}
    nodes["10"] = {"class_type": "RandomNoise", "inputs": {"noise_seed": int(seed)}}
    nodes["11"] = {
        "class_type": "SamplerCustomAdvanced",
        "inputs": {"noise": ["10", 0], "guider": ["7", 0], "sampler": ["8", 0], "sigmas": ["9", 0], "latent_image": ["6", 1]},
    }
    nodes["12"] = {"class_type": "VAEDecode", "inputs": {"samples": ["11", 0], "vae": ["3", 0]}}
    create_video: Dict[str, Any] = {"images": ["12", 0], "fps": float(fps)}
    if audio:
        nodes["13"] = {"class_type": "VAEDecodeAudio", "inputs": {"samples": ["11", 0], "vae": ["4", 0]}}
        create_video["audio"] = ["13", 0]
    nodes["14"] = {"class_type": "CreateVideo", "inputs": create_video}
    nodes["15"] = {
        "class_type": "SaveVideo",
        "inputs": {"video": ["14", 0], "filename_prefix": prefix, "format": "mp4", "codec": "h264"},
    }
    return nodes


def build_qwen_image(
    *,
    files: Dict[str, str],
    prompt: str,
    negative: str,
    width: int,
    height: int,
    steps: int,
    seed: int,
    prefix: str,
) -> Dict[str, Any]:
    """Qwen-Image 2.1 text-to-image at native 2K."""
    nodes: Dict[str, Any] = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": _basename(files["unet"]), "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": _basename(files["clip"]), "type": "qwen_image", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": _basename(files["vae"])}},
        "4": {
            "class_type": "TextEncodeQwenImage21",
            "inputs": {
                "clip": ["2", 0],
                "vae": ["3", 0],
                "prompt": prompt,
                "negative_prompt": negative or "",
                "resolution": int(max(width, height)),
            },
        },
        "5": {"class_type": "EmptyLatentImage", "inputs": {"width": int(width), "height": int(height), "batch_size": 1}},
        "6": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["1", 0],
                "positive": ["4", 0],
                "negative": ["4", 1],
                "latent_image": ["5", 0],
                "seed": int(seed),
                "steps": int(steps),
                "cfg": 1.0,
                "sampler_name": "euler",
                "scheduler": "simple",
                "denoise": 1.0,
            },
        },
        "7": {"class_type": "VAEDecode", "inputs": {"samples": ["6", 0], "vae": ["3", 0]}},
        "8": {"class_type": "SaveImage", "inputs": {"images": ["7", 0], "filename_prefix": prefix}},
    }
    return nodes


def build_wan22(
    *,
    files: Dict[str, str],
    prompt: str,
    negative: str,
    width: int,
    height: int,
    length: int = 81,
    steps: int = 20,
    seed: int = 0,
    prefix: str,
    first_image: Optional[str] = None,
) -> Dict[str, Any]:
    """Wan 2.2 A14B fp16, two-expert high/low noise, text or image-to-video."""
    split = max(1, int(steps) // 2)
    nodes: Dict[str, Any] = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": _basename(files["high"]), "weight_dtype": "default"}},
        "2": {"class_type": "UNETLoader", "inputs": {"unet_name": _basename(files["low"]), "weight_dtype": "default"}},
        "3": {"class_type": "CLIPLoader", "inputs": {"clip_name": _basename(files["te"]), "type": "wan", "device": "default"}},
        "4": {"class_type": "VAELoader", "inputs": {"vae_name": _basename(files["vae"])}},
        "5": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["3", 0], "text": prompt}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["3", 0], "text": negative or ""}},
        "9": {"class_type": "ModelSamplingSD3", "inputs": {"model": ["1", 0], "shift": 5.0}},
        "10": {"class_type": "ModelSamplingSD3", "inputs": {"model": ["2", 0], "shift": 5.0}},
        "13": {"class_type": "VAEDecode", "inputs": {"samples": ["12", 0], "vae": ["4", 0]}},
        "14": {"class_type": "CreateVideo", "inputs": {"images": ["13", 0], "fps": 16.0}},
        "15": {"class_type": "SaveVideo", "inputs": {"video": ["14", 0], "filename_prefix": prefix, "format": "auto", "codec": "auto"}},
    }
    latent: list
    if first_image:
        nodes["7"] = {"class_type": "LoadImage", "inputs": {"image": _basename(first_image), "upload": "image"}}
        nodes["8"] = {
            "class_type": "WanImageToVideo",
            "inputs": {
                "positive": ["5", 0], "negative": ["6", 0], "vae": ["4", 0],
                "start_image": ["7", 0], "width": int(width), "height": int(height),
                "length": int(length), "batch_size": 1,
            },
        }
        latent = ["8", 2]
    else:
        nodes["7"] = {
            "class_type": "EmptyHunyuanLatentVideo",
            "inputs": {"width": int(width), "height": int(height), "length": int(length), "batch_size": 1},
        }
        latent = ["7", 0]
    nodes["11"] = {
        "class_type": "KSamplerAdvanced",
        "inputs": {
            "model": ["9", 0], "positive": ["5", 0], "negative": ["6", 0], "latent_image": latent,
            "add_noise": "enable", "noise_seed": int(seed), "steps": int(steps), "cfg": 1.0,
            "sampler_name": "euler", "scheduler": "simple", "start_at_step": 0,
            "end_at_step": split, "return_with_leftover_noise": "enable",
        },
    }
    nodes["12"] = {
        "class_type": "KSamplerAdvanced",
        "inputs": {
            "model": ["10", 0], "positive": ["5", 0], "negative": ["6", 0], "latent_image": ["11", 0],
            "add_noise": "disable", "noise_seed": 0, "steps": int(steps), "cfg": 1.0,
            "sampler_name": "euler", "scheduler": "simple", "start_at_step": split,
            "end_at_step": int(steps), "return_with_leftover_noise": "disable",
        },
    }
    return nodes
