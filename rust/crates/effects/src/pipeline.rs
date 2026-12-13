use std::cell::RefCell;
use std::collections::HashMap;

use bytemuck::{Pod, Zeroable};
use gpu::{FULLSCREEN_SHADER_SOURCE, GpuContext, wgpu};
use thiserror::Error;
use wgpu::util::DeviceExt;

use crate::registry::{lookup_shader, shader_version};
use crate::{EffectPass, UniformValue};

/// Source of render targets for effect passes. The compositor plugs in its
/// per-frame texture pool; standalone callers use `FreshTextures`.
pub trait TextureAllocator {
    fn acquire(&mut self, context: &GpuContext, width: u32, height: u32) -> wgpu::Texture;
    /// Called when an intermediate pass output is no longer needed in this frame.
    fn release(&mut self, _texture: &wgpu::Texture) {}
}

pub struct FreshTextures;

impl TextureAllocator for FreshTextures {
    fn acquire(&mut self, context: &GpuContext, width: u32, height: u32) -> wgpu::Texture {
        context.create_render_texture(width, height, "effects-pass-output")
    }
}

pub struct ApplyEffectsOptions<'a> {
    pub source: &'a wgpu::Texture,
    /// Bound as `orig` (defaults to `source`). Transitions pass the "to" layer here.
    pub orig: Option<&'a wgpu::Texture>,
    pub width: u32,
    pub height: u32,
    pub passes: &'a [EffectPass],
    /// Resolves `EffectPass::textures` ids (LUT strips etc.).
    pub textures: &'a dyn Fn(&str) -> Option<wgpu::Texture>,
    /// When true (final/export renders), missing shaders or unresolved required
    /// auxiliary textures fail with a typed error instead of being skipped.
    pub strict: bool,
}

struct CachedPipeline {
    version: u64,
    pipeline: wgpu::RenderPipeline,
}

pub struct EffectPipeline {
    uniform_bind_group_layout: wgpu::BindGroupLayout,
    aux_bind_group_layout: wgpu::BindGroupLayout,
    pipeline_layout: wgpu::PipelineLayout,
    vertex_shader_module: wgpu::ShaderModule,
    pipelines: RefCell<HashMap<String, CachedPipeline>>,
    dummy_texture: wgpu::Texture,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum EffectsError {
    #[error("At least one effect pass is required")]
    MissingEffectPasses,
    #[error("Unknown effect shader '{shader}'")]
    UnknownEffectShader { shader: String },
    #[error("Missing required auxiliary texture '{texture_id}' for shader '{shader}'")]
    MissingAuxTexture { shader: String, texture_id: String },
}

/// Validates that all passes in `passes` have registered shaders and resolvable
/// auxiliary textures when `strict` is enabled.
pub fn validate_strict_passes(
    passes: &[EffectPass],
    has_shader: &dyn Fn(&str) -> bool,
    has_texture: &dyn Fn(&str) -> bool,
) -> Result<(), EffectsError> {
    for pass in passes {
        if !has_shader(&pass.shader) {
            return Err(EffectsError::UnknownEffectShader {
                shader: pass.shader.clone(),
            });
        }
        for slot in pass.textures.iter().take(2) {
            let Some(texture_id) = slot.as_deref() else {
                // Explicitly unbound optional aux slot (`None`): allowed in strict mode (RF-01).
                continue;
            };
            if texture_id.is_empty() || !has_texture(texture_id) {
                return Err(EffectsError::MissingAuxTexture {
                    shader: pass.shader.clone(),
                    texture_id: texture_id.to_string(),
                });
            }
        }
    }
    Ok(())
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct FxUniforms {
    resolution: [f32; 2],
    time: f32,
    progress: f32,
    frame: f32,
    _pad: [f32; 3],
    params: [[f32; 4]; 8],
}

fn texture_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            multisampled: false,
            view_dimension: wgpu::TextureViewDimension::D2,
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
        },
        count: None,
    }
}

