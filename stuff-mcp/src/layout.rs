use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};
use stuff_core::{
    Placement, Point3, Result, Size3, Snapshot, StorageKind, StorageNode, StuffError, StuffService,
    resolve_selector, service::LayoutEntry,
};

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    #[schemars(length(min = 1, max = 32))]
    nodes: Vec<Node>,
    /// Validate without writing. Set false to save.
    preview: bool,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Node {
    #[schemars(length(min = 1, max = 120))]
    name: String,
    kind: Kind,
    /// Unique name, full path or UUID of existing or earlier node. Omit for rooms.
    parent: Option<String>,
    /// Width, depth, height in mm.
    size_mm: [u32; 3],
    /// Local x, y, z in mm.
    position_mm: Option<[u32; 3]>,
    /// Required for organizer only. Rows, columns, each 1–10.
    grid: Option<[u32; 2]>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Room,
    Rack,
    Shelf,
    Drawer,
    Fixture,
    Organizer,
    CellLessOrganizer,
    Box,
    Bin,
    Loose,
}

impl From<Kind> for StorageKind {
    fn from(kind: Kind) -> Self {
        match kind {
            Kind::Room => Self::Room,
            Kind::Rack => Self::Rack,
            Kind::Shelf => Self::Shelf,
            Kind::Drawer => Self::Drawer,
            Kind::Fixture => Self::Fixture,
            Kind::Organizer => Self::Organizer,
            Kind::CellLessOrganizer => Self::CellLessOrganizer,
            Kind::Box => Self::Box,
            Kind::Bin => Self::Bin,
            Kind::Loose => Self::Loose,
        }
    }
}

pub fn size([width, depth, height]: [u32; 3]) -> Size3 {
    Size3 {
        width: width.into(),
        depth: depth.into(),
        height: height.into(),
    }
}

pub fn describe(node: &StorageNode, show_id: bool) -> Value {
    let mut row = json!({"name":node.name,"kind":node.kind.as_str()});
    if show_id {
        row["id"] = json!(node.id);
    }
    if let Some(s) = node.size {
        row["size_mm"] = json!([s.width, s.depth, s.height]);
    }
    if let Some(p) = node.placement.map(|p| p.position) {
        row["position_mm"] = json!([p.x, p.y, p.z]);
    }
    row
}

impl Layout {
    pub async fn run(self, service: &StuffService) -> Result<Value> {
        if !(1..=32).contains(&self.nodes.len()) {
            return Err(StuffError::Validation("supply 1–32 nodes".into()));
        }
        let entries = self
            .nodes
            .into_iter()
            .map(|n| {
                Ok(LayoutEntry {
                    name: checked_name(n.name)?,
                    kind: n.kind.into(),
                    parent: n.parent,
                    size: size(n.size_mm),
                    position: n.position_mm.map(|[x, y, z]| Point3 {
                        x: x.into(),
                        y: y.into(),
                        z: z.into(),
                    }),
                    grid: n.grid,
                })
            })
            .collect::<Result<_>>()?;
        let nodes = service.create_layout(entries, self.preview).await?;
        Ok(
            json!({"revision":service.revision().await,"saved":!self.preview, "nodes":nodes.iter().map(|n| describe(n,!self.preview)).collect::<Vec<_>>()}),
        )
    }
}

fn checked_name(name: String) -> Result<String> {
    let name = name.trim();
    if name.is_empty() || name.contains(" / ") || name.chars().count() > 120 {
        return Err(StuffError::Validation(
            "use 1–120 characters without the path separator ' / '".into(),
        ));
    }
    Ok(name.into())
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    /// Storage UUID from browse_storage.
    id: String,
    /// Latest revision from browse_storage or a layout write.
    revision: u64,
    name: Option<String>,
    /// Move under this storage UUID, name or path. Omitted coordinates auto-place on parent change.
    parent: Option<String>,
    x_mm: Option<u32>,
    y_mm: Option<u32>,
    z_mm: Option<u32>,
    width_mm: Option<u32>,
    depth_mm: Option<u32>,
    height_mm: Option<u32>,
    /// True validates without saving.
    #[serde(default)]
    preview: bool,
}

impl Edit {
    pub async fn run(self, service: &StuffService, s: &Snapshot) -> Result<Value> {
        if self.revision != s.revision {
            return Err(StuffError::Validation(
                "layout revision changed. Read the node with browse_storage before editing.".into(),
            ));
        }
        let id = self
            .id
            .parse()
            .map_err(|_| StuffError::Validation("use a storage UUID from browse_storage".into()))?;
        let mut node = s
            .nodes
            .iter()
            .find(|n| n.id == id)
            .cloned()
            .ok_or_else(|| StuffError::NotFound(self.id.clone()))?;
        let moving = self.x_mm.is_some() || self.y_mm.is_some() || self.z_mm.is_some();
        let resizing =
            self.width_mm.is_some() || self.depth_mm.is_some() || self.height_mm.is_some();
        if self.name.is_none() && self.parent.is_none() && !moving && !resizing {
            return Err(StuffError::Validation(
                "supply a name, parent, position or dimension to edit".into(),
            ));
        }
        if let Some(name) = self.name {
            node.name = checked_name(name)?;
        }
        if let Some(parent) = self.parent {
            let new_parent = resolve_selector(&s.nodes, parent.trim())?.id;
            if node.parent_id != Some(new_parent) {
                node.parent_id = Some(new_parent);
                node.placement = None;
            }
        }
        if moving {
            let mut p = node.placement.map(|p| p.position).unwrap_or_default();
            if let Some(x) = self.x_mm {
                p.x = x.into();
            }
            if let Some(y) = self.y_mm {
                p.y = y.into();
            }
            if let Some(z) = self.z_mm {
                p.z = z.into();
            }
            node.placement = Some(Placement { position: p });
        }
        if resizing {
            let mut size = node.size.unwrap_or_default();
            if let Some(w) = self.width_mm {
                size.width = w.into();
            }
            if let Some(d) = self.depth_mm {
                size.depth = d.into();
            }
            if let Some(h) = self.height_mm {
                size.height = h.into();
            }
            node.size = Some(size);
        }
        let node = service
            .edit_layout_node(node, self.revision, self.preview)
            .await?;
        let mut result = describe(&node, true);
        result["parent_id"] = json!(node.parent_id);
        Ok(json!({"saved":!self.preview,"revision":service.revision().await,"node":result}))
    }
}
