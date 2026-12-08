use gpu::{GpuContext, wgpu};
use js_sys::{Promise, Uint8Array};
use wasm_bindgen::{JsCast, JsValue, closure::Closure};
use wasm_bindgen_futures::JsFuture;

pub struct AlphaReadback {
    pub size: (u32, u32),
    buffer: wgpu::Buffer,
    pitch: u32,
    scaled: Option<wgpu::Texture>,
}

impl AlphaReadback {
    pub fn new(context: &GpuContext, width: u32, height: u32) -> Result<Self, JsValue> {
        let limits = context.device().limits();
        if width == 0
            || height == 0
            || width > limits.max_texture_dimension_2d
            || height > limits.max_texture_dimension_2d
        {
            return Err(JsValue::from_str("The transparent export exceeds the GPU's frame size."));
        }
        let pitch = (width * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let bytes = u64::from(pitch) * u64::from(height);
        if bytes > limits.max_buffer_size {
            return Err(JsValue::from_str("The transparent frame exceeds the GPU's readback size."));
        }
        let buffer = context.device().create_buffer(&wgpu::BufferDescriptor {
            label: Some("alpha-export-readback"),
            size: bytes,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        Ok(Self { buffer, pitch, size: (width, height), scaled: None })
    }

    pub fn copy_frame(
        &mut self,
        context: &GpuContext,
        frame: &wgpu::Texture,
    ) -> PendingAlphaFrame {
        let (width, height) = self.size;
        let mut encoder = context.device().create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("alpha-export-copy"),
        });
        let source = if frame.width() != width || frame.height() != height {
            let scaled = self.scaled.get_or_insert_with(|| {
                context.create_render_texture(width, height, "alpha-export-scaled")
            });
            let view = scaled.create_view(&wgpu::TextureViewDescriptor::default());
            // Scale while RGB is still premultiplied so transparent edges do not pick up a halo.
            context.encode_texture_blit_to_view(&mut encoder, frame, &view, "alpha-export-resize");
            scaled
        } else {
            frame
        };
        encoder.copy_texture_to_buffer(
            source.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &self.buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(self.pitch),
                    rows_per_image: Some(height),
                },
            },
            wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        );
        context.queue().submit([encoder.finish()]);

        let ready = Promise::new(&mut |resolve, reject| {
            self.buffer.slice(..).map_async(wgpu::MapMode::Read, move |result| {
                match result {
                    Ok(()) => { let _ = resolve.call0(&JsValue::UNDEFINED); }
                    Err(error) => { let _ = reject.call1(&JsValue::UNDEFINED, &JsValue::from_str(&error.to_string())); }
                }
            });
        });
        // WebGPU maps asynchronously. This poll also serves the WebGL fallback's queued callback.
        let _ = context.device().poll(wgpu::PollType::Poll);
        PendingAlphaFrame {
            ready,
            buffer: self.buffer.clone(),
            pitch: self.pitch as usize,
            row_bytes: width as usize * 4,
            bgra: context.texture_format() == wgpu::TextureFormat::Bgra8Unorm,
            gl_device: (!context.supports_surface_rendering()).then(|| context.device().clone()),
        }
    }
}

pub struct PendingAlphaFrame {
    ready: Promise,
    buffer: wgpu::Buffer,
    pitch: usize,
    row_bytes: usize,
    bgra: bool,
    gl_device: Option<wgpu::Device>,
}

impl PendingAlphaFrame {
    pub async fn read(self) -> Result<Uint8Array, JsValue> {
        // wgpu's WebGL backend only delivers map callbacks during a device poll. The
        // translated GPU work may still be in flight when the first poll returns.
        let poll = self.gl_device.map(WebGlPoll::start).transpose()?;
        let result = JsFuture::from(self.ready).await;
        drop(poll);
        result?;
        let mapped = self.buffer.slice(..).get_mapped_range();
        let mut rgba = Vec::with_capacity(mapped.len() / self.pitch * self.row_bytes);
        for row in mapped.chunks_exact(self.pitch) {
            rgba.extend_from_slice(&row[..self.row_bytes]);
        }
        drop(mapped);
        self.buffer.unmap();

        // FFmpeg accepts straight RGBA, while the compositing texture stores premultiplied RGB.
        for pixel in rgba.chunks_exact_mut(4) {
            if self.bgra {
                pixel.swap(0, 2);
            }
            let alpha = u16::from(pixel[3]);
            match alpha {
                0 => pixel[..3].fill(0),
                255 => {}
                _ => {
                    for channel in &mut pixel[..3] {
                        *channel = ((u16::from(*channel) * 255 + alpha / 2) / alpha).min(255) as u8;
                    }
                }
            }
        }
        Ok(Uint8Array::from(rgba.as_slice()))
    }
}

struct WebGlPoll {
    window: web_sys::Window,
    handle: i32,
    _callback: Closure<dyn FnMut()>,
}

impl WebGlPoll {
    fn start(device: wgpu::Device) -> Result<Self, JsValue> {
        let window = web_sys::window().ok_or_else(|| JsValue::from_str("Window unavailable."))?;
        let callback = Closure::<dyn FnMut()>::new(move || {
            let _ = device.poll(wgpu::PollType::Poll);
        });
        let handle = window.set_interval_with_callback_and_timeout_and_arguments_0(
            callback.as_ref().unchecked_ref(),
            4,
        )?;
        Ok(Self { window, handle, _callback: callback })
    }
}

impl Drop for WebGlPoll {
    fn drop(&mut self) {
        self.window.clear_interval_with_handle(self.handle);
    }
}
