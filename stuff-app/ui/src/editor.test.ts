import { describe, expect, it } from 'vitest';
import { addCompartment, newShelf } from './editor';
import { inventoryLocations, locationKey, validQuantity } from './storage';
import type { Snapshot, StorageNode } from './types';

describe('storage editors', () => {
  it('splits a full organizer without losing the previous cell identity or a millimetre', () => {
    const size = { width: 301, depth: 200, height: 50 };
    const cells = addCompartment(addCompartment([], size), size);
    expect(cells).toEqual([
      { row: 0, column: 0, rect: { x: 0, y: 0, width: 150, depth: 200 } },
      { row: 1, column: 0, rect: { x: 150, y: 0, width: 151, depth: 200 } },
    ]);
    const refilled = addCompartment([cells[1]], size);
    expect(refilled[0]).toBe(cells[1]);
    expect(refilled[1].rect).toEqual(cells[0].rect);
  });
  it('uses the gap between shelf levels and avoids duplicate names', () => {
    expect(
      newShelf(
        [
          { name: 'Shelf 1', altitude: 0, usableHeight: 130 },
          { name: 'Shelf 3', altitude: 200, usableHeight: 150 },
        ],
        500,
      ),
    ).toEqual({ name: 'Shelf 4', altitude: 130, usableHeight: 70 });
  });
});

describe('stock controls', () => {
  it('keeps the parent and each child addressable, including duplicate names and cells', () => {
    const base = {
      name: 'Box',
      path: 'Room / Box',
      kind: 'box',
      acceptsInventory: true,
      allowedChildKinds: [],
      spatialStock: false,
      dimensionSemantics: 'outer',
    } as const;
    const nodes: StorageNode[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({
      ...base,
      id,
      allowedChildKinds: [],
    }));
    Object.assign(nodes[0], { path: 'Room', kind: 'room', spatialStock: true });
    Object.assign(nodes[3], { kind: 'fixture', acceptsInventory: false });
    Object.assign(nodes[4], { kind: 'organizer' });
    const options = inventoryLocations({
      nodes,
      organizers: [
        {
          nodeId: 'e',
          id: 'tray',
          templateId: 't',
          compartments: [{ key: '00', rect: { x: 0, y: 0, width: 10, depth: 10 } }],
        },
      ],
    } as Snapshot);
    expect(options.map((o) => o.value).sort()).toEqual(['comp:tray:00', 'node:a', 'node:b', 'node:c']);
    expect(new Set(options.map((o) => o.label)).size).toBe(4);
    expect(options.map(locationKey)).toEqual(options.map((o) => o.value));
  });
  it('rejects empty, fractional and unsafe quantities', () => {
    expect([0, -1, '', 1.1, Number.MAX_SAFE_INTEGER + 1].some(validQuantity)).toBe(false);
    expect(validQuantity(1)).toBe(true);
  });
});
