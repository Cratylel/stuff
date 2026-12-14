import { Button, Group, Slider, Stack, Text } from '@mantine/core';
import Konva from 'konva';
import { Layer, Line, Rect, Stage, Text as Label, Transformer } from 'react-konva';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { previewPlacement, updateNode, updateStockPlacement } from './api';
import { elevationDragPosition, topDragPosition } from './drag';
import { childrenOf, elevationProjection, mmToCm, topProjection } from './projection';
import { fitSurface, useCanvasSize, usePalette } from './canvas';
import { storageKindLabel } from './storage';
import type { Point3, Size3, Snapshot, StorageNode } from './types';

interface Props {
  snapshot: Snapshot;
  workspace: StorageNode;
  selectedId?: string;
  onSelect: (id: string) => void;
  onOpenWorkspace: (id: string) => void;
  onNodeContextMenu: (id: string, x: number, y: number) => void;
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
  onOpenStock: (itemId: string, lotId: string) => void;
}

interface Shape {
  id: string;
  label: string;
  position: Point3;
  size: Size3;
  kind: string;
  itemId?: string;
}

export function SpatialCanvas(props: Props) {
  const { snapshot, workspace, onOpenWorkspace, onOpenStock } = props;
  const children = childrenOf(snapshot, workspace.id);
  const lots = snapshot.stockLots.filter((l) => l.nodeId === workspace.id);
  const names = new Map(snapshot.items.map((item) => [item.id, item.name]));
  const organizer = snapshot.organizers.find((o) => o.nodeId === workspace.id);
  const spatial = workspace.spatialStock || workspace.kind === 'drawer';
  const [cut, setCut] = useState<number>();
  const [preview, setPreview] = useState<Shape>();
  const [saving, setSaving] = useState(false);
  const [selectedCell, setCell] = useState<string>();
  const cell = organizer?.compartments.find((c) => c.key === selectedCell)?.key;
  const size = workspace.size;
  const shapes: Shape[] = [];
  if (spatial) {
    for (const node of children)
      if (node.placement && node.size)
        shapes.push({
          id: node.id,
          label: node.name,
          kind: node.kind,
          position: node.placement,
          size: node.size,
        });
    for (const lot of lots)
      if (lot.placement && lot.size)
        shapes.push({
          id: lot.id,
          label: (names.get(lot.itemId) ?? 'Item') + ' × ' + lot.quantity,
          kind: 'stock',
          position: lot.placement,
          size: lot.size,
          itemId: lot.itemId,
        });
  }
  for (const compartment of organizer?.compartments ?? []) {
    const { x, y, width, depth } = compartment.rect;
    const stock = lots.filter((l) => l.compartmentKey === compartment.key);
    const contents = stock.map((l) => names.get(l.itemId) + ' × ' + l.quantity).join(', ');
    shapes.push({
      id: compartment.key,
      label: 'Cell ' + compartment.key + ' · ' + (contents || 'Empty'),
      kind: 'cell',
      position: { x, y, z: 0 },
      size: { width, depth, height: 1 },
    });
  }
  const commit = async (shape: Shape, front: boolean, resize: boolean) => {
    setSaving(true);
    setPreview(shape);
    try {
      if (shape.itemId) {
        props.onSnapshot(await updateStockPlacement({ lotId: shape.id, placement: shape.position }));
      } else {
        let placement = shape.position;
        if (!resize && !(shape.kind === 'shelf' && workspace.kind === 'rack')) {
          const snapped = await previewPlacement({
            parentId: workspace.id,
            nodeId: shape.id,
            proposedPosition: placement,
            size: shape.size,
          });
          placement = front
            ? { ...snapped.position, y: placement.y }
            : { ...snapped.position, z: placement.z };
        }
        props.onSnapshot(
          await updateNode({ nodeId: shape.id, placement, size: resize ? shape.size : undefined }),
        );
      }
    } catch (error) {
      props.onError(String(error));
    } finally {
      setPreview(undefined);
      setSaving(false);
    }
  };
  const rendered = shapes.map((shape) => (shape.id === preview?.id ? preview : shape));
  const height = Math.min(cut ?? size?.height ?? 0, size?.height ?? 0);
  const shelf = workspace.kind === 'shelf';
  const rack = workspace.kind === 'rack';
  const canvas = !!size && (spatial || !!organizer?.compartments.length);
  const list = children.filter((n) => !canvas || !n.placement || !n.size);
  const listLots = lots
    .filter((l) => !canvas || !l.placement || !l.size)
    .filter((l) => !cell || cell === l.compartmentKey);
  const select = (shape: Shape) => {
    if (shape.kind === 'cell') {
      setCell(shape.id === cell ? undefined : shape.id);
      props.onSelect(workspace.id);
    } else if (shape.itemId) onOpenStock(shape.itemId, shape.id);
    else props.onSelect(shape.id);
  };
  const surface = (front: boolean) =>
    size && (
      <Surface
        {...props}
        size={size}
        shapes={rendered}
        front={front}
        cut={height}
        cell={cell}
        onShape={select}
        onPreview={setPreview}
        onCommit={commit}
        saving={saving}
      />
    );
  return (
    <div className="canvas-workspace">
      <Group className="workspace-caption" justify="space-between">
        <Text className="title-md">
          {storageKindLabel(workspace.kind)} · {canvas ? (rack ? 'Front view' : 'Top view') : 'Contents'}
        </Text>
        {size && <Text c="dimmed">{[size.width, size.depth, size.height].map(mmToCm).join(' × ')} cm</Text>}
      </Group>
      {shelf && size && (
        <div className="z-control">
          <Text>View height</Text>
          <Slider
            thumbLabel="View height"
            value={height}
            onChange={setCut}
            min={0}
            max={size.height}
            step={1}
            label={(v) => mmToCm(v) + ' cm'}
          />
          <Text>{mmToCm(height)} cm</Text>
        </div>
      )}
      {canvas && surface(rack)}
      {shelf && size && (
        <>
          <Text className="view-label">Front view</Text>
          {surface(true)}
        </>
      )}
      {(!canvas || !!list.length || !!listLots.length || cell) && (
        <Stack gap="xs" className="contents">
          {cell && (
            <Group>
              <Text>Cell {cell}</Text>
              <Button variant="subtle" onClick={() => setCell(undefined)}>
                Show all
              </Button>
            </Group>
          )}
          {list.map((node) => (
            <button key={node.id} className="row-button" onClick={() => onOpenWorkspace(node.id)}>
              {node.name} · {storageKindLabel(node.kind)}
              {canvas ? ' · Unplaced' : ''}
            </button>
          ))}
          {listLots.map((lot) => (
            <button key={lot.id} className="row-button" onClick={() => onOpenStock(lot.itemId, lot.id)}>
              {lot.compartmentKey && 'Cell ' + lot.compartmentKey + ' · '}
              {names.get(lot.itemId)} × {lot.quantity}
            </button>
          ))}
          {!listLots.length && !list.length && <Text c="dimmed">No stock here. Add stock in Inventory.</Text>}
        </Stack>
      )}
    </div>
  );
}

