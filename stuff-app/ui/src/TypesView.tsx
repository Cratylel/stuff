import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import Konva from 'konva';
import { Layer, Rect, Stage, Transformer, Text as Label } from 'react-konva';
import { Copy, Factory, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { addCompartment, newShelf } from './editor';
import { fitSurface, useCanvasSize, usePalette } from './canvas';
import { invokeSnapshot } from './api';
import { cmToMm, mmToCm } from './projection';
import type { OrganizerCell, OrganizerTemplate, RackShelf, RackTemplate, Size3, Snapshot } from './types';

interface Props {
  snapshot: Snapshot;
  activeTab: 'organizers' | 'racks';
  onTabChange: (tab: 'organizers' | 'racks') => void;
  onSnapshot: (snapshot: Snapshot) => void;
  onOpenLayout: (nodeId: string) => void;
}
type OrganizerDraft = { id?: string; name: string; outerSize: Size3; cells: OrganizerCell[] };
type RackDraft = {
  id?: string;
  name: string;
  outerSize: Size3;
  shelves: (RackShelf & { originalIndex?: number })[];
};

export function TypesView({ snapshot, activeTab, onTabChange, onSnapshot, onOpenLayout }: Props) {
  return (
    <div className="types-page">
      <Tabs
        value={activeTab}
        onChange={(value) => value && onTabChange(value as 'organizers' | 'racks')}
        className="type-tabs"
      >
        <Tabs.List>
          <Tabs.Tab value="organizers">Organizer types</Tabs.Tab>
          <Tabs.Tab value="racks">Rack types</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="organizers">
          <OrganizerTypes
            snapshot={snapshot}
            activeTab={activeTab}
            onTabChange={onTabChange}
            onSnapshot={onSnapshot}
            onOpenLayout={onOpenLayout}
          />
        </Tabs.Panel>
        <Tabs.Panel value="racks">
          <RackTypes
            snapshot={snapshot}
            activeTab={activeTab}
            onTabChange={onTabChange}
            onSnapshot={onSnapshot}
            onOpenLayout={onOpenLayout}
          />
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}

function useTypeEditor<Template extends { id: string }, Draft extends { id?: string }>(
  snapshot: Snapshot,
  onSnapshot: Props['onSnapshot'],
  templates: (snapshot: Snapshot) => Template[],
  toDraft: (type: Template) => Draft,
  emptyDraft: () => Draft,
) {
  const [draft, setDraft] = useState<Draft>();
  const [baseline, setBaseline] = useState<string>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const selectedId = draft?.id;
  const library = templates(snapshot);
  const active = library.find((template) => template.id === selectedId);

  const select = (template: Template) => {
    const values = toDraft(template);
    setDraft(values);
    setBaseline(JSON.stringify(values));
    setError(undefined);
  };
  const create = () => {
    setDraft(emptyDraft());
    setError(undefined);
  };
  const apply = async (command: string, input: Record<string, unknown>) => {
    if (saving) return;
    if (selectedId && (!active || JSON.stringify(toDraft(active)) !== baseline)) {
      setError('This type changed. Reload it before saving.');
      return;
    }
    setSaving(true);
    try {
      const next = await invokeSnapshot(command, input);
      const saved = templates(next).find((t) =>
        input.templateId ? t.id === input.templateId : !library.some((old) => old.id === t.id),
      );
      onSnapshot(next);
      if (saved) select(saved);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  };
  return { draft, setDraft, selectedId, active, select, create, apply, error, setError, saving };
}

function OrganizerTypes({ snapshot, onSnapshot, onOpenLayout }: Props) {
  const { draft, setDraft, selectedId, active, select, create, apply, error, setError, saving } =
    useTypeEditor(snapshot, onSnapshot, (s) => s.organizerTemplates, toOrganizerDraft, defaultOrganizerDraft);
  return (
    <div className="type-library-layout">
      <TypeList
        title="Organizer types"
        createLabel="New organizer type"
        count={snapshot.organizerTemplates.length}
        items={snapshot.organizerTemplates.map((template) => ({
          id: template.id,
          name: template.name,
          detail: `${mmToCm(template.outerSize.width)} × ${mmToCm(template.outerSize.depth)} × ${mmToCm(template.outerSize.height)} cm · ${template.cells.length} cells`,
          badge: template.instanceCount,
        }))}
        selectedId={selectedId}
        onSelect={(id) => select(snapshot.organizerTemplates.find((t) => t.id === id)!)}
        onCreate={create}
      />
      <main className="type-editor">
        <div className="type-editor-heading">
          <Box>
            <Text fw={700}>{draft?.id ? 'Edit organizer type' : 'New organizer type'}</Text>
            <Text size="xs" c="dimmed">
              Add a cell in free space or split the selected cell.
            </Text>
          </Box>
          {draft?.id && <Badge variant="outline">{active?.instanceCount ?? 0} instances</Badge>}
        </div>
        {error && (
          <div className="inline-error" role="alert">
            {error}
            {active && (
              <Button variant="subtle" onClick={() => select(active)}>
                Reload saved type
              </Button>
            )}
          </div>
        )}
        {draft ? (
          <fieldset className="draft" disabled={saving}>
            <OrganizerEditor
              key={draft.id}
              draft={draft}
              onChange={setDraft}
              onSave={() => void apply('save_organizer_template', organizerInput(draft))}
              onClone={() =>
                draft.id &&
                void apply('clone_organizer_template', {
                  sourceTemplateId: draft.id,
                  name: `${draft.name} copy`,
                  outerSize: draft.outerSize,
                })
              }
            />
          </fieldset>
        ) : (
          <EmptyTypeEditor onCreate={create} />
        )}
      </main>
      <aside className="type-actions">
        <InstantiateOrganizer
          key={selectedId}
          snapshot={snapshot}
          templates={
            active
              ? [active, ...snapshot.organizerTemplates.filter((t) => t.id !== active.id)]
              : snapshot.organizerTemplates
          }
          onSnapshot={onSnapshot}
          onError={setError}
          onOpenLayout={onOpenLayout}
        />
        <SavePhysicalOrganizer
          organizers={snapshot.nodes.filter((node) => node.kind === 'organizer')}
          onSnapshot={onSnapshot}
          onError={setError}
        />
      </aside>
    </div>
  );
}

function OrganizerEditor({
  draft,
  onChange,
  onSave,
  onClone,
}: {
  draft: OrganizerDraft;
  onChange: (draft: OrganizerDraft) => void;
  onSave: () => void;
  onClone: () => void;
}) {
  const [selectedCell, setSelectedCell] = useState<string>();
  const selected = draft.cells.find((cell) => cellKey(cell) === selectedCell);
  const setSize = (key: keyof Size3, value: string | number) => {
    const outerSize = { ...draft.outerSize, [key]: cmToMm(Number(value) || 0) };
    const only = draft.cells.length === 1 ? draft.cells[0] : undefined;
    const full =
      only &&
      only.rect.x === 0 &&
      only.rect.y === 0 &&
      only.rect.width === draft.outerSize.width &&
      only.rect.depth === draft.outerSize.depth;
    const cells = full
      ? [{ ...only, rect: { ...only.rect, width: outerSize.width, depth: outerSize.depth } }]
      : draft.cells;
    onChange({ ...draft, outerSize, cells });
  };
  const setCell = (next: OrganizerCell) =>
    onChange({ ...draft, cells: draft.cells.map((cell) => (cellKey(cell) === cellKey(next) ? next : cell)) });
  const [notice, setNotice] = useState('');
  const addCell = () => {
    const cells = addCompartment(draft.cells, draft.outerSize, selected);
    if (cells === draft.cells) {
      setNotice('Cell too small to split. Enlarge it first.');
      return;
    }
    setNotice('');
    onChange({ ...draft, cells });
    setSelectedCell(cellKey(cells[cells.length - 1]));
  };
  const updateSelectedNumeric = (key: keyof OrganizerCell['rect'], value: string | number) =>
    selected && setCell({ ...selected, rect: { ...selected.rect, [key]: cmToMm(Number(value) || 0) } });
  const invalid = draft.cells.filter(
    ({ rect: r }, i) =>
      r.x < 0 ||
      r.y < 0 ||
      r.width <= 0 ||
      r.depth <= 0 ||
      r.x + r.width > draft.outerSize.width ||
      r.y + r.depth > draft.outerSize.depth ||
      draft.cells.some(
        ({ rect: o }, j) =>
          i !== j && o.x < r.x + r.width && o.x + o.width > r.x && o.y < r.y + r.depth && o.y + o.depth > r.y,
      ),
  );
  return (
    <Stack gap="sm" mt="md">
      <div className="type-name-grid">
        <TextInput
          data-rename-action
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && !invalid.length) onSave();
          }}
          label="Organizer type name"
          size="xs"
          value={draft.name}
          onChange={(event) => onChange({ ...draft, name: event.currentTarget.value })}
        />
        <NumberInput
          label="Outer width (cm)"
          size="xs"
          min={0.5}
          step={0.5}
          decimalScale={1}
          value={mmToCm(draft.outerSize.width)}
          onChange={(value) => setSize('width', value)}
        />
        <NumberInput
          label="Outer depth (cm)"
          size="xs"
          min={0.5}
          step={0.5}
          decimalScale={1}
          value={mmToCm(draft.outerSize.depth)}
          onChange={(value) => setSize('depth', value)}
        />
        <NumberInput
          label="Outer height (cm)"
          size="xs"
          min={0.5}
          step={0.5}
          decimalScale={1}
          value={mmToCm(draft.outerSize.height)}
          onChange={(value) => setSize('height', value)}
        />
      </div>
      <div className="organizer-editor-grid">
        <Paper withBorder className="organizer-canvas">
          <OrganizerCanvas
            draft={draft}
            selectedCell={selectedCell}
            onSelect={setSelectedCell}
            onChangeCell={setCell}
          />
        </Paper>
        <Paper withBorder p="sm">
          <Text size="xs" fw={700} tt="uppercase" c="dimmed">
            Selected cell (cm)
          </Text>
          <Select
            label="Cell"
            placeholder="Choose a cell"
            data={draft.cells.map((c) => ({ value: cellKey(c), label: 'Cell ' + c.row + c.column }))}
            value={selectedCell ?? null}
            onChange={(v) => setSelectedCell(v ?? undefined)}
          />
          {selected ? (
            <div className="cell-number-grid">
              <NumberInput
                label="Left"
                size="xs"
                step={0.5}
                decimalScale={1}
                value={mmToCm(selected.rect.x)}
                onChange={(value) => updateSelectedNumeric('x', value)}
              />
              <NumberInput
                label="From front"
                size="xs"
                step={0.5}
                decimalScale={1}
                value={mmToCm(selected.rect.y)}
                onChange={(value) => updateSelectedNumeric('y', value)}
              />
              <NumberInput
                label="Width"
                size="xs"
                min={0.5}
                step={0.5}
                decimalScale={1}
                value={mmToCm(selected.rect.width)}
                onChange={(value) => updateSelectedNumeric('width', value)}
              />
              <NumberInput
                label="Depth"
                size="xs"
                min={0.5}
                step={0.5}
                decimalScale={1}
                value={mmToCm(selected.rect.depth)}
                onChange={(value) => updateSelectedNumeric('depth', value)}
              />
              <Button
                className="destructive"
                variant="subtle"
                size="xs"
                leftSection={<Trash2 size={16} />}
                onClick={() => {
                  onChange({ ...draft, cells: draft.cells.filter((cell) => cellKey(cell) !== selectedCell) });
                  setSelectedCell(undefined);
                }}
              >
                Remove cell
              </Button>
            </div>
          ) : (
            <Text size="xs" c="dimmed" mt="sm">
              Select a cell, then enter its position and size here.
            </Text>
          )}
          <Button size="xs" variant="default" mt="md" leftSection={<Plus size={16} />} onClick={addCell}>
            Add cell
          </Button>
          {notice && (
            <Text role="alert" className="inline-error">
              {notice}
            </Text>
          )}
        </Paper>
      </div>
      {!!invalid.length && (
        <div className="inline-error" role="alert">
          Check cells {invalid.map((c) => String(c.row) + c.column).join(', ')} for overlap or overflow.
        </div>
      )}
      <Group>
        <Button size="xs" disabled={!!invalid.length} leftSection={<Save size={16} />} onClick={onSave}>
          Save organizer type
        </Button>
        {draft.id && (
          <Button size="xs" variant="default" leftSection={<Copy size={16} />} onClick={onClone}>
            Clone type
          </Button>
        )}
        <Text size="xs" c="dimmed">
          Cells must stay inside the organizer and cannot overlap.
        </Text>
      </Group>
    </Stack>
  );
}

