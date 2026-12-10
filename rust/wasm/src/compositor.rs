#![cfg(target_arch = "wasm32")]

use std::{cell::RefCell, thread::LocalKey};

use compositor::{Compositor, FrameDescriptor, RenderFrameOptions};
use gpu::{GpuContext, wgpu};
use js_sys::{Object, Uint8Array};
use wasm_bindgen::{JsCast, JsValue, prelude::wasm_bindgen};

use crate::alpha::AlphaReadback;
use crate::gpu::{
    UploadSource, import_canvas_texture, read_serde_property, read_u32_property,
    read_upload_source_property, with_gpu_runtime,
};
use crate::perf;

struct CompositorRuntime {
    canvas: web_sys::HtmlCanvasElement,
    compositor: Compositor,
    surface: wgpu::Surface<'static>,
    surface_size: (u32, u32),
    alpha_readback: Option<AlphaReadback>,
}

thread_local! {
    static COMPOSITOR_RUNTIME: RefCell<Option<CompositorRuntime>> = const { RefCell::new(None) };
    static EXPORT_RUNTIME: RefCell<Option<CompositorRuntime>> = const { RefCell::new(None) };
    static EXPORT_GL_CONTEXT: RefCell<Option<GpuContext>> = const { RefCell::new(None) };
}

fn slot(background: Option<bool>) -> &'static LocalKey<RefCell<Option<CompositorRuntime>>> {
    if background == Some(true) { &EXPORT_RUNTIME } else { &COMPOSITOR_RUNTIME }
}

fn with_context<T>(background: Option<bool>, action: impl FnOnce(&GpuContext) -> Result<T, JsValue>) -> Result<T, JsValue> {
    if background == Some(true) && EXPORT_GL_CONTEXT.with(|context| context.borrow().is_some()) {
        return EXPORT_GL_CONTEXT.with(|context| {
            let context = context.borrow();
            action(context.as_ref().expect("checked above"))
        });
    }
    with_gpu_runtime(|runtime| {
        if background == Some(true) && !runtime.context.supports_surface_rendering() {
            return Err(JsValue::from_str("The export graphics context was not prepared."));
        }
        action(&runtime.context)
    })
}

/// WebGPU can use the same device for separate surfaces. WebGL devices are bound to their canvas.
#[wasm_bindgen(js_name = prepareExportCompositor)]
pub async fn prepare_export_compositor() -> Result<(), JsValue> {
    let needs_context = with_gpu_runtime(|runtime| Ok(!runtime.context.supports_surface_rendering()))?;
    if needs_context && !EXPORT_GL_CONTEXT.with(|context| context.borrow().is_some()) {
        let context = GpuContext::new().await.map_err(|error| JsValue::from_str(&error.to_string()))?;
        EXPORT_GL_CONTEXT.with(|export| export.replace(Some(context)));
    }
    Ok(())
}

#[wasm_bindgen(js_name = disposeExportCompositor)]
pub fn dispose_export_compositor() {
    EXPORT_RUNTIME.with(|runtime| runtime.replace(None));
    EXPORT_GL_CONTEXT.with(|context| context.replace(None));
}

#[wasm_bindgen(js_name = initCompositor)]
pub fn init_compositor(width: u32, height: u32, background: Option<bool>) -> Result<(), JsValue> {
    with_context(background, |context| {
        // On WebGL, wgpu is bound to a specific canvas; reuse it so the UI
        // can mount the output directly instead of copying pixels through
        // an intermediate 2D canvas every frame. On WebGPU, surface rendering
        // works against any canvas so we create a fresh one.
        let canvas = if let Some(gl_canvas) = context.gl_canvas() {
            gl_canvas.clone()
        } else {
            let document = web_sys::window()
                .and_then(|window| window.document())
                .ok_or_else(|| JsValue::from_str("Document is not available"))?;
            document
                .create_element("canvas")?
                .dyn_into::<web_sys::HtmlCanvasElement>()
                .map_err(|_| JsValue::from_str("Failed to create compositor canvas"))?
        };
        canvas.set_width(width);
        canvas.set_height(height);

        let compositor = Compositor::new(context);
        let surface = context
            .instance()
            .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
            .map_err(|error| JsValue::from_str(&error.to_string()))?;
        context
            .configure_surface(&surface, width, height)
            .map_err(|error| JsValue::from_str(&error.to_string()))?;

        slot(background).with(|runtime| {
            runtime.replace(Some(CompositorRuntime {
                canvas,
                compositor,
                surface,
                surface_size: (width, height),
                alpha_readback: None,
            }));
        });

        Ok(())
    })
}

