use std::collections::HashMap;

use gpu::{GpuContext, wgpu};
use serde::Serialize;

/// Default idle byte budget for cached render-target textures (256 MiB).
pub const DEFAULT_IDLE_BUDGET_BYTES: u64 = 256 * 1024 * 1024;

type TextureKey = (u32, u32, wgpu::TextureFormat);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TexturePoolStats {
    pub idle_bytes: u64,
    pub in_use_bytes: u64,
    pub high_water_bytes: u64,
    pub eviction_count: u64,
    pub evicted_bytes: u64,
    pub idle_budget_bytes: u64,
    pub idle_textures: usize,
    pub in_use_textures: usize,
    pub bucket_count: usize,
}

/// Computes exact GPU storage bytes for an uncompressed 2D single-mip texture.
pub fn bytes_for_texture(width: u32, height: u32, format: wgpu::TextureFormat) -> u64 {
    let bytes_per_pixel = format.block_copy_size(None).unwrap_or(4) as u64;
    (width as u64)
        .saturating_mul(height as u64)
        .saturating_mul(bytes_per_pixel)
}

/// Abstraction over texture handles so eviction & budget accounting can be
/// exhaustively unit-tested without requiring a live GPU device.
pub trait PoolTexture: Clone + PartialEq {
    fn destroy_handle(&self);
}

impl PoolTexture for wgpu::Texture {
    fn destroy_handle(&self) {
        self.destroy();
    }
}

struct IdleEntry<T> {
    texture: T,
    bytes: u64,
    last_used_frame: u64,
}

struct ActiveEntry<T> {
    key: TextureKey,
    texture: T,
    bytes: u64,
}

pub struct TexturePoolCore<T: PoolTexture> {
    available: HashMap<TextureKey, Vec<IdleEntry<T>>>,
    in_use: Vec<ActiveEntry<T>>,
    frame_index: u64,
    idle_bytes: u64,
    in_use_bytes: u64,
    high_water_bytes: u64,
    eviction_count: u64,
    evicted_bytes: u64,
    idle_budget_bytes: u64,
    preferred_size: Option<(u32, u32)>,
}

impl<T: PoolTexture> Default for TexturePoolCore<T> {
    fn default() -> Self {
        Self::with_budget(DEFAULT_IDLE_BUDGET_BYTES)
    }
}

impl<T: PoolTexture> TexturePoolCore<T> {
    pub fn with_budget(idle_budget_bytes: u64) -> Self {
        Self {
            available: HashMap::new(),
            in_use: Vec::new(),
            frame_index: 0,
            idle_bytes: 0,
            in_use_bytes: 0,
            high_water_bytes: 0,
            eviction_count: 0,
            evicted_bytes: 0,
            idle_budget_bytes,
            preferred_size: None,
        }
    }

    pub fn set_idle_budget_bytes(&mut self, budget: u64) {
        self.idle_budget_bytes = budget;
        self.evict_to_budget(self.idle_budget_bytes);
    }

    pub fn notify_resize(&mut self, width: u32, height: u32) {
        self.preferred_size = Some((width, height));
        self.evict_to_budget(self.idle_budget_bytes);
    }

    /// Trims idle textures down to at most `max_idle_bytes`. Active (`in_use`)
    /// textures are never evicted while in flight.
    pub fn trim_idle(&mut self, max_idle_bytes: u64) {
        self.evict_to_budget(max_idle_bytes);
    }

    /// Retires all textures acquired by the completed frame back to idle buckets
    /// and evicts cold/stale sizes to enforce `idle_budget_bytes`.
    pub fn recycle_frame(&mut self) {
        let retired_frame = self.frame_index;
        for active in self.in_use.drain(..) {
            self.in_use_bytes = self.in_use_bytes.saturating_sub(active.bytes);
            self.idle_bytes = self.idle_bytes.saturating_add(active.bytes);
            self.available
                .entry(active.key)
                .or_default()
                .push(IdleEntry {
                    texture: active.texture,
                    bytes: active.bytes,
                    last_used_frame: retired_frame,
                });
        }
        self.frame_index = self.frame_index.saturating_add(1);
        self.evict_to_budget(self.idle_budget_bytes);
    }

    pub fn acquire_with<F>(
        &mut self,
        width: u32,
        height: u32,
        format: wgpu::TextureFormat,
        create: F,
    ) -> T
    where
        F: FnOnce() -> T,
    {
        self.preferred_size = Some((width, height));
        let key = (width, height, format);
        let bytes = bytes_for_texture(width, height, format);

        let texture = if let Some(bucket) = self.available.get_mut(&key) {
            if let Some(entry) = bucket.pop() {
                self.idle_bytes = self.idle_bytes.saturating_sub(entry.bytes);
                if bucket.is_empty() {
                    self.available.remove(&key);
                }
                entry.texture
            } else {
                create()
            }
        } else {
            create()
        };

        self.in_use_bytes = self.in_use_bytes.saturating_add(bytes);
        self.in_use.push(ActiveEntry {
            key,
            texture: texture.clone(),
            bytes,
        });
        let total = self.idle_bytes.saturating_add(self.in_use_bytes);
        if total > self.high_water_bytes {
            self.high_water_bytes = total;
        }
        texture
    }