function OrganizerCanvas({
  draft,
  selectedCell,
  onSelect,
  onChangeCell,
}: {
  draft: OrganizerDraft;
  selectedCell?: string;
  onSelect: (key: string) => void;
  onChangeCell: (cell: OrganizerCell) => void;
}) {
  const { ref, width, height } = useCanvasSize();
  const palette = usePalette();
  const { scale, origin } = fitSurface(
    width,
    height,
    draft.outerSize.width,
    draft.outerSize.depth,
    palette.padding,
  );
  return (
    <div className="editor-surface" ref={ref}>
      <Stage width={width} height={height}>
        <Layer>
          <Rect
            x={origin.x}
            y={origin.y}
            width={draft.outerSize.width * scale}
            height={draft.outerSize.depth * scale}
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth={1.5}
          />
          {draft.cells.map((cell) => (
            <EditableCell
              outer={draft.outerSize}
              key={cellKey(cell)}
              cell={cell}
              scale={scale}
              origin={origin}
              selected={selectedCell === cellKey(cell)}
              onSelect={() => onSelect(cellKey(cell))}
              onChange={onChangeCell}
            />
          ))}
        </Layer>
      </Stage>
    </div>
  );
}

function EditableCell({
  outer,
  cell,
  scale,
  origin,
  selected,
  onSelect,
  onChange,
}: {
  outer: Size3;
  cell: OrganizerCell;
  scale: number;
  origin: { x: number; y: number };
  selected: boolean;
  onSelect: () => void;
  onChange: (cell: OrganizerCell) => void;
}) {
  const rectRef = useRef<Konva.Rect>(null);
  const trRef = useRef<Konva.Transformer>(null);
  useEffect(() => {
    if (selected && rectRef.current && trRef.current) trRef.current.nodes([rectRef.current]);
  }, [selected]);
  const palette = usePalette();
  const x = origin.x + cell.rect.x * scale,
    y = origin.y + cell.rect.y * scale;
  const nextFrom = (target: Konva.Node) => {
    const width = Math.min(outer.width, Math.max(1, Math.round((target.width() * target.scaleX()) / scale)));
    const depth = Math.min(outer.depth, Math.max(1, Math.round((target.height() * target.scaleY()) / scale)));
    const left = Math.max(0, Math.min(outer.width - width, Math.round((target.x() - origin.x) / scale)));
    const top = Math.max(0, Math.min(outer.depth - depth, Math.round((target.y() - origin.y) / scale)));
    target.scale({ x: 1, y: 1 });
    target.position({ x, y });
    onChange({ ...cell, rect: { x: left, y: top, width, depth } });
  };
  return (
    <>
      <Rect
        ref={rectRef}
        x={x}
        y={y}
        width={cell.rect.width * scale}
        height={cell.rect.depth * scale}
        fill={selected ? palette.selected : palette.group}
        stroke={selected ? palette.accent : palette.border}
        draggable
        onClick={onSelect}
        onDragStart={onSelect}
        onDragEnd={(event) => nextFrom(event.target)}
        onTransformEnd={(event) => nextFrom(event.target)}
      />
      <Label
        x={x}
        y={y}
        width={cell.rect.width * scale}
        height={cell.rect.depth * scale}
        align="center"
        verticalAlign="middle"
        text={String(cell.row) + cell.column}
        fill={palette.ink}
        fontFamily={palette.font}
        fontSize={palette.fontSize}
        listening={false}
      />
      {selected && (
        <Transformer
          ref={trRef}
          rotateEnabled={false}
          keepRatio={false}
          flipEnabled={false}
          anchorStroke={palette.accent}
          anchorFill={palette.surface}
          borderStroke={palette.accent}
        />
      )}
    </>
  );
}