#[wasm_bindgen(js_name = resizeCompositor)]
pub fn resize_compositor(width: u32, height: u32, background: Option<bool>) -> Result<(), JsValue> {
    with_context(background, |context| {
        slot(background).with(|runtime| {
            let mut borrow = runtime.borrow_mut();
            let Some(runtime) = borrow.as_mut() else {
                return Err(JsValue::from_str(
                    "Compositor is not initialized. Call initCompositor() first.",
                ));
            };
            runtime.canvas.set_width(width);
            runtime.canvas.set_height(height);
            if runtime.surface_size != (width, height) {
                context
                    .configure_surface(&runtime.surface, width, height)
                    .map_err(|error| JsValue::from_str(&error.to_string()))?;
                runtime.surface_size = (width, height);
                runtime.compositor.notify_resize(width, height);
            }
            Ok(())
        })
    })
}

#[wasm_bindgen(js_name = getCompositorCanvas)]
pub fn get_compositor_canvas(background: Option<bool>) -> Result<web_sys::HtmlCanvasElement, JsValue> {
    slot(background).with(|runtime| {
        let borrow = runtime.borrow();
        let Some(runtime) = borrow.as_ref() else {
            return Err(JsValue::from_str(
                "Compositor is not initialized. Call initCompositor() first.",
            ));
        };
        Ok(runtime.canvas.clone())
    })
}

#[wasm_bindgen(js_name = uploadTexture)]
pub fn upload_texture(options: JsValue, background: Option<bool>) -> Result<(), JsValue> {
    let UploadTextureOptions {
        id,
        source,
        width,
        height,
    } = parse_upload_texture_options(options)?;

    with_context(background, |context| {
        slot(background).with(|runtime| {
            let mut borrow = runtime.borrow_mut();
            let Some(runtime) = borrow.as_mut() else {
                return Err(JsValue::from_str(
                    "Compositor is not initialized. Call initCompositor() first.",
                ));
            };

            if context.supports_surface_rendering() {
                // WebGPU: copy straight from the source and reuse the texture when the
                // size is unchanged (was: a new GPU texture for every video frame).
                if let Some(existing) = runtime
                    .compositor
                    .texture(&id)
                    .filter(|texture| texture.width() == width && texture.height() == height)
                {
                    context.copy_external_image_into_texture(source.to_external(), existing, width, height);
                    return Ok(());
                }
                let texture = context.create_render_texture(width, height, "compositor-upload-texture");
                context.copy_external_image_into_texture(source.to_external(), &texture, width, height);
                runtime.compositor.upsert_texture(id, texture);
                return Ok(());
            }

            // WebGL fallback reads pixels through a 2D context: OffscreenCanvas only.
            let UploadSource::Offscreen(canvas) = &source else {
                return Err(JsValue::from_str(
                    "uploadTexture: this GPU backend needs an OffscreenCanvas source",
                ));
            };
            let texture = import_canvas_texture(
                context,
                canvas,
                width,
                height,
                "compositor-upload-texture",
            );
            runtime.compositor.upsert_texture(id, texture);
            Ok(())
        })
    })
}

#[wasm_bindgen(js_name = releaseTexture)]
pub fn release_texture(id: String, background: Option<bool>) -> Result<(), JsValue> {
    slot(background).with(|runtime| {
        let mut borrow = runtime.borrow_mut();
        let Some(runtime) = borrow.as_mut() else {
            return Err(JsValue::from_str(
                "Compositor is not initialized. Call initCompositor() first.",
            ));
        };
        runtime.compositor.release_texture(&id);
        Ok(())
    })
}

#[wasm_bindgen(js_name = renderFrame)]
pub fn render_frame(options: JsValue, background: Option<bool>) -> Result<(), JsValue> {
    perf::reset();

    let t_deserialize = perf::now_ms();
    let frame: FrameDescriptor = serde_wasm_bindgen::from_value(options)
        .map_err(|error| JsValue::from_str(&format!("Invalid frame descriptor: {error}")))?;
    perf::record("wasm.deserialize", perf::now_ms() - t_deserialize);

    with_context(background, |context| {
        slot(background).with(|runtime| {
            let mut borrow = runtime.borrow_mut();
            let Some(runtime) = borrow.as_mut() else {
                return Err(JsValue::from_str(
                    "Compositor is not initialized. Call initCompositor() first.",
                ));
            };

            if runtime.surface_size != (frame.width, frame.height) {
                runtime.canvas.set_width(frame.width);
                runtime.canvas.set_height(frame.height);
                let t_surface = perf::now_ms();
                context
                    .configure_surface(&runtime.surface, frame.width, frame.height)
                    .map_err(|error| JsValue::from_str(&error.to_string()))?;
                perf::record("wasm.surfaceConfigure", perf::now_ms() - t_surface);
                runtime.surface_size = (frame.width, frame.height);
                runtime.compositor.notify_resize(frame.width, frame.height);
            }

            if context.supports_surface_rendering() {
                let t_render = perf::now_ms();
                let result = runtime
                    .compositor
                    .render_frame(
                        context,
                        RenderFrameOptions {
                            frame: &frame,
                            surface: &runtime.surface,
                        },
                    )
                    .map_err(|error| JsValue::from_str(&error.to_string()));
                perf::record("wasm.renderFrameToSurface", perf::now_ms() - t_render);
                result
            } else {
                // WebGL still needs a separate composition pass, but the output
                // surface is now persistent just like the WebGPU path.
                let t_composite = perf::now_ms();
                let texture = runtime
                    .compositor
                    .render_frame_to_texture(context, &frame)
                    .map_err(|error| JsValue::from_str(&error.to_string()))?;
                perf::record("wasm.compositeToTexture", perf::now_ms() - t_composite);

                let t_present = perf::now_ms();
                context
                    .present_texture_to_surface(&texture, &runtime.surface)
                    .map_err(|error| JsValue::from_str(&error.to_string()))?;
                perf::record("wasm.presentToSurface", perf::now_ms() - t_present);

                Ok(())
            }
        })
    })
}