    /// Returns a texture acquired this frame to the idle pool early (its contents
    /// are no longer needed by any later operation of the frame).
    pub fn release(&mut self, texture: &T) {
        if let Some(index) = self.in_use.iter().position(|entry| &entry.texture == texture) {
            let active = self.in_use.swap_remove(index);
            self.in_use_bytes = self.in_use_bytes.saturating_sub(active.bytes);
            self.idle_bytes = self.idle_bytes.saturating_add(active.bytes);
            self.available
                .entry(active.key)
                .or_default()
                .push(IdleEntry {
                    texture: active.texture,
                    bytes: active.bytes,
                    last_used_frame: self.frame_index,
                });
        }
    }

    pub fn stats(&self) -> TexturePoolStats {
        let idle_textures = self.available.values().map(Vec::len).sum();
        TexturePoolStats {
            idle_bytes: self.idle_bytes,
            in_use_bytes: self.in_use_bytes,
            high_water_bytes: self.high_water_bytes,
            eviction_count: self.eviction_count,
            evicted_bytes: self.evicted_bytes,
            idle_budget_bytes: self.idle_budget_bytes,
            idle_textures,
            in_use_textures: self.in_use.len(),
            bucket_count: self.available.len(),
        }
    }

    fn evict_to_budget(&mut self, max_idle_bytes: u64) {
        if self.idle_bytes <= max_idle_bytes {
            return;
        }

        // Collect all idle candidates sorted by eviction priority:
        // 1. Sizes other than `preferred_size` are evicted first.
        // 2. Within that group, oldest `last_used_frame` (coldest) goes first.
        // 3. Ties broken by largest byte footprint first.
        let mut candidates: Vec<(bool, u64, u64, TextureKey, usize)> = Vec::new();
        for (&key, bucket) in &self.available {
            let is_preferred = self
                .preferred_size
                .is_some_and(|(w, h)| key.0 == w && key.1 == h);
            for (idx, entry) in bucket.iter().enumerate() {
                candidates.push((is_preferred, entry.last_used_frame, entry.bytes, key, idx));
            }
        }
        candidates.sort_by(|a, b| {
            a.0.cmp(&b.0)
                .then_with(|| a.1.cmp(&b.1))
                .then_with(|| b.2.cmp(&a.2))
        });

        let mut to_remove: HashMap<TextureKey, Vec<usize>> = HashMap::new();
        let mut remaining_idle = self.idle_bytes;
        for (_, _, bytes, key, idx) in candidates {
            if remaining_idle <= max_idle_bytes {
                break;
            }
            to_remove.entry(key).or_default().push(idx);
            remaining_idle = remaining_idle.saturating_sub(bytes);
        }

        for (key, mut indices) in to_remove {
            indices.sort_unstable_by(|a, b| b.cmp(a));
            if let Some(bucket) = self.available.get_mut(&key) {
                for idx in indices {
                    let evicted = bucket.swap_remove(idx);
                    evicted.texture.destroy_handle();
                    self.idle_bytes = self.idle_bytes.saturating_sub(evicted.bytes);
                    self.eviction_count = self.eviction_count.saturating_add(1);
                    self.evicted_bytes = self.evicted_bytes.saturating_add(evicted.bytes);
                }
                if bucket.is_empty() {
                    self.available.remove(&key);
                }
            }
        }
    }
}

#[derive(Default)]
pub struct TexturePool {
    core: TexturePoolCore<wgpu::Texture>,
}

impl TexturePool {
    pub fn recycle_frame(&mut self) {
        self.core.recycle_frame();
    }

    pub fn notify_resize(&mut self, width: u32, height: u32) {
        self.core.notify_resize(width, height);
    }

    pub fn set_idle_budget_bytes(&mut self, budget: u64) {
        self.core.set_idle_budget_bytes(budget);
    }

    pub fn trim_idle(&mut self, max_idle_bytes: u64) {
        self.core.trim_idle(max_idle_bytes);
    }

    pub fn stats(&self) -> TexturePoolStats {
        self.core.stats()
    }

    pub fn acquire(
        &mut self,
        context: &GpuContext,
        width: u32,
        height: u32,
        label: &'static str,
    ) -> wgpu::Texture {
        self.core
            .acquire_with(width, height, context.texture_format(), || {
                context.create_render_texture(width, height, label)
            })
    }

    /// Returns a texture acquired this frame to the pool early (its contents are
    /// no longer needed by any later operation of the frame).
    pub fn release(&mut self, texture: &wgpu::Texture) {
        self.core.release(texture);
    }
}