function RackTypes({ snapshot, onSnapshot, onOpenLayout }: Props) {
  const { draft, setDraft, selectedId, active, select, create, apply, error, setError, saving } =
    useTypeEditor(snapshot, onSnapshot, (s) => s.rackTemplates, toRackDraft, defaultRackDraft);
  const physicalRacks = snapshot.nodes.filter((node) => node.kind === 'rack');
  return (
    <div className="type-library-layout">
      <TypeList
        title="Rack types"
        createLabel="New rack type"
        count={snapshot.rackTemplates.length}
        items={snapshot.rackTemplates.map((template) => ({
          id: template.id,
          name: template.name,
          detail: `${mmToCm(template.outerSize.width)} × ${mmToCm(template.outerSize.depth)} × ${mmToCm(template.outerSize.height)} cm · ${template.shelves.length} shelves`,
        }))}
        selectedId={selectedId}
        onSelect={(id) => select(snapshot.rackTemplates.find((t) => t.id === id)!)}
        onCreate={create}
      />
      <main className="type-editor">
        <div className="type-editor-heading">
          <Box>
            <Text fw={700}>{draft?.id ? 'Edit rack type' : 'New rack type'}</Text>
            <Text size="xs" c="dimmed">
              Set shelf heights in centimetres.
            </Text>
          </Box>
        </div>
        {error && (
          <div className="inline-error" role="alert">
            {error}
            {active && (
              <Button variant="subtle" onClick={() => select(active)}>
                Reload saved type
              </Button>
            )}
          </div>
        )}
        {draft ? (
          <fieldset className="draft" disabled={saving}>
            <RackEditor
              key={draft.id}
              draft={draft}
              onChange={setDraft}
              onSave={() => void apply('save_rack_template', rackInput(draft))}
              onClone={() =>
                draft.id &&
                void apply('clone_rack_template', {
                  sourceTemplateId: draft.id,
                  name: `${draft.name} copy`,
                  outerSize: draft.outerSize,
                })
              }
            />
          </fieldset>
        ) : (
          <EmptyTypeEditor onCreate={create} />
        )}
      </main>
      <aside className="type-actions">
        <InstantiateRack
          key={selectedId}
          snapshot={snapshot}
          templates={
            active
              ? [active, ...snapshot.rackTemplates.filter((t) => t.id !== active.id)]
              : snapshot.rackTemplates
          }
          onSnapshot={onSnapshot}
          onError={setError}
          onOpenLayout={onOpenLayout}
        />
        <SavePhysicalRack physicalRacks={physicalRacks} onSnapshot={onSnapshot} onError={setError} />
      </aside>
    </div>
  );
}