interface SurfaceProps extends Props {
  size: Size3;
  shapes: Shape[];
  front: boolean;
  cut: number;
  cell?: string;
  saving: boolean;
  onShape: (shape: Shape) => void;
  onPreview: (shape: Shape) => void;
  onCommit: (shape: Shape, front: boolean, resize: boolean) => void;
}

function Surface({
  size,
  shapes,
  front,
  cut,
  workspace,
  cell,
  selectedId,
  onSelect,
  onOpenWorkspace,
  onNodeContextMenu,
  onShape,
  onPreview,
  onCommit,
  saving,
}: SurfaceProps) {
  const { ref, width, height } = useCanvasSize();
  const palette = usePalette();
  const [hover, setHover] = useState<string>();
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const rack = workspace.kind === 'rack';
  const physicalHeight = rack
    ? Math.max(size.height, ...shapes.map((s) => s.position.z + s.size.height))
    : front
      ? size.height
      : size.depth;
  const { scale, origin } = fitSurface(width, height, size.width, physicalHeight, palette.padding);
  const wheel = (event: Konva.KonvaEventObject<WheelEvent>) => {
    event.evt.preventDefault();
    const pointer = event.target.getStage()?.getPointerPosition();
    if (!pointer) return;
    const zoom = Math.max(0.35, Math.min(8, view.zoom * (event.evt.deltaY > 0 ? 0.9 : 1.1)));
    setView({
      zoom,
      x: pointer.x - ((pointer.x - view.x) * zoom) / view.zoom,
      y: pointer.y - ((pointer.y - view.y) * zoom) / view.zoom,
    });
  };
  const selectedRect = useRef<Konva.Rect>(null);
  const transformer = useRef<Konva.Transformer>(null);
  const canResize =
    !front &&
    shapes.some(
      (s) =>
        s.id === selectedId &&
        !s.itemId &&
        s.kind !== 'organizer' &&
        s.kind !== 'cell' &&
        s.position.z <= cut,
    );
  useLayoutEffect(() => {
    if (selectedRect.current && transformer.current) transformer.current.nodes([selectedRect.current]);
  }, [selectedId, canResize, saving]);
  const project = (shape: Shape) =>
    front
      ? elevationProjection(shape.position, shape.size, physicalHeight, scale)
      : topProjection(shape.position, shape.size, scale);
  const position = (target: Konva.Node, shape: Shape) => {
    const point = { x: target.x() - origin.x, y: target.y() - origin.y };
    if (rack && shape.kind === 'shelf') {
      const z = Math.round(physicalHeight - point.y / scale - shape.size.height);
      return { ...shape.position, z: Math.min(size.height, Math.max(0, z)) };
    }
    if (!front)
      return { ...topDragPosition(point, scale, shape.position, shape.size, size), z: shape.position.z };
    const proposed = elevationDragPosition(
      { ...point, y: point.y - (physicalHeight - size.height) * scale },
      scale,
      shape.position,
      shape.size,
      size,
    );
    return { ...proposed, y: shape.position.y };
  };
  const boundsHeight = (front ? size.height : size.depth) * scale;
  const bottom = origin.y + physicalHeight * scale;
  const grid = 100 * 10 ** Math.ceil(Math.log10(24 / (100 * scale)));
  const lines = [];
  for (let x = grid; x < size.width; x += grid)
    lines.push(
      <Line
        key={'x' + x}
        points={[origin.x + x * scale, bottom - boundsHeight, origin.x + x * scale, bottom]}
        strokeWidth={1}
        stroke={palette.divider}
        listening={false}
      />,
    );
  for (let y = grid; y * scale < boundsHeight; y += grid)
    lines.push(
      <Line
        key={'y' + y}
        points={[origin.x, bottom - y * scale, origin.x + size.width * scale, bottom - y * scale]}
        strokeWidth={1}
        stroke={palette.divider}
        listening={false}
      />,
    );
  return (
    <div className="konva-host" ref={ref}>
      <Stage
        width={width}
        height={height}
        x={view.x}
        y={view.y}
        scaleX={view.zoom}
        scaleY={view.zoom}
        draggable
        onWheel={wheel}
        onDragMove={(e) => {
          if (e.target === e.target.getStage()) setView({ ...view, x: e.target.x(), y: e.target.y() });
        }}
        onClick={(e) => {
          if (e.target === e.target.getStage()) onSelect(workspace.id);
        }}
      >
        <Layer>
          <Rect
            x={origin.x}
            y={bottom - boundsHeight}
            width={size.width * scale}
            height={boundsHeight}
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth={1}
            onClick={() => onSelect(workspace.id)}
          />
          {lines}
          {shapes
            .slice()
            .sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId))
            .map((shape) => {
              const rect = project(shape);
              const x = origin.x + rect.x,
                y = origin.y + rect.y;
              const isCell = shape.kind === 'cell';
              const selected = isCell ? cell === shape.id : selectedId === shape.id;
              const muted = !front && shape.position.z > cut;
              const text =
                shape.label +
                (rack && shape.kind === 'shelf' ? ' · ' + mmToCm(shape.position.z) + ' cm' : '');
              const start = () => {
                if (!shape.itemId) onSelect(shape.id);
              };
              return (
                <Fragment key={shape.id}>
                  <Rect
                    ref={selected && canResize ? selectedRect : undefined}
                    x={x}
                    y={y}
                    width={rect.width}
                    height={rect.height}
                    fill={selected ? palette.selected : shape.itemId ? palette.stock : palette.group}
                    stroke={selected ? palette.accent : shape.itemId ? palette.success : palette.border}
                    strokeWidth={selected ? 2 : 1}
                    listening={!muted}
                    opacity={muted ? 0.2 : 1}
                    draggable={!isCell && !saving}
                    onMouseEnter={() => setHover(text)}
                    onMouseLeave={() => setHover(undefined)}
                    onClick={(e) => {
                      if (e.evt.button === 0) onShape(shape);
                    }}
                    onDblClick={() => {
                      if (!isCell && !shape.itemId && shape.kind !== 'fixture') onOpenWorkspace(shape.id);
                    }}
                    onContextMenu={(e) => {
                      e.evt.preventDefault();
                      e.evt.stopPropagation();
                      if (!isCell && !shape.itemId) onNodeContextMenu(shape.id, e.evt.clientX, e.evt.clientY);
                    }}
                    onDragStart={start}
                    onDragMove={(e) => onPreview({ ...shape, position: position(e.target, shape) })}
                    onDragEnd={(e) => {
                      const next = { ...shape, position: position(e.target, shape) };
                      const final = project(next);
                      e.target.position({ x: origin.x + final.x, y: origin.y + final.y });
                      onCommit(next, front, false);
                    }}
                    onTransformEnd={(e) => {
                      const target = e.target;
                      const resized = {
                        ...shape,
                        size: {
                          ...shape.size,
                          width: Math.max(1, Math.round((target.width() * target.scaleX()) / scale)),
                          depth: Math.max(1, Math.round((target.height() * target.scaleY()) / scale)),
                        },
                      };
                      const next = { ...resized, position: position(target, resized) };
                      target.scale({ x: 1, y: 1 });
                      target.position({ x, y });
                      onCommit(next, front, true);
                    }}
                  />
                  {!muted &&
                    rect.height * view.zoom >= palette.fontSize + 8 &&
                    rect.width * view.zoom >= 24 && (
                      <Label
                        x={x}
                        y={y}
                        width={rect.width}
                        height={rect.height}
                        padding={4 / view.zoom}
                        text={(selected ? '✓ ' : '') + text}
                        ellipsis
                        wrap="none"
                        fill={palette.ink}
                        fontFamily={palette.font}
                        fontSize={palette.fontSize / view.zoom}
                        listening={false}
                      />
                    )}
                </Fragment>
              );
            })}
          {front && !rack && (
            <Line
              points={[origin.x, bottom - cut * scale, origin.x + size.width * scale, bottom - cut * scale]}
              dash={[4, 4]}
              stroke={palette.warning}
              listening={false}
            />
          )}
          {canResize && !saving && (
            <Transformer
              ref={transformer}
              rotateEnabled={false}
              keepRatio={false}
              flipEnabled={false}
              anchorFill={palette.surface}
              anchorStroke={palette.accent}
              borderStroke={palette.accent}
            />
          )}
        </Layer>
      </Stage>
      <span className="scale-label">
        {hover ?? mmToCm(grid) + ' cm grid · ' + Math.round(view.zoom * 100) + '%'}
      </span>
    </div>
  );
}