impl effects::TextureAllocator for TexturePool {
    fn acquire(&mut self, context: &GpuContext, width: u32, height: u32) -> wgpu::Texture {
        TexturePool::acquire(self, context, width, height, "effects-pass-output")
    }

    fn release(&mut self, texture: &wgpu::Texture) {
        TexturePool::release(self, texture);
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::rc::Rc;

    use super::*;

    #[derive(Clone)]
    struct MockTexture {
        id: u64,
        destroyed: Rc<Cell<bool>>,
    }

    impl PartialEq for MockTexture {
        fn eq(&self, other: &Self) -> bool {
            self.id == other.id
        }
    }

    impl PoolTexture for MockTexture {
        fn destroy_handle(&self) {
            self.destroyed.set(true);
        }
    }

    #[test]
    fn bounds_idle_bytes_across_30_sizes_repeated_three_times() {
        let budget = 256 * 1024 * 1024; // 256 MiB
        let mut pool: TexturePoolCore<MockTexture> = TexturePoolCore::with_budget(budget);
        let mut next_id = 1u64;
        let mut all_handles: Vec<MockTexture> = Vec::new();

        // 30 distinct dimensions including portrait and 4K (3840x2160)
        let sizes: Vec<(u32, u32)> = (0..30)
            .map(|i| match i {
                0 => (3840, 2160),
                1 => (2160, 3840),
                2 => (1920, 1080),
                3 => (1080, 1920),
                _ => (1280 + i * 64, 720 + i * 36),
            })
            .collect();

        let mut high_water_after_cycle_1 = 0;
        let mut high_water_after_cycle_2 = 0;

        for cycle in 0..3 {
            for &(w, h) in &sizes {
                pool.recycle_frame();
                pool.notify_resize(w, h);
                // Fixed 10-layer scene acquires ~6 concurrent working textures per frame
                for _ in 0..6 {
                    let handle = pool.acquire_with(w, h, wgpu::TextureFormat::Bgra8Unorm, || {
                        let t = MockTexture {
                            id: next_id,
                            destroyed: Rc::new(Cell::new(false)),
                        };
                        next_id += 1;
                        all_handles.push(t.clone());
                        t
                    });
                    // Verify active texture is never destroyed while in use
                    assert!(!handle.destroyed.get());
                }
            }
            // Final frame completes
            pool.recycle_frame();
            let stats = pool.stats();
            assert_eq!(stats.in_use_bytes, 0);
            assert!(
                stats.idle_bytes <= budget,
                "cycle {cycle}: idle_bytes {} exceeded budget {}",
                stats.idle_bytes,
                budget
            );
            if cycle == 0 {
                high_water_after_cycle_1 = stats.high_water_bytes;
            } else if cycle == 1 {
                high_water_after_cycle_2 = stats.high_water_bytes;
            }
        }

        let final_stats = pool.stats();
        assert!(final_stats.eviction_count > 0);
        assert!(final_stats.evicted_bytes > 0);
        assert!(final_stats.idle_bytes <= budget);
        // Second and third cycles plateau rather than growing unboundedly
        assert!(
            final_stats.high_water_bytes <= high_water_after_cycle_2 + 64 * 1024 * 1024,
            "high water grew across identical cycles: c1={high_water_after_cycle_1}, c2={high_water_after_cycle_2}, final={}",
            final_stats.high_water_bytes
        );

        let destroyed_count = all_handles.iter().filter(|h| h.destroyed.get()).count();
        assert_eq!(destroyed_count as u64, final_stats.eviction_count);
    }

    #[test]
    fn active_textures_are_exempt_until_retired_and_bytes_track_format() {
        let mut pool: TexturePoolCore<MockTexture> = TexturePoolCore::with_budget(1024);
        let t1 = pool.acquire_with(100, 100, wgpu::TextureFormat::Rgba16Float, || MockTexture {
            id: 1,
            destroyed: Rc::new(Cell::new(false)),
        });
        // 100 * 100 * 8 bytes = 80_000 bytes (RGBA16F is 8 Bpp)
        assert_eq!(pool.stats().in_use_bytes, 80_000);
        assert_eq!(pool.stats().idle_bytes, 0);

        // Even with budget 1024, active texture is exempt while in use
        pool.trim_idle(0);
        assert!(!t1.destroyed.get());
        assert_eq!(pool.stats().in_use_bytes, 80_000);

        // After retirement, exceeds budget -> evicted and destroyed
        pool.recycle_frame();
        assert!(t1.destroyed.get());
        assert_eq!(pool.stats().in_use_bytes, 0);
        assert_eq!(pool.stats().idle_bytes, 0);
        assert_eq!(pool.stats().eviction_count, 1);
        assert_eq!(pool.stats().evicted_bytes, 80_000);
    }
}