impl EffectPipeline {
    pub fn new(context: &GpuContext) -> Self {
        let device = context.device();
        let uniform_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("effects-uniform-bind-group-layout"),
                entries: &[wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                }],
            });
        let aux_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("effects-aux-bind-group-layout"),
                entries: &[texture_entry(0), texture_entry(1), texture_entry(2)],
            });
        let vertex_shader_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("effects-fullscreen-shader"),
            source: wgpu::ShaderSource::Wgsl(FULLSCREEN_SHADER_SOURCE.into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("effects-pipeline-layout"),
            bind_group_layouts: &[
                Some(context.texture_sampler_bind_group_layout()),
                Some(&uniform_bind_group_layout),
                Some(&aux_bind_group_layout),
            ],
            immediate_size: 0,
        });
        let dummy_texture = context.create_render_texture(1, 1, "effects-dummy-texture");
        context.queue().write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &dummy_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &[0, 0, 0, 0],
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(4),
                rows_per_image: Some(1),
            },
            wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
        );

        Self {
            uniform_bind_group_layout,
            aux_bind_group_layout,
            pipeline_layout,
            vertex_shader_module,
            pipelines: RefCell::new(HashMap::new()),
            dummy_texture,
        }
    }

    /// Lazily compiles (and caches) the pipeline for a shader id.
    fn pipeline_for(&self, context: &GpuContext, shader: &str) -> Option<wgpu::RenderPipeline> {
        let version = shader_version(shader)?;
        if let Some(cached) = self.pipelines.borrow().get(shader)
            && cached.version == version
        {
            return Some(cached.pipeline.clone());
        }
        let (source, version) = lookup_shader(shader)?;
        let device = context.device();
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("effects-shader"),
            source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("effects-pipeline"),
            layout: Some(&self.pipeline_layout),
            vertex: wgpu::VertexState {
                module: &self.vertex_shader_module,
                entry_point: Some("vertex_main"),
                buffers: &[wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<[f32; 2]>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &[wgpu::VertexAttribute {
                        format: wgpu::VertexFormat::Float32x2,
                        offset: 0,
                        shader_location: 0,
                    }],
                }],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fragment_main"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: context.texture_format(),
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        });
        self.pipelines.borrow_mut().insert(
            shader.to_string(),
            CachedPipeline {
                version,
                pipeline: pipeline.clone(),
            },
        );
        Some(pipeline)
    }

    /// Standalone application (effect thumbnails). Returns the source when no
    /// pass could run.
    pub fn apply(
        &self,
        context: &GpuContext,
        options: ApplyEffectsOptions<'_>,
    ) -> Result<wgpu::Texture, EffectsError> {
        let mut encoder =
            context
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("effects-command-encoder"),
                });
        let source = options.source.clone();
        let output =
            self.apply_with_encoder(context, &mut encoder, &mut FreshTextures, options)?;
        context.queue().submit([encoder.finish()]);
        Ok(output.unwrap_or(source))
    }

    /// Records all passes. Returns `None` when no pass ran (unknown shaders are
    /// skipped instead of failing the whole frame).
    pub fn apply_with_encoder(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        allocator: &mut dyn TextureAllocator,
        ApplyEffectsOptions {
            source,
            orig,
            width,
            height,
            passes,
            textures,
            strict,
        }: ApplyEffectsOptions<'_>,
    ) -> Result<Option<wgpu::Texture>, EffectsError> {
        let orig_texture = orig.unwrap_or(source);
        let orig_view = orig_texture.create_view(&wgpu::TextureViewDescriptor::default());
        let mut current_texture: Option<wgpu::Texture> = None;

        for pass in passes {
            let Some(pipeline) = self.pipeline_for(context, &pass.shader) else {
                if strict {
                    return Err(EffectsError::UnknownEffectShader {
                        shader: pass.shader.clone(),
                    });
                }
                continue;
            };
            let mut aux: Vec<wgpu::Texture> = Vec::with_capacity(2);
            for index in 0..2 {
                if let Some(Some(id)) = pass.textures.get(index) {
                    if id.is_empty() {
                        if strict {
                            return Err(EffectsError::MissingAuxTexture {
                                shader: pass.shader.clone(),
                                texture_id: String::new(),
                            });
                        }
                        aux.push(self.dummy_texture.clone());
                        continue;
                    }
                    match textures(id) {
                        Some(tex) => aux.push(tex),
                        None if strict => {
                            return Err(EffectsError::MissingAuxTexture {
                                shader: pass.shader.clone(),
                                texture_id: id.clone(),
                            });
                        }
                        None => aux.push(self.dummy_texture.clone()),
                    }
                } else {
                    aux.push(self.dummy_texture.clone());
                }
            }
            let input_texture = current_texture.as_ref().unwrap_or(source);
            let output_texture = allocator.acquire(context, width, height);
            let input_view = input_texture.create_view(&wgpu::TextureViewDescriptor::default());
            let output_view = output_texture.create_view(&wgpu::TextureViewDescriptor::default());
            let aux0_view = aux[0].create_view(&wgpu::TextureViewDescriptor::default());
            let aux1_view = aux[1].create_view(&wgpu::TextureViewDescriptor::default());

            let device = context.device();
            let texture_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("effects-texture-bind-group"),
                layout: context.texture_sampler_bind_group_layout(),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&input_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(context.linear_sampler()),
                    },
                ],
            });
            let uniform_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("effects-uniform-buffer"),
                contents: bytemuck::bytes_of(&pack_effect_uniforms(pass, width, height)),
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            });
            let uniform_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("effects-uniform-bind-group"),
                layout: &self.uniform_bind_group_layout,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                }],
            });
            let aux_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("effects-aux-bind-group"),
                layout: &self.aux_bind_group_layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&orig_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&aux0_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(&aux1_view),
                    },
                ],
            });

            {
                let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("effects-render-pass"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &output_view,
                        resolve_target: None,
                        depth_slice: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                            store: wgpu::StoreOp::Store,
                        },
                    })],
                    depth_stencil_attachment: None,
                    occlusion_query_set: None,
                    timestamp_writes: None,
                    multiview_mask: None,
                });
                render_pass.set_pipeline(&pipeline);
                render_pass.set_vertex_buffer(0, context.fullscreen_quad().slice(..));
                render_pass.set_bind_group(0, &texture_bind_group, &[]);
                render_pass.set_bind_group(1, &uniform_bind_group, &[]);
                render_pass.set_bind_group(2, &aux_bind_group, &[]);
                render_pass.draw(0..6, 0..1);
            }

            if let Some(previous) = current_texture.replace(output_texture) {
                allocator.release(&previous);
            }
        }

        Ok(current_texture)
    }
}

