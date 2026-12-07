"""Fused SDPA equivalent of qwen-tts 0.1.1's packed manual attention."""

from __future__ import annotations


def packed_attention(query, key, value, cu_seqlens, heads: int):
    import torch
    import torch.nn.functional as F

    context_size, state_size = query.shape
    head_size = state_size // heads
    lengths = (cu_seqlens[1:] - cu_seqlens[:-1]).tolist()
    longest = max(lengths)
    q = query.view(context_size, heads, head_size)
    k = key.view(context_size, heads, head_size)
    v = value.view(context_size, heads, head_size)
    qpad = torch.zeros(len(lengths), longest, heads, head_size, dtype=query.dtype, device=query.device)
    kpad = torch.zeros_like(qpad)
    vpad = torch.zeros_like(qpad)
    for index, length in enumerate(lengths):
        start = cu_seqlens[index]
        end = cu_seqlens[index + 1]
        qpad[index, :length] = q[start:end]
        kpad[index, :length] = k[start:end]
        vpad[index, :length] = v[start:end]
    mask = torch.arange(longest, device=query.device)[None, :] < torch.tensor(lengths, device=query.device)[:, None]
    mask = mask.unsqueeze(1).unsqueeze(2)
    context = F.scaled_dot_product_attention(qpad.transpose(1, 2), kpad.transpose(1, 2), vpad.transpose(1, 2), attn_mask=mask, dropout_p=0.0)
    context = context.transpose(1, 2).contiguous().view(len(lengths), longest, state_size)
    return torch.cat([context[index, :length] for index, length in enumerate(lengths)], dim=0)


def patch_qwen_manual_attention() -> None:
    from qwen_tts.core.tokenizer_25hz.vq.whisper_encoder import MultiHeadAttention

    def packed(self, query, key, value, cu_seqlens):
        return packed_attention(query, key, value, cu_seqlens, self.n_head)

    MultiHeadAttention.qkv_attention_manual = packed
