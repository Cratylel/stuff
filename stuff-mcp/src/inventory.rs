use crate::layout::size;
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};
use stuff_core::{
    Item, ItemId, Result, Snapshot, StockLot, StuffError, StuffService, resolve_location_selector,
    service::exact_item_identity_matches,
};

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Restock {
    /// Existing part UUID from find_parts. Omit only when creating a part.
    part_id: Option<String>,
    /// For a brand new part only, instead of part_id.
    new_name: Option<String>,
    /// Optional manufacturer part number for a new part.
    part_number: Option<String>,
    /// Storage UUID, unique name or full path including any cell key.
    destination: String,
    #[schemars(range(min = 1))]
    quantity: u32,
    /// Current count across all locations. Use zero for a new part.
    #[schemars(range(min = 0))]
    expected_total: i64,
    /// Unit width, depth, height for new parts or first direct room/rack/shelf placement.
    size_mm: Option<[u32; 3]>,
}

pub fn total(snapshot: &Snapshot, id: ItemId) -> Result<i64> {
    snapshot
        .stock
        .iter()
        .filter(|l| l.item_id == id)
        .try_fold(0i64, |sum, l| {
            sum.checked_add(l.quantity)
                .ok_or_else(|| StuffError::Validation("part total overflow".into()))
        })
}

impl Restock {
    pub async fn run(self, service: &StuffService, snapshot: &Snapshot) -> Result<Value> {
        let quantity = i64::from(self.quantity);
        if quantity == 0 || self.expected_total < 0 {
            return Err(StuffError::Validation(
                "quantity must be positive and expected_total nonnegative".into(),
            ));
        }
        let after = self
            .expected_total
            .checked_add(quantity)
            .ok_or_else(|| StuffError::Validation("part total overflow".into()))?;
        let destination = resolve_location_selector(snapshot, self.destination.trim())?;
        let size = self.size_mm.map(size);
        let id = match (self.part_id, self.new_name) {
            (Some(id), None) if self.part_number.is_none() => {
                let id = id.parse::<ItemId>().map_err(|_| {
                    StuffError::Validation("use a part UUID from find_parts".into())
                })?;
                let item = snapshot
                    .items
                    .iter()
                    .find(|i| i.id == id)
                    .ok_or_else(|| StuffError::NotFound("part. Check find_parts".into()))?;
                let before = total(snapshot, id)?;
                if before != self.expected_total {
                    return Err(StuffError::Validation(format!(
                        "total is now {before}. Check find_parts before adding more."
                    )));
                }
                if size.is_some()
                    && item.size != size
                    && !snapshot
                        .nodes
                        .iter()
                        .any(|n| n.id == destination.location.node_id && n.kind.has_spatial_stock())
                {
                    return Err(StuffError::Validation(
                        "omit size_mm for existing parts in containers".into(),
                    ));
                }
                service
                    .add_stock_with_item_size(
                        StockLot {
                            id: Default::default(),
                            item_id: id,
                            location: destination.location,
                            quantity,
                            placement: None,
                        },
                        size,
                    )
                    .await?;
                id
            }
            (None, Some(name)) if self.expected_total == 0 => {
                let item = Item {
                    id: Default::default(),
                    name: name.trim().into(),
                    manufacturer: None,
                    manufacturer_part_number: self
                        .part_number
                        .map(|p| p.trim().to_owned())
                        .filter(|p| !p.is_empty()),
                    category: None,
                    notes: None,
                    tags: vec![],
                    size,
                    metadata: Value::Null,
                };
                if !exact_item_identity_matches(&snapshot.items, &item).is_empty() {
                    return Err(StuffError::Validation(
                        "name or part number already exists. Use find_parts and supply part_id."
                            .into(),
                    ));
                }
                service
                    .create_item_with_stock(item, destination.location, quantity)
                    .await?
                    .0
            }
            _ => {
                return Err(StuffError::Validation(
                    "use part_id alone or new_name with expected_total 0 and optional part_number"
                        .into(),
                ));
            }
        };
        Ok(json!({"id":id,"added":quantity,"total":after,"destination":destination.path}))
    }
}
