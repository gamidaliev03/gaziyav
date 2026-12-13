use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct EffectPass {
    pub shader: String,
    pub uniforms: HashMap<String, UniformValue>,
    /// Auxiliary texture references (compositor texture ids), bound to aux0/aux1.
    /// `None` explicitly marks an unbound optional slot (e.g. neutral curves on aux0
    /// when a LUT is bound on aux1) and is allowed in strict mode; `Some(id)` is required.
    pub textures: Vec<Option<String>>,
}

#[derive(Clone, Debug)]
pub enum UniformValue {
    Number(f32),
    Vector(Vec<f32>),
}
