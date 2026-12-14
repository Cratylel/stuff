use crate::{inventory::total, layout::describe};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};
use stuff_core::{ItemId, Result, Snapshot, StuffError, display_location, resolve_selector};

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Find {
    /// Text for matches, or a part UUID to page through all its locations.
    query: String,
    #[serde(default)]
    offset: usize,
    /// Default 8, max 20.
    #[schemars(range(min = 1, max = 20))]
    limit: Option<usize>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Browse {
    /// Unique name, full path or UUID. Omit for roots.
    parent: Option<String>,
    #[serde(default)]
    offset: usize,
    /// Default 8, max 20.
    #[schemars(range(min = 1, max = 20))]
    limit: Option<usize>,
}

fn limit(limit: Option<usize>) -> Result<usize> {
    match limit.unwrap_or(8) {
        n @ 1..=20 => Ok(n),
        _ => Err(StuffError::Validation("limit must be 1–20".into())),
    }
}

fn next(page: &mut Value, offset: usize, count: usize, limit: usize) {
    if offset.saturating_add(limit) < count {
        page["next_offset"] = json!(offset + limit);
    }
}

impl Find {
    pub fn run(self, s: &Snapshot) -> Result<Value> {
        let limit = limit(self.limit)?;
        let q = self.query.trim().to_ascii_lowercase().replace(' ', "");
        let id = q.parse::<ItemId>().ok();
        let mut items: Vec<_> = s
            .items
            .iter()
            .filter(|i| match id {
                Some(id) => id == i.id,
                None => i.matches_search(&q),
            })
            .collect();
        items.sort_by_cached_key(|i| (i.name.to_lowercase(), i.id));
        let mut page = json!({});
        let (start, take) = if id.is_some() {
            (0, 1)
        } else {
            next(&mut page, self.offset, items.len(), limit);
            (self.offset, limit)
        };
        let mut rows = vec![];
        for item in items.into_iter().skip(start).take(take) {
            let mut lots: Vec<_> = s
                .stock
                .iter()
                .filter(|l| l.item_id == item.id && l.quantity > 0)
                .collect();
            lots.sort_by_key(|l| l.id);
            let mut row = json!({"id":item.id,"name":item.name,"total":total(s,item.id)?});
            if let Some(mpn) = &item.manufacturer_part_number {
                row["part_number"] = json!(mpn);
            }
            if let Some(maker) = &item.manufacturer {
                row["maker"] = json!(maker);
            }
            let (start, take) = if id.is_some() {
                next(&mut page, self.offset, lots.len(), limit);
                (self.offset, limit)
            } else {
                if lots.len() > 3 {
                    row["more_locations"] = json!(lots.len() - 3);
                }
                (0, 3)
            };
            let mut locations = vec![];
            for lot in lots.into_iter().skip(start).take(take) {
                locations.push(
                    json!({"path":display_location(s,&lot.location)?,"quantity":lot.quantity}),
                );
            }
            row["locations"] = json!(locations);
            rows.push(row);
        }
        page["parts"] = json!(rows);
        Ok(page)
    }
}

impl Browse {
    pub fn run(self, s: &Snapshot) -> Result<Value> {
        let limit = limit(self.limit)?;
        let parent = self
            .parent
            .map(|p| resolve_selector(&s.nodes, p.trim()))
            .transpose()?;
        let id = parent.as_ref().map(|p| p.id);
        let mut page = json!({"revision":s.revision});
        let mut entries = vec![];
        let mut children: Vec<_> = s.nodes.iter().filter(|n| n.parent_id == id).collect();
        children.sort_by_cached_key(|n| (n.name.to_lowercase(), n.id));
        entries.extend(children.into_iter().map(|n| describe(n, true)));
        if let Some(parent) = parent {
            page["path"] = json!(parent.path);
            if let Some(node) = s.nodes.iter().find(|n| n.id == parent.id) {
                page["parent"] = describe(node, true);
                page["parent"]["parent_id"] = json!(node.parent_id);
            }
            if let Some(org) = s.organizers.iter().find(|o| o.node_id == parent.id)
                && let Some(t) = s
                    .organizer_templates
                    .iter()
                    .find(|t| t.id == org.template_id)
            {
                for cell in org.compartments(t) {
                    let r = cell.rect;
                    entries.push(json!({"cell":cell.key,"rect_mm":[r.x,r.y,r.width,r.depth]}));
                }
            }
            let mut lots: Vec<_> = s
                .stock
                .iter()
                .filter(|l| l.location.node_id == parent.id && l.quantity > 0)
                .collect();
            lots.sort_by_key(|l| l.id);
            for lot in lots {
                if let Some(item) = s.items.iter().find(|i| i.id == lot.item_id) {
                    let mut row =
                        json!({"part_id":item.id,"name":item.name,"quantity":lot.quantity});
                    if let Some(c) = &lot.location.compartment {
                        row["cell"] = json!(c.key);
                    }
                    if let Some(p) = lot.placement {
                        row["position_mm"] = json!([p.position.x, p.position.y, p.position.z]);
                        if let Some(size) = item.size {
                            row["size_mm"] = json!([size.width, size.depth, size.height]);
                        }
                    }
                    entries.push(row);
                }
            }
        }
        next(&mut page, self.offset, entries.len(), limit);
        page["entries"] = Value::Array(entries.into_iter().skip(self.offset).take(limit).collect());
        Ok(page)
    }
}