function RackEditor({
  draft,
  onChange,
  onSave,
  onClone,
}: {
  draft: RackDraft;
  onChange: (draft: RackDraft) => void;
  onSave: () => void;
  onClone: () => void;
}) {
  const setSize = (key: keyof Size3, value: string | number) =>
    onChange({ ...draft, outerSize: { ...draft.outerSize, [key]: cmToMm(Number(value) || 0) } });
  const nextShelf = newShelf(draft.shelves, draft.outerSize.height);
  const setShelf = (index: number, patch: Partial<RackShelf>) =>
    onChange({
      ...draft,
      shelves: draft.shelves.map((shelf, i) => (i === index ? { ...shelf, ...patch } : shelf)),
    });
  return (
    <Stack mt="md">
      <div className="type-name-grid">
        <TextInput
          data-rename-action
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) onSave();
          }}
          label="Rack type name"
          size="xs"
          value={draft.name}
          onChange={(event) => onChange({ ...draft, name: event.currentTarget.value })}
        />
        <NumberInput
          label="Outer width (cm)"
          size="xs"
          min={1.5}
          step={0.5}
          decimalScale={1}
          value={mmToCm(draft.outerSize.width)}
          onChange={(value) => setSize('width', value)}
        />
        <NumberInput
          label="Outer depth (cm)"
          size="xs"
          min={1.5}
          step={0.5}
          decimalScale={1}
          value={mmToCm(draft.outerSize.depth)}
          onChange={(value) => setSize('depth', value)}
        />
        <NumberInput
          label="Outer height (cm)"
          size="xs"
          min={0.5}
          step={0.5}
          decimalScale={1}
          value={mmToCm(draft.outerSize.height)}
          onChange={(value) => setSize('height', value)}
        />
      </div>
      <Paper withBorder p="sm">
        <Group justify="space-between">
          <Box>
            <Text size="xs" fw={700} tt="uppercase" c="dimmed">
              Shelf levels
            </Text>
            <Text size="xs" c="dimmed">
              Each shelf starts at a base height and has a usable clear height.
            </Text>
          </Box>
          <Button
            size="xs"
            variant="default"
            leftSection={<Plus size={16} />}
            disabled={!nextShelf}
            onClick={() => nextShelf && onChange({ ...draft, shelves: [...draft.shelves, nextShelf] })}
          >
            Add shelf
          </Button>
        </Group>
        <div className="rack-shelf-headings">
          <Text size="xs" c="dimmed">
            Shelf name
          </Text>
          <Text size="xs" c="dimmed">
            Base height (cm)
          </Text>
          <Text size="xs" c="dimmed">
            Clear height (cm)
          </Text>
        </div>
        <Stack gap="xs" mt="xs">
          {draft.shelves.map((shelf, index) => (
            <ShelfLevelRow
              key={index}
              shelf={shelf}
              index={index}
              onChange={(patch) => setShelf(index, patch)}
              onRemove={() => onChange({ ...draft, shelves: draft.shelves.filter((_, i) => i !== index) })}
            />
          ))}
          {!draft.shelves.length && (
            <Text size="xs" c="dimmed">
              No shelves yet.
            </Text>
          )}
        </Stack>
      </Paper>
      <Group>
        <Button size="xs" leftSection={<Save size={16} />} onClick={onSave}>
          Save rack type
        </Button>
        {draft.id && (
          <Button size="xs" variant="default" leftSection={<Copy size={16} />} onClick={onClone}>
            Clone type
          </Button>
        )}
      </Group>
    </Stack>
  );
}

