import pytest

from studio.tts_sdpa import packed_attention


def test_packed_sdpa_matches_the_manual_qwen_attention():
    torch = pytest.importorskip("torch")
    qwen = pytest.importorskip("qwen_tts.core.tokenizer_25hz.vq.whisper_encoder")
    layer = qwen.MultiHeadAttention(16, 4)
    query = torch.randn(23, 16)
    key = torch.randn(23, 16)
    value = torch.randn(23, 16)
    spans = torch.tensor([0, 5, 12, 23], dtype=torch.int32)
    expected = torch.cat([
        layer.qkv_attention_manual(query[start:end], key[start:end], value[start:end], torch.tensor([0, end - start], dtype=torch.int32))
        for start, end in zip(spans[:-1].tolist(), spans[1:].tolist())
    ], dim=0)
    actual = packed_attention(query, key, value, spans, 4)
    assert torch.allclose(actual, expected, atol=1e-5, rtol=1e-5)