fn first_number(value: &UniformValue) -> f32 {
    match value {
        UniformValue::Number(n) => *n,
        UniformValue::Vector(v) => v.first().copied().unwrap_or(0.0),
    }
}

fn pack_effect_uniforms(pass: &EffectPass, width: u32, height: u32) -> FxUniforms {
    let mut uniforms = FxUniforms {
        resolution: [width as f32, height as f32],
        time: 0.0,
        progress: 0.0,
        frame: 0.0,
        _pad: [0.0; 3],
        params: [[0.0; 4]; 8],
    };
    for (name, value) in &pass.uniforms {
        match name.as_str() {
            "u_time" => uniforms.time = first_number(value),
            "u_progress" => uniforms.progress = first_number(value),
            "u_frame" => uniforms.frame = first_number(value),
            "u_params" => {
                let values: &[f32] = match value {
                    UniformValue::Number(n) => std::slice::from_ref(n),
                    UniformValue::Vector(v) => v.as_slice(),
                };
                for (index, v) in values.iter().take(32).enumerate() {
                    uniforms.params[index / 4][index % 4] = *v;
                }
            }
            // Legacy gaussian-blur uniforms → params[0].
            "u_sigma" => uniforms.params[0][0] = first_number(value),
            "u_step" => uniforms.params[0][1] = first_number(value),
            "u_direction" => {
                if let UniformValue::Vector(v) = value {
                    uniforms.params[0][2] = v.first().copied().unwrap_or(0.0);
                    uniforms.params[0][3] = v.get(1).copied().unwrap_or(0.0);
                }
            }
            _ => {}
        }
    }
    uniforms
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strict_validation_rejects_missing_shader_and_missing_aux_texture() {
        let missing_shader_pass = EffectPass {
            shader: "studio.missing.fx".to_string(),
            uniforms: HashMap::new(),
            textures: vec![],
        };
        let err = validate_strict_passes(
            &[missing_shader_pass],
            &|id| id == "gaussian-blur",
            &|_| true,
        )
        .unwrap_err();
        assert_eq!(
            err,
            EffectsError::UnknownEffectShader {
                shader: "studio.missing.fx".to_string(),
            }
        );

        let missing_lut_pass = EffectPass {
            shader: "gaussian-blur".to_string(),
            uniforms: HashMap::new(),
            textures: vec![Some("lut:custom:deadbeef".to_string())],
        };
        let err = validate_strict_passes(
            &[missing_lut_pass],
            &|id| id == "gaussian-blur",
            &|id| id == "lut:present",
        )
        .unwrap_err();
        assert_eq!(
            err,
            EffectsError::MissingAuxTexture {
                shader: "gaussian-blur".to_string(),
                texture_id: "lut:custom:deadbeef".to_string(),
            }
        );

        let valid_pass = EffectPass {
            shader: "gaussian-blur".to_string(),
            uniforms: HashMap::new(),
            textures: vec![Some("lut:present".to_string())],
        };
        assert!(
            validate_strict_passes(
                &[valid_pass],
                &|id| id == "gaussian-blur",
                &|id| id == "lut:present",
            )
            .is_ok()
        );
    }

    #[test]
    fn strict_validation_allows_unbound_optional_slot_and_still_rejects_missing_lut_or_placeholder() {
        // RF-01: Grade LUT on aux1 with neutral curves (`None` on aux0) passes strict validation.
        let grade_neutral_curves = EffectPass {
            shader: "studio.grade".to_string(),
            uniforms: HashMap::new(),
            textures: vec![None, Some("lut:look:clean".to_string())],
        };
        assert!(
            validate_strict_passes(
                &[grade_neutral_curves],
                &|id| id == "studio.grade",
                &|id| id == "lut:look:clean",
            )
            .is_ok()
        );

        // Real missing LUT on aux1 MUST still fail strict validation even when aux0 is `None`.
        let grade_missing_lut = EffectPass {
            shader: "studio.grade".to_string(),
            uniforms: HashMap::new(),
            textures: vec![None, Some("lut:custom:missing".to_string())],
        };
        assert_eq!(
            validate_strict_passes(
                &[grade_missing_lut],
                &|id| id == "studio.grade",
                &|id| id == "lut:look:clean",
            )
            .unwrap_err(),
            EffectsError::MissingAuxTexture {
                shader: "studio.grade".to_string(),
                texture_id: "lut:custom:missing".to_string(),
            }
        );

        // Legacy placeholder string ("grade:none") and empty string ("") are NOT special-cased:
        // both remain rejected as missing required textures in strict mode.
        for bad_id in ["grade:none", ""] {
            let legacy_placeholder = EffectPass {
                shader: "studio.grade".to_string(),
                uniforms: HashMap::new(),
                textures: vec![Some(bad_id.to_string()), Some("lut:look:clean".to_string())],
            };
            assert_eq!(
                validate_strict_passes(
                    &[legacy_placeholder],
                    &|id| id == "studio.grade",
                    &|id| id == "lut:look:clean",
                )
                .unwrap_err(),
                EffectsError::MissingAuxTexture {
                    shader: "studio.grade".to_string(),
                    texture_id: bad_id.to_string(),
                }
            );
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn gpu_strict_and_preview_match_with_unbound_aux0_and_lut_on_aux1() {
        use std::future::Future;
        use std::pin::Pin;
        use std::sync::{Arc, Condvar, Mutex};
        use std::task::{Context, Poll, Wake, Waker};

        struct ThreadWaker(Mutex<bool>, Condvar);
        impl Wake for ThreadWaker {
            fn wake(self: Arc<Self>) {
                *self.0.lock().unwrap() = true;
                self.1.notify_one();
            }
        }
        fn block_on<F: Future>(fut: F) -> F::Output {
            let mut fut = Pin::from(Box::new(fut));
            let state = Arc::new(ThreadWaker(Mutex::new(false), Condvar::new()));
            let waker = Waker::from(state.clone());
            let mut cx = Context::from_waker(&waker);
            loop {
                match fut.as_mut().poll(&mut cx) {
                    Poll::Ready(val) => return val,
                    Poll::Pending => {
                        let mut ready = state.0.lock().unwrap();
                        while !*ready {
                            ready = state.1.wait(ready).unwrap();
                        }
                        *ready = false;
                    }
                }
            }
        }

        let Ok(context) = block_on(GpuContext::new()) else {
            // Headless environment without a GPU adapter: unit strict validation above still ran.
            return;
        };

        // Register a shader matching Grade's aux1 LUT sampling contract (aux0 untouched when neutral).
        let shader_id = "test.rf01.grade_lut_aux1";
        crate::registry::register_effect_shader(
            shader_id,
            r#"
fn effect(uv: vec2f) -> vec4f {
    let c = clamp(src(uv).rgb, vec3f(0.0), vec3f(1.0));
    let r = i32(round(c.r));
    let g = i32(round(c.g));
    let b = i32(round(c.b));
    let mapped = textureLoad(aux1_tex, vec2i(b * 2 + r, g), 0).rgb;
    return vec4f(mapped, 1.0);
}
"#,
        )
        .expect("register test LUT shader");

        let pipeline = EffectPipeline::new(&context);

        // Source 4x4 red image (in context.texture_format(): Bgra8Unorm on Metal, Rgba8Unorm on GL).
        let is_bgra = context.texture_format() == wgpu::TextureFormat::Bgra8Unorm;
        let source = context.create_render_texture(4, 4, "rf01-src");
        let mut src_pixels = vec![0u8; 4 * 4 * 4];
        for px in src_pixels.chunks_exact_mut(4) {
            if is_bgra {
                px.copy_from_slice(&[0, 0, 255, 255]); // B=0, G=0, R=255, A=255
            } else {
                px.copy_from_slice(&[255, 0, 0, 255]); // R=255, G=0, B=0, A=255
            }
        }
        context.queue().write_texture(
            source.as_image_copy(),
            &src_pixels,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(4 * 4),
                rows_per_image: Some(4),
            },
            wgpu::Extent3d {
                width: 4,
                height: 4,
                depth_or_array_layers: 1,
            },
        );

        // 2x2x2 red-blue swap LUT strip (width = 4, height = 2, Rgba8Unorm):
        // texel (b*2 + r, g) stores (b*255, g*255, r*255, 255).
        let lut_tex = context.device().create_texture(&wgpu::TextureDescriptor {
            label: Some("rf01-lut-swap"),
            size: wgpu::Extent3d {
                width: 4,
                height: 2,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let mut lut_pixels = vec![0u8; 4 * 2 * 4];
        for b in 0..2u8 {
            for g in 0..2u8 {
                for r in 0..2u8 {
                    let dst = ((g as usize) * 4 + (b as usize) * 2 + (r as usize)) * 4;
                    lut_pixels[dst] = b * 255;
                    lut_pixels[dst + 1] = g * 255;
                    lut_pixels[dst + 2] = r * 255;
                    lut_pixels[dst + 3] = 255;
                }
            }
        }
        context.queue().write_texture(
            lut_tex.as_image_copy(),
            &lut_pixels,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(4 * 4),
                rows_per_image: Some(2),
            },
            wgpu::Extent3d {
                width: 4,
                height: 2,
                depth_or_array_layers: 1,
            },
        );

        let readback = |tex: &wgpu::Texture| -> Vec<u8> {
            let buffer = context.device().create_buffer(&wgpu::BufferDescriptor {
                label: Some("rf01-readback"),
                size: 256 * 4,
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            let mut enc = context
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
            enc.copy_texture_to_buffer(
                tex.as_image_copy(),
                wgpu::TexelCopyBufferInfo {
                    buffer: &buffer,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(256),
                        rows_per_image: Some(4),
                    },
                },
                wgpu::Extent3d {
                    width: 4,
                    height: 4,
                    depth_or_array_layers: 1,
                },
            );
            context.queue().submit([enc.finish()]);
            let slice = buffer.slice(..);
            let done = Arc::new((Mutex::new(false), Condvar::new()));
            let done_cb = done.clone();
            slice.map_async(wgpu::MapMode::Read, move |res| {
                res.expect("map_async readback");
                *done_cb.0.lock().unwrap() = true;
                done_cb.1.notify_one();
            });
            let _ = context.device().poll(wgpu::PollType::wait_indefinitely());
            let mut finished = done.0.lock().unwrap();
            while !*finished {
                finished = done.1.wait(finished).unwrap();
            }
            let view = slice.get_mapped_range();
            let mut out = Vec::with_capacity(4 * 4 * 4);
            for row in 0..4 {
                out.extend_from_slice(&view[row * 256..row * 256 + 16]);
            }
            drop(view);
            buffer.unmap();
            out
        };

        let resolve_lut = |id: &str| {
            if id == "lut:custom:swap" {
                Some(lut_tex.clone())
            } else {
                None
            }
        };

        let pass = EffectPass {
            shader: shader_id.to_string(),
            uniforms: HashMap::new(),
            textures: vec![None, Some("lut:custom:swap".to_string())],
        };

        let run_once = |strict: bool, pass_slice: &[EffectPass]| {
            let mut encoder = context
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
            let out = pipeline.apply_with_encoder(
                &context,
                &mut encoder,
                &mut FreshTextures,
                ApplyEffectsOptions {
                    source: &source,
                    orig: None,
                    width: 4,
                    height: 4,
                    passes: pass_slice,
                    textures: &resolve_lut,
                    strict,
                },
            );
            match out {
                Ok(Some(tex)) => {
                    context.queue().submit([encoder.finish()]);
                    Ok(readback(&tex))
                }
                Ok(None) => panic!("expected effect pass to execute"),
                Err(err) => Err(err),
            }
        };

        // Both preview (`strict: false`) and export (`strict: true`) succeed and match bit-for-bit,
        // transforming input red -> output blue via aux1 LUT while aux0 is unbound (`None`).
        let preview_bytes = run_once(false, &[pass.clone()]).expect("preview GPU render");
        let strict_bytes = run_once(true, &[pass]).expect("strict GPU render");
        assert_eq!(preview_bytes, strict_bytes);
        let expected_px = if is_bgra { [255u8, 0, 0, 255] } else { [0u8, 0, 255, 255] };
        assert_eq!(&strict_bytes[0..4], &expected_px);

        // Missing real LUT on aux1 MUST still fail in strict GPU execution.
        let missing_lut_pass = EffectPass {
            shader: shader_id.to_string(),
            uniforms: HashMap::new(),
            textures: vec![None, Some("lut:custom:missing".to_string())],
        };
        assert_eq!(
            run_once(true, &[missing_lut_pass]).unwrap_err(),
            EffectsError::MissingAuxTexture {
                shader: shader_id.to_string(),
                texture_id: "lut:custom:missing".to_string(),
            }
        );

        // Legacy placeholder string ("grade:none") MUST still fail in strict GPU execution.
        let placeholder_pass = EffectPass {
            shader: shader_id.to_string(),
            uniforms: HashMap::new(),
            textures: vec![
                Some("grade:none".to_string()),
                Some("lut:custom:swap".to_string()),
            ],
        };
        assert_eq!(
            run_once(true, &[placeholder_pass]).unwrap_err(),
            EffectsError::MissingAuxTexture {
                shader: shader_id.to_string(),
                texture_id: "grade:none".to_string(),
            }
        );
    }
}