function ShelfLevelRow({
  shelf,
  index,
  onChange,
  onRemove,
}: {
  shelf: RackShelf;
  index: number;
  onChange: (patch: Partial<RackShelf>) => void;
  onRemove: () => void;
}) {
  const [baseHeight, setBaseHeight] = useState(String(mmToCm(shelf.altitude)));
  const [clearHeight, setClearHeight] = useState(String(mmToCm(shelf.usableHeight)));
  useEffect(() => setBaseHeight(String(mmToCm(shelf.altitude))), [shelf.altitude]);
  useEffect(() => setClearHeight(String(mmToCm(shelf.usableHeight))), [shelf.usableHeight]);
  const commit = (value: string, field: 'altitude' | 'usableHeight') => {
    const centimetres = Number(value);
    const valid = Number.isFinite(centimetres) && (field === 'altitude' ? centimetres >= 0 : centimetres > 0);
    if (valid) onChange({ [field]: cmToMm(centimetres) });
    else if (field === 'altitude') setBaseHeight(String(mmToCm(shelf.altitude)));
    else setClearHeight(String(mmToCm(shelf.usableHeight)));
  };
  return (
    <div className="rack-shelf-row">
      <TextInput
        size="xs"
        aria-label={`Shelf ${index + 1} name`}
        value={shelf.name}
        onChange={(event) => onChange({ name: event.currentTarget.value })}
      />
      <NumberInput
        size="xs"
        aria-label={`${shelf.name || `Shelf ${index + 1}`} base height in centimetres`}
        step={0.5}
        decimalScale={1}
        value={baseHeight}
        onChange={(value) => setBaseHeight(String(value))}
        onBlur={() => commit(baseHeight, 'altitude')}
      />
      <NumberInput
        size="xs"
        aria-label={`${shelf.name || `Shelf ${index + 1}`} clear height in centimetres`}
        step={0.5}
        decimalScale={1}
        value={clearHeight}
        onChange={(value) => setClearHeight(String(value))}
        onBlur={() => commit(clearHeight, 'usableHeight')}
      />
      <ActionIcon
        aria-label={`Remove ${shelf.name || `shelf ${index + 1}`}`}
        className="destructive"
        variant="subtle"
        onClick={onRemove}
      >
        <Trash2 size={16} />
      </ActionIcon>
    </div>
  );
}