#[wasm_bindgen(js_name = renderAlphaFrame)]
pub async fn render_alpha_frame(options: JsValue, width: u32, height: u32, background: Option<bool>) -> Result<Uint8Array, JsValue> {
    let mut frame: FrameDescriptor = serde_wasm_bindgen::from_value(options)
        .map_err(|error| JsValue::from_str(&format!("Invalid frame descriptor: {error}")))?;
    frame.clear.color = [0.0; 4];

    let pending = with_context(background, |context| {
        slot(background).with(|runtime| {
            let mut runtime = runtime.borrow_mut();
            let runtime = runtime.as_mut().ok_or_else(|| JsValue::from_str("Compositor is not initialized."))?;
            if !matches!(&runtime.alpha_readback, Some(readback) if readback.size == (width, height)) {
                runtime.alpha_readback = Some(AlphaReadback::new(context, width, height)?);
            }
            let texture = runtime.compositor.render_frame_to_texture(context, &frame)
                .map_err(|error| JsValue::from_str(&error.to_string()))?;
            Ok(runtime.alpha_readback.as_mut().expect("configured above").copy_frame(context, &texture))
        })
    })?;
    pending.read().await
}

#[wasm_bindgen(js_name = releaseAlphaFrameBuffer)]
pub fn release_alpha_frame_buffer(background: Option<bool>) {
    slot(background).with(|runtime| {
        if let Some(runtime) = runtime.borrow_mut().as_mut() {
            runtime.alpha_readback = None;
        }
    });
}

#[wasm_bindgen(js_name = getCompositorPoolStats)]
pub fn get_compositor_pool_stats(background: Option<bool>) -> Result<JsValue, JsValue> {
    slot(background).with(|runtime| {
        let borrow = runtime.borrow();
        let Some(runtime) = borrow.as_ref() else {
            return Ok(JsValue::NULL);
        };
        serde_wasm_bindgen::to_value(&runtime.compositor.pool_stats())
            .map_err(|error| JsValue::from_str(&error.to_string()))
    })
}

#[wasm_bindgen(js_name = setCompositorIdleBudget)]
pub fn set_compositor_idle_budget(budget_bytes: f64, background: Option<bool>) {
    let clamped = if budget_bytes.is_finite() && budget_bytes >= 0.0 {
        budget_bytes as u64
    } else {
        0
    };
    slot(background).with(|runtime| {
        if let Some(runtime) = runtime.borrow_mut().as_mut() {
            runtime.compositor.set_idle_budget_bytes(clamped);
        }
    });
}

#[wasm_bindgen(js_name = trimCompositorPool)]
pub fn trim_compositor_pool(max_idle_bytes: f64, background: Option<bool>) {
    let clamped = if max_idle_bytes.is_finite() && max_idle_bytes >= 0.0 {
        max_idle_bytes as u64
    } else {
        0
    };
    slot(background).with(|runtime| {
        if let Some(runtime) = runtime.borrow_mut().as_mut() {
            runtime.compositor.trim_pool(clamped);
        }
    });
}

#[derive(Debug)]
struct UploadTextureOptions {
    id: String,
    source: UploadSource,
    width: u32,
    height: u32,
}

fn parse_upload_texture_options(value: JsValue) -> Result<UploadTextureOptions, JsValue> {
    let object: Object = value
        .dyn_into()
        .map_err(|_| JsValue::from_str("uploadTexture expects an options object"))?;

    Ok(UploadTextureOptions {
        id: read_serde_property(&object, "id")?,
        source: read_upload_source_property(&object, "source")?,
        width: read_u32_property(&object, "width")?,
        height: read_u32_property(&object, "height")?,
    })
}
