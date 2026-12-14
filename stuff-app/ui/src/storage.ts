import type { InventoryLocation, Snapshot } from './types';

const labels: Record<string, string> = {
  room: 'Room',
  rack: 'Rack',
  shelf: 'Shelf',
  drawer: 'Drawer',
  fixture: 'Fixture',
  cell_less_organizer: 'Undivided organizer',
  organizer: 'Organizer from type',
  box: 'Box',
  bin: 'Bin',
  loose: 'Loose items area',
  drawer_cabinet: 'Drawer cabinet',
};

export function storageKindLabel(kind: string) {
  return labels[kind] ?? kind.replaceAll('_', ' ');
}

export function locationKey(location: Pick<InventoryLocation, 'nodeId' | 'organizerId' | 'compartmentKey'>) {
  return location.organizerId
    ? 'comp:' + location.organizerId + ':' + location.compartmentKey
    : 'node:' + location.nodeId;
}

export function inventoryLocations(snapshot: Snapshot) {
  const organizers = new Map(snapshot.organizers.map((o) => [o.nodeId, o]));
  const options = snapshot.nodes
    .filter((node) => node.acceptsInventory)
    .flatMap((node) => {
      const organizer = organizers.get(node.id);
      const cells = organizer?.compartments.length ? organizer.compartments : [undefined];
      return cells.map((cell) => {
        const location = {
          nodeId: node.id,
          organizerId: cell ? organizer?.id : undefined,
          compartmentKey: cell?.key,
        };
        return {
          ...location,
          value: locationKey(location),
          kind: node.kind,
          spatial: node.spatialStock && !cell,
          label: node.path + (cell ? ' / Cell ' + cell.key : ''),
        };
      });
    });
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const option of options) {
    if (seen.has(option.label)) duplicates.add(option.label);
    seen.add(option.label);
  }
  for (const option of options) {
    if (duplicates.has(option.label)) option.label += ' · ' + option.nodeId.slice(0, 8);
  }
  return options.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

export type LocationOption = ReturnType<typeof inventoryLocations>[number];

export function validQuantity(value: string | number) {
  return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}