function focusTypeName(row: HTMLElement) {
  requestAnimationFrame(() => {
    const input = row
      .closest('.type-library-layout')
      ?.querySelector<HTMLInputElement>('[data-rename-action]');
    input?.focus();
    input?.select();
  });
}

function TypeList({
  title,
  createLabel,
  count,
  items,
  selectedId,
  onSelect,
  onCreate,
}: {
  title: string;
  createLabel: string;
  count: number;
  items: { id: string; name: string; detail: string; badge?: number }[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onCreate: () => void;
}) {
  return (
    <aside className="type-list">
      <Group justify="space-between" className="pane-title">
        <span>{title}</span>
        <Badge size="xs" variant="default">
          {count}
        </Badge>
      </Group>
      <Button size="xs" variant="light" m="xs" leftSection={<Plus size={16} />} onClick={onCreate}>
        {createLabel}
      </Button>
      <ScrollArea className="type-list-scroll" type="hover">
        <Stack gap="xs" p="xs">
          {items.map((item) => (
            <Paper
              component="button"
              type="button"
              aria-pressed={selectedId === item.id}
              key={item.id}
              className="type-list-item"
              data-selected={selectedId === item.id || undefined}
              p="xs"
              withBorder
              onClick={() => {
                if (item.id !== selectedId) onSelect(item.id);
              }}
              onDoubleClick={(event) => focusTypeName(event.currentTarget)}
              onKeyDown={(event) => {
                if (event.key !== 'F2') return;
                event.preventDefault();
                if (item.id !== selectedId) onSelect(item.id);
                focusTypeName(event.currentTarget);
              }}
            >
              <Group justify="space-between" wrap="nowrap">
                <Box>
                  <Text size="sm" fw={600}>
                    {selectedId === item.id ? '✓ ' : ''}
                    {item.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {item.detail}
                  </Text>
                </Box>
                {item.badge !== undefined && <Badge size="xs">{item.badge}</Badge>}
              </Group>
            </Paper>
          ))}
          {!items.length && (
            <Text size="xs" c="dimmed" p="xs">
              No types yet. Create one here, then reuse it throughout the layout.
            </Text>
          )}
        </Stack>
      </ScrollArea>
    </aside>
  );
}

function InstantiateOrganizer({
  snapshot,
  templates,
  onSnapshot,
  onError,
  onOpenLayout,
}: {
  snapshot: Snapshot;
  templates: OrganizerTemplate[];
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
  onOpenLayout: (nodeId: string) => void;
}) {
  const parents = snapshot.nodes.filter((node) => node.allowedChildKinds.includes('organizer'));
  const form = useForm({
    initialValues: { organizerName: '', parentId: parents[0]?.id ?? '', templateId: templates[0]?.id ?? '' },
  });
  useEffect(() => {
    if (!form.values.parentId && parents[0]) form.setFieldValue('parentId', parents[0].id);
    if (!form.values.templateId && templates[0]) form.setFieldValue('templateId', templates[0].id);
  }, [parents[0]?.id, templates[0]?.id]);
  return (
    <Paper withBorder p="sm">
      <Group gap="xs">
        <Factory size={16} />
        <Text size="sm" fw={700}>
          Add organizer from type
        </Text>
      </Group>
      <Text size="xs" c="dimmed" mt="xs">
        Choose a type and its location.
      </Text>
      <Box
        component="form"
        onSubmit={form.onSubmit(async (values) => {
          try {
            const previousIds = new Set(snapshot.nodes.map((node) => node.id));
            const next = await invokeSnapshot('create_organizer_from_template', {
              ...values,
              placement: { x: 0, y: 0, z: 0 },
            });
            onSnapshot(next);
            const organizer = next.nodes.find(
              (node) => node.kind === 'organizer' && !previousIds.has(node.id),
            );
            if (organizer) onOpenLayout(organizer.id);
          } catch (reason) {
            onError(String(reason));
          }
        })}
      >
        <TextInput label="Organizer name" size="xs" mt="sm" {...form.getInputProps('organizerName')} />
        <Select
          label="Organizer type"
          size="xs"
          mt="xs"
          data={templates.map((template) => ({ value: template.id, label: template.name }))}
          {...form.getInputProps('templateId')}
        />
        <Select
          label="Put inside"
          size="xs"
          mt="xs"
          data={parents.map((node) => ({ value: node.id, label: node.path }))}
          {...form.getInputProps('parentId')}
        />
        <Button
          type="submit"
          size="xs"
          disabled={!templates.length || !parents.length}
          loading={form.submitting}
          mt="sm"
        >
          Add organizer
        </Button>
      </Box>
    </Paper>
  );
}

function SavePhysicalOrganizer({
  organizers,
  onSnapshot,
  onError,
}: {
  organizers: Snapshot['nodes'];
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
}) {
  const form = useForm({ initialValues: { organizerNodeId: organizers[0]?.id ?? '', templateName: '' } });
  useEffect(() => {
    if (!form.values.organizerNodeId && organizers[0])
      form.setFieldValue('organizerNodeId', organizers[0].id);
  }, [organizers[0]?.id]);
  return (
    <Paper withBorder p="sm" mt="sm">
      <Group gap="xs">
        <Copy size={16} />
        <Text size="sm" fw={700}>
          Save organizer as type
        </Text>
      </Group>
      <Text size="xs" c="dimmed" mt="xs">
        Captures its current layout as a new reusable type, then switches this organizer to it.
      </Text>
      <Box
        component="form"
        onSubmit={form.onSubmit(async (values) => {
          try {
            onSnapshot(await invokeSnapshot('save_organizer_as_template', values));
          } catch (reason) {
            onError(String(reason));
          }
        })}
      >
        <Select
          label="Existing organizer"
          size="xs"
          mt="sm"
          data={organizers.map((organizer) => ({ value: organizer.id, label: organizer.path }))}
          {...form.getInputProps('organizerNodeId')}
        />
        <TextInput
          label="New organizer type name"
          size="xs"
          mt="xs"
          {...form.getInputProps('templateName')}
        />
        <Button type="submit" size="xs" disabled={!organizers.length} loading={form.submitting} mt="sm">
          Create organizer type
        </Button>
      </Box>
    </Paper>
  );
}

function InstantiateRack({
  snapshot,
  templates,
  onSnapshot,
  onError,
  onOpenLayout,
}: {
  snapshot: Snapshot;
  templates: RackTemplate[];
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
  onOpenLayout: (nodeId: string) => void;
}) {
  const rooms = snapshot.nodes.filter((node) => node.kind === 'room');
  const form = useForm({
    initialValues: { rackName: '', roomId: rooms[0]?.id ?? '', templateId: templates[0]?.id ?? '' },
  });
  useEffect(() => {
    if (!form.values.roomId && rooms[0]) form.setFieldValue('roomId', rooms[0].id);
    if (!form.values.templateId && templates[0]) form.setFieldValue('templateId', templates[0].id);
  }, [rooms[0]?.id, templates[0]?.id]);
  return (
    <Paper withBorder p="sm">
      <Group gap="xs">
        <Factory size={16} />
        <Text size="sm" fw={700}>
          Add rack from type
        </Text>
      </Group>
      <Text size="xs" c="dimmed" mt="xs">
        Place the rack and its shelves together.
      </Text>
      <Box
        component="form"
        onSubmit={form.onSubmit(async (values) => {
          try {
            const previousIds = new Set(snapshot.nodes.map((node) => node.id));
            const next = await invokeSnapshot('instantiate_rack_template', {
              ...values,
              placement: { x: 0, y: 0, z: 0 },
            });
            onSnapshot(next);
            const rack = next.nodes.find((node) => node.kind === 'rack' && !previousIds.has(node.id));
            if (rack) onOpenLayout(rack.id);
          } catch (reason) {
            onError(String(reason));
          }
        })}
      >
        <TextInput label="Rack name" size="xs" mt="sm" {...form.getInputProps('rackName')} />
        <Select
          label="Rack type"
          size="xs"
          mt="xs"
          data={templates.map((template) => ({ value: template.id, label: template.name }))}
          {...form.getInputProps('templateId')}
        />
        <Select
          label="Put in room"
          size="xs"
          mt="xs"
          data={rooms.map((room) => ({ value: room.id, label: room.path }))}
          {...form.getInputProps('roomId')}
        />
        <Button
          type="submit"
          size="xs"
          disabled={!templates.length || !rooms.length}
          loading={form.submitting}
          mt="sm"
        >
          Add rack
        </Button>
      </Box>
    </Paper>
  );
}

function SavePhysicalRack({
  physicalRacks,
  onSnapshot,
  onError,
}: {
  physicalRacks: Snapshot['nodes'];
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
}) {
  const form = useForm({ initialValues: { rackId: physicalRacks[0]?.id ?? '', templateName: '' } });
  useEffect(() => {
    if (!form.values.rackId && physicalRacks[0]) form.setFieldValue('rackId', physicalRacks[0].id);
  }, [physicalRacks[0]?.id]);
  return (
    <Paper withBorder p="sm" mt="sm">
      <Group gap="xs">
        <Copy size={16} />
        <Text size="sm" fw={700}>
          Save rack as type
        </Text>
      </Group>
      <Text size="xs" c="dimmed" mt="xs">
        Copies the rack’s size and shelf levels into a reusable type.
      </Text>
      <Box
        component="form"
        onSubmit={form.onSubmit(async (values) => {
          try {
            onSnapshot(await invokeSnapshot('save_rack_as_template', values));
          } catch (reason) {
            onError(String(reason));
          }
        })}
      >
        <Select
          label="Existing rack"
          size="xs"
          mt="sm"
          data={physicalRacks.map((rack) => ({ value: rack.id, label: rack.path }))}
          {...form.getInputProps('rackId')}
        />
        <TextInput label="New rack type name" size="xs" mt="xs" {...form.getInputProps('templateName')} />
        <Button type="submit" size="xs" disabled={!physicalRacks.length} loading={form.submitting} mt="sm">
          Create rack type
        </Button>
      </Box>
    </Paper>
  );
}

function EmptyTypeEditor({ onCreate }: { onCreate: () => void }) {
  return (
    <Box className="empty-type-editor">
      <Text c="dimmed">Choose a reusable type from the library or start a new one.</Text>
      <Button size="xs" mt="sm" onClick={onCreate}>
        New type
      </Button>
    </Box>
  );
}
function defaultOrganizerDraft(): OrganizerDraft {
  return {
    name: 'New organizer',
    outerSize: { width: 300, depth: 200, height: 50 },
    cells: [{ row: 0, column: 0, rect: { x: 0, y: 0, width: 300, depth: 200 } }],
  };
}
function toOrganizerDraft(template: OrganizerTemplate): OrganizerDraft {
  return {
    id: template.id,
    name: template.name,
    outerSize: { ...template.outerSize },
    cells: template.cells.map((cell) => ({ ...cell, rect: { ...cell.rect } })),
  };
}
function defaultRackDraft(): RackDraft {
  return {
    name: 'New rack',
    outerSize: { width: 900, depth: 450, height: 1800 },
    shelves: [{ name: 'Shelf 1', altitude: 0, usableHeight: 300 }],
  };
}
function toRackDraft(template: RackTemplate): RackDraft {
  return {
    id: template.id,
    name: template.name,
    outerSize: { ...template.outerSize },
    shelves: template.shelves.map((shelf, originalIndex) => ({ ...shelf, originalIndex })),
  };
}
function organizerInput(draft: OrganizerDraft) {
  return { templateId: draft.id, name: draft.name, outerSize: draft.outerSize, cells: draft.cells };
}
function rackInput(draft: RackDraft) {
  return {
    templateId: draft.id,
    name: draft.name,
    outerSize: draft.outerSize,
    shelves: draft.shelves,
    originalIndices: draft.shelves.map((s) => s.originalIndex ?? null),
  };
}
function cellKey(cell: OrganizerCell) {
  return `${cell.row}:${cell.column}`;
}
