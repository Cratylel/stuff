use super::*;

/// A physical layout is ordered so later entries can refer to earlier parents.
pub struct LayoutEntry {
    pub name: String,
    pub kind: StorageKind,
    pub parent: Option<String>,
    pub size: Size3,
    pub position: Option<Point3>,
    pub grid: Option<[u32; 2]>,
}

impl StuffService {
    /// Validate the entire batch on a private snapshot. Preview IDs are ephemeral.
    pub async fn create_layout(
        &self,
        entries: Vec<LayoutEntry>,
        preview: bool,
    ) -> Result<Vec<StorageNode>> {
        if entries.is_empty() {
            return Err(StuffError::Validation("layout cannot be empty".into()));
        }
        let mut next = self.snapshot().await;
        let start = next.nodes.len();
        for entry in entries {
            append(&mut next, entry)?;
        }
        let created = next.nodes[start..].to_vec();
        if !preview {
            self.commit(next, ChangeTopic::All).await?;
        }
        Ok(created)
    }
}

fn append(next: &mut Snapshot, entry: LayoutEntry) -> Result<()> {
    let name = entry.name.trim().to_owned();
    validate_name(&name, "storage node")?;
    validate_storage_kind(&entry.kind)?;
    validate_size(Some(entry.size))?;
    let parent_id = entry
        .parent
        .as_deref()
        .map(|s| resolve_selector(&next.nodes, s.trim()).map(|m| m.id))
        .transpose()?;
    let id = NodeId::new();
    let mut node = StorageNode {
        id,
        name,
        kind: entry.kind,
        parent_id,
        size: Some(entry.size),
        placement: entry.position.map(|position| Placement { position }),
        metadata: serde_json::Value::Null,
    };
    validate_containment(&next.nodes, &node)?;
    validate_sibling_name(next, &node)?;
    place_node(next, &mut node)?;
    match (&node.kind, entry.grid) {
        (StorageKind::Organizer, Some([rows @ 1..=10, columns @ 1..=10])) => {
            let template = grid_template(
                format!("{} {rows}x{columns}", node.name),
                entry.size,
                rows,
                columns,
                DividerKind::Fixed,
            )
            .map_err(StuffError::Validation)?;
            template.validate().map_err(StuffError::Validation)?;
            next.organizers.push(OrganizerInstance {
                id: OrganizerId::new(),
                node_id: id,
                template_id: template.id,
                removed_dividers: BTreeSet::new(),
            });
            next.organizer_templates.push(template);
        }
        (StorageKind::Organizer, _) => {
            return Err(StuffError::Validation(
                "organizer needs grid [rows, columns] from 1 to 10".into(),
            ));
        }
        (_, Some(_)) => {
            return Err(StuffError::Validation(
                "only organizers accept a grid".into(),
            ));
        }
        _ => {}
    }
    next.nodes.push(node);
    Ok(())
}

fn validate_sibling_name(snapshot: &Snapshot, node: &StorageNode) -> Result<()> {
    if snapshot.nodes.iter().any(|other| {
        other.id != node.id
            && other.parent_id == node.parent_id
            && other.name.eq_ignore_ascii_case(&node.name)
    }) {
        return Err(StuffError::Validation(format!(
            "'{}' already exists under this parent",
            node.name
        )));
    }
    Ok(())
}

fn place_node(snapshot: &Snapshot, node: &mut StorageNode) -> Result<()> {
    let Some(parent_id) = node.parent_id else {
        return if node.placement.is_none() {
            Ok(())
        } else {
            Err(StuffError::Validation(
                "omit position for a root room".into(),
            ))
        };
    };
    let parent = snapshot
        .nodes
        .iter()
        .find(|n| n.id == parent_id)
        .ok_or_else(|| StuffError::NotFound(parent_id.to_string()))?;
    let bounds = parent.size.ok_or_else(|| {
        StuffError::Validation(format!(
            "set dimensions for '{}' before placing children",
            parent.name
        ))
    })?;
    let size = node
        .size
        .ok_or_else(|| StuffError::Validation("set size_mm before placement".into()))?;
    let obstacles = workspace_obstacles(snapshot, parent_id, Some(node.id));
    if node.placement.is_none() {
        node.placement = first_free_placement(bounds, size, &obstacles);
    }
    let fits = node.placement.is_some_and(|p| {
        let area = Aabb {
            origin: p.position,
            size,
        };
        Aabb {
            origin: Point3::default(),
            size: bounds,
        }
        .contains(area)
            && !obstacles.iter().any(|other| area.intersects(*other))
    });
    if !fits {
        return Err(StuffError::Validation(format!(
            "'{}' must fit inside '{}' without overlapping storage or stock",
            node.name, parent.name
        )));
    }
    Ok(())
}

impl StuffService {
    /// Apply one layout edit against the revision the caller inspected. Only
    /// geometric edits require a physical fit, so approximate layouts can still be renamed.
    pub async fn edit_layout_node(
        &self,
        mut node: StorageNode,
        revision: u64,
        preview: bool,
    ) -> Result<StorageNode> {
        let mut next = self.snapshot().await;
        if next.revision != revision {
            return Err(StuffError::Conflict);
        }
        let old = next
            .nodes
            .iter()
            .find(|n| n.id == node.id)
            .ok_or_else(|| StuffError::NotFound(node.id.to_string()))?;
        if node.kind != old.kind || node.metadata != old.metadata {
            return Err(StuffError::Validation(
                "layout edits preserve kind and metadata".into(),
            ));
        }
        let moved = node.parent_id != old.parent_id || node.placement != old.placement;
        let resized = node.size != old.size;
        if node.name != old.name || node.parent_id != old.parent_id {
            validate_sibling_name(&next, &node)?;
        }
        if resized {
            if node.kind == StorageKind::Organizer {
                return Err(StuffError::Validation(
                    "organizer dimensions belong to its template".into(),
                ));
            }
            validate_size(node.size)?;
            let bounds = Aabb {
                origin: Point3::default(),
                size: node
                    .size
                    .ok_or_else(|| StuffError::Validation("provide dimensions".into()))?,
            };
            if child_bounds(&next.nodes, node.id, None).any(|area| !bounds.contains(area)) {
                return Err(StuffError::Validation(
                    "resize would leave children outside the parent".into(),
                ));
            }
        }
        if moved || resized {
            place_node(&next, &mut node)?;
        } else if node.name == old.name {
            return Ok(node);
        }
        Self::apply_node_update(&mut next, node.clone())?;
        if !preview {
            self.commit(next, ChangeTopic::Storage).await?;
        }
        Ok(node)
    }
}
