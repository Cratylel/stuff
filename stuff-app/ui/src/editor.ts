import type { OrganizerCell, RackShelf, Size3 } from './types';

export function addCompartment(cells: OrganizerCell[], outer: Size3, selection?: OrganizerCell) {
  const row = Math.max(-1, ...cells.map((c) => c.row)) + 1;
  const next = { row, column: 0, rect: { x: 0, y: 0, width: outer.width, depth: outer.depth } };
  if (!cells.length) return [next];
  const xs = [0, ...cells.map((c) => c.rect.x + c.rect.width)];
  const ys = [0, ...cells.map((c) => c.rect.y + c.rect.depth)];
  for (const y of ys) {
    for (const x of xs) {
      if (x >= outer.width || y >= outer.depth) continue;
      let width = outer.width - x,
        depth = outer.depth - y;
      for (const { rect } of cells) {
        if (rect.x + rect.width <= x || rect.y + rect.depth <= y) continue;
        if (rect.x > x) width = Math.min(width, rect.x - x);
        else depth = Math.min(depth, rect.y - y);
      }
      if (width >= 5 && depth >= 5) return [...cells, { ...next, rect: { x, y, width, depth } }];
    }
  }
  const split =
    selection ?? cells.reduce((a, b) => (a.rect.width * a.rect.depth > b.rect.width * b.rect.depth ? a : b));
  const axis = split.rect.width >= split.rect.depth ? 'width' : 'depth';
  const position = axis === 'width' ? 'x' : 'y';
  const half = Math.floor(split.rect[axis] / 2);
  if (half < 1) return cells;
  const first = { ...split, rect: { ...split.rect, [axis]: half } };
  next.rect = { ...split.rect, [position]: split.rect[position] + half, [axis]: split.rect[axis] - half };
  return [...cells.map((cell) => (cell === split ? first : cell)), next];
}

export function newShelf(shelves: RackShelf[], height: number) {
  let altitude = 0;
  let ceiling = height;
  for (const shelf of [...shelves].sort((a, b) => a.altitude - b.altitude)) {
    if (shelf.altitude > altitude) {
      ceiling = shelf.altitude;
      break;
    }
    altitude = Math.max(altitude, shelf.altitude + shelf.usableHeight);
  }
  if (altitude > height) return;
  let index = shelves.length + 1;
  while (shelves.some((s) => s.name.trim().toLowerCase() === 'shelf ' + index)) index++;
  return { name: 'Shelf ' + index, altitude, usableHeight: Math.min(100, ceiling - altitude || 100) };
}
