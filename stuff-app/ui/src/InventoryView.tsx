import {
  ActionIcon,
  Autocomplete,
  Badge,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  Stack,
  Table,
  TagsInput,
  Text,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  MapPin,
  PackagePlus,
  Pencil,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { invokeSnapshot } from './api';
import { cmToMm, mmToCm } from './projection';
import {
  inventoryLocations,
  locationKey,
  storageKindLabel,
  validQuantity,
  type LocationOption,
} from './storage';
import type { InventoryItem, InventoryLocation, Snapshot } from './types';

interface Props {
  snapshot: Snapshot;
  onSnapshot: (snapshot: Snapshot) => void;
  onOpenLayout: (id: string) => void;
  focus?: { itemId: string; lotId: string };
}

type Mutate = (command: string, input: Record<string, unknown>, message: string) => Promise<boolean>;
function unique(values: (string | undefined)[]) {
  return [...new Set(values.filter((value): value is string => !!value))].sort();
}

export function InventoryView({ snapshot, onSnapshot, onOpenLayout, focus }: Props) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const [rename, setRename] = useState<{ id: string; original: string; value: string }>();
  const nameInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const [context, setContext] = useState<{ id: string; x: number; y: number }>();
  const [recent, setRecent] = useState<Record<string, InventoryLocation[]>>({});
  const categories = unique(snapshot.items.map((item) => item.category?.trim()));
  const manufacturers = unique(snapshot.items.map((item) => item.manufacturer));
  const locations = useMemo(() => inventoryLocations(snapshot), [snapshot]);
  const byKey = new Map(locations.map((option) => [option.value, option]));
  const kinds = unique(locations.map((option) => option.kind));
  const q = query.trim().toLowerCase();
  const matchesSearch = (item: InventoryItem) => {
    const searchable = [
      item.name,
      item.manufacturer,
      item.manufacturerPartNumber,
      item.category,
      ...item.tags,
      ...item.locations.map((l) => l.path),
      ...(recent[item.id] ?? []).map((l) => byKey.get(locationKey(l))?.label),
    ]
      .join(' ')
      .toLowerCase();
    return searchable.includes(q);
  };
  const visible = snapshot.items.filter((item) => {
    return (
      matchesSearch(item) &&
      (!category || (item.category?.trim() ? 'category:' + item.category.trim() : 'none') === category) &&
      (!kind ||
        item.locations.some((l) => byKey.get(locationKey(l))?.kind === kind) ||
        recent[item.id]?.some((l) => byKey.get(locationKey(l))?.kind === kind))
    );
  });
  const selected = visible.find((item) => item.id === selectedId) ?? visible[0];
  useEffect(() => {
    document.querySelector('.inventory-table tr[data-selected]')?.scrollIntoView({ block: 'nearest' });
  }, [selected?.id, focus]);
  useEffect(() => {
    if (rename && selected?.id !== rename.id) setRename(undefined);
  }, [selected?.id, rename?.id]);
  useEffect(() => {
    if (rename?.id) {
      nameInput.current?.focus();
      nameInput.current?.select();
    }
  }, [rename?.id]);
  const startRename = (item: InventoryItem) => {
    if (pending.current) return;
    setSelectedId(item.id);
    setFeedback(undefined);
    setContext(undefined);
    if (rename?.id === item.id) {
      nameInput.current?.focus();
      return;
    }
    setRename({ id: item.id, original: item.name, value: item.name });
  };
  const finishRename = (id: string) => {
    setRename(undefined);
    requestAnimationFrame(() => document.getElementById('item-' + id)?.focus());
  };
  const saveName = async (item: InventoryItem) => {
    if (!rename || pending.current || item.id !== rename.id) return;
    const name = rename.value.trim();
    if (!name) {
      nameInput.current?.focus();
      return;
    }
    if (name === rename.original) {
      finishRename(item.id);
      return;
    }
    const saved = await mutate(
      'rename_item',
      { itemId: item.id, previousName: rename.original, name },
      'Renamed ' + rename.original + ' to ' + name,
    );
    if (!saved) {
      nameInput.current?.focus();
      return;
    }
    if (!matchesSearch({ ...item, name })) setQuery('');
    finishRename(item.id);
  };
  const clearFilters = () => {
    setQuery('');
    setCategory(null);
    setKind(null);
  };
  useEffect(() => {
    if (!focus) return;
    clearFilters();
    setRename(undefined);
    setSelectedId(focus.itemId);
    setFeedback(undefined);
  }, [focus]);
  useEffect(() => {
    if (!context) return;
    const close = () => setContext(undefined);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', close);
    };
  }, [context]);
  useEffect(() => {
    if (!feedback || feedback.error) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 4500);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const mutate: Mutate = async (command, input, message) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    try {
      const next = await invokeSnapshot(command, input);
      onSnapshot(next);
      setFeedback({ error: false, message });
      if (command === 'add_or_create_item') {
        const before = new Map(snapshot.items.map((i) => [i.id, i.totalQuantity]));
        const added = next.items.find((i) => i.totalQuantity > (before.get(i.id) ?? 0));
        if (added) {
          clearFilters();
          setSelectedId(added.id);
        }
      }
      return true;
    } catch (reason) {
      setFeedback({ error: true, message: String(reason) });
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="inventory-page">
      <div className="section-toolbar">
        <TextInput
          label="Search inventory"
          data-workspace-search
          onKeyDown={(event) => {
            if (event.key === 'Escape') setQuery('');
            if ((event.key === 'ArrowDown' || event.key === 'Enter') && selected) {
              event.preventDefault();
              document.getElementById('item-' + selected.id)?.focus();
            }
          }}
          rightSection={
            query && (
              <ActionIcon variant="subtle" aria-label="Clear search" onClick={() => setQuery('')}>
                <X size={16} />
              </ActionIcon>
            )
          }
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          leftSection={<Search size={16} />}
          placeholder="Name, part number, tag or location"
          className="inventory-search"
        />
        <Select
          label="Category"
          value={category}
          onChange={setCategory}
          data={[
            { value: 'none', label: 'Uncategorized' },
            ...categories.map((label) => ({ label, value: 'category:' + label })),
          ]}
          placeholder="All categories"
          searchable
          clearable
        />
        <Select
          label="Storage kind"
          value={kind}
          onChange={setKind}
          data={kinds.map((value) => ({ value, label: storageKindLabel(value) }))}
          placeholder="All storage"
          clearable
        />
        <Text c="dimmed">
          {visible.length} {visible.length === 1 ? 'item' : 'items'}
        </Text>
        {(category || kind || query) && (
          <Button variant="subtle" onClick={clearFilters}>
            Clear filters
          </Button>
        )}
      </div>
      <Paper className="inventory-table-wrap" withBorder>
        <Table stickyHeader className="inventory-table">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Item</Table.Th>
              <Table.Th>Part number</Table.Th>
              <Table.Th>Category / tags</Table.Th>
              <Table.Th ta="right">Total</Table.Th>
              <Table.Th>Locations</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {visible.map((item, index) => (
              <Table.Tr
                key={item.id}
                data-selected={selected?.id === item.id || undefined}
                onClick={() => setSelectedId(item.id)}
                onContextMenu={(event) => {
                  if (rename?.id === item.id) return;
                  event.preventDefault();
                  setSelectedId(item.id);
                  setContext({ id: item.id, x: event.clientX, y: event.clientY });
                }}
              >
                <Table.Td>
                  {rename?.id === item.id ? (
                    <form
                      className="rename-item"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void saveName(item);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape' && !busy) {
                          event.preventDefault();
                          setFeedback(undefined);
                          finishRename(item.id);
                        }
                      }}
                    >
                      <TextInput
                        ref={nameInput}
                        aria-label="Rename item"
                        value={rename.value}
                        readOnly={busy}
                        error={!rename.value.trim() ? 'Enter a name' : undefined}
                        onChange={(event) => setRename({ ...rename, value: event.currentTarget.value })}
                      />
                      <ActionIcon
                        aria-label="Save name"
                        type="submit"
                        disabled={busy || !rename.value.trim()}
                      >
                        <Check size={16} />
                      </ActionIcon>
                      <ActionIcon
                        aria-label="Cancel rename"
                        disabled={busy}
                        variant="subtle"
                        onClick={() => {
                          setFeedback(undefined);
                          finishRename(item.id);
                        }}
                      >
                        <X size={16} />
                      </ActionIcon>
                    </form>
                  ) : (
                    <button
                      id={'item-' + item.id}
                      className="row-button item-name"
                      title="Double-click or press F2 to rename"
                      aria-pressed={selected?.id === item.id}
                      onDoubleClick={() => startRename(item)}
                      onKeyDown={(event) => {
                        if (event.key === 'F2') {
                          event.preventDefault();
                          startRename(item);
                          return;
                        }
                        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                        event.preventDefault();
                        const next = visible[index + (event.key === 'ArrowDown' ? 1 : -1)];
                        if (next) {
                          setSelectedId(next.id);
                          document.getElementById('item-' + next.id)?.focus();
                        }
                      }}
                    >
                      <Check size={16} visibility={selected?.id === item.id ? 'visible' : 'hidden'} />
                      <span>
                        {item.name}
                        {item.manufacturer && <small>{item.manufacturer}</small>}
                      </span>
                    </button>
                  )}
                </Table.Td>
                <Table.Td>
                  <code>{item.manufacturerPartNumber || '—'}</code>
                </Table.Td>
                <Table.Td>
                  <Group gap="xs">
                    {item.category && <Badge>{item.category}</Badge>}
                    {item.tags.map((tag) => (
                      <Badge key={tag}>{tag}</Badge>
                    ))}
                  </Group>
                </Table.Td>
                <Table.Td ta="right">{item.totalQuantity}</Table.Td>
                <Table.Td>
                  {item.locations.map((l) => l.path + ' (' + l.quantity + ')').join(' · ') || 'Out of stock'}
                </Table.Td>
              </Table.Tr>
            ))}
            {!visible.length && (
              <Table.Tr>
                <Table.Td colSpan={5}>
                  <Text ta="center" c="dimmed" py="md">
                    {snapshot.items.length
                      ? 'No matches. Try clearing filters.'
                      : locations.length
                        ? 'No items yet. Add stock below.'
                        : 'Create a room in Layout to start adding stock.'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </Paper>
      {feedback && (
        <Group
          className={feedback.error ? 'inline-error' : 'inline-success'}
          role={feedback.error ? 'alert' : 'status'}
          justify="space-between"
        >
          <span>
            {feedback.error ? 'Error · ' : ''}
            {feedback.message}
          </span>
          <ActionIcon aria-label="Dismiss" variant="subtle" onClick={() => setFeedback(undefined)}>
            <X size={16} />
          </ActionIcon>
        </Group>
      )}
      <div className="inventory-bottom">
        <Paper withBorder className="detail-pane">
          {selected ? (
            <ItemDetail
              key={selected.id}
              item={selected}
              onRename={() => startRename(selected)}
              focus={focus}
              kind={kind}
              locations={locations}
              categories={categories}
              busy={busy}
              mutate={mutate}
              onOpenLayout={onOpenLayout}
              recent={recent[selected.id] ?? []}
              remember={(lot) =>
                setRecent((current) => ({
                  ...current,
                  [selected.id]: [
                    ...(current[selected.id] ?? []).filter((l) => locationKey(l) !== locationKey(lot)),
                    lot,
                  ],
                }))
              }
              onCategoryChange={() => setCategory(null)}
            />
          ) : (
            <Text c="dimmed">Select an item to manage stock.</Text>
          )}
        </Paper>
        <AddStockForm
          locations={locations}
          manufacturers={manufacturers}
          categories={categories}
          busy={busy}
          mutate={mutate}
          onOpenLayout={onOpenLayout}
        />
      </div>
      {context && context.id === selected?.id && (
        <Paper
          className="inventory-actions-menu"
          style={{
            left: Math.min(context.x, window.innerWidth - 264),
            top: Math.min(context.y, window.innerHeight - 208),
          }}
        >
          <Button variant="subtle" disabled={busy} onClick={() => startRename(selected)}>
            Rename
          </Button>
          <Button variant="subtle" onClick={() => document.getElementById('stock-quantity')?.focus()}>
            Manage stock
          </Button>
          {selected.locations.length === 1 && (
            <Button
              variant="subtle"
              disabled={busy}
              onClick={() =>
                void mutate(
                  'adjust_stock',
                  { lotId: selected.locations[0].lotId, delta: 1 },
                  'Added one to ' + selected.name,
                )
              }
            >
              Add one here
            </Button>
          )}
          <Button variant="subtle" onClick={() => void navigator.clipboard?.writeText(selected.name)}>
            Copy item name
          </Button>
        </Paper>
      )}
    </div>
  );
}

interface StockProps {
  locations: LocationOption[];
  categories: string[];
  busy: boolean;
  mutate: Mutate;
  onOpenLayout: Props['onOpenLayout'];
}

function ItemDetail({
  item,
  locations,
  categories,
  busy,
  mutate,
  recent,
  remember,
  onCategoryChange,
  onRename,
  onOpenLayout,
  focus,
  kind,
}: StockProps & {
  item: InventoryItem;
  recent: InventoryLocation[];
  remember: (value: InventoryLocation) => void;
  onCategoryChange: () => void;
  onRename: () => void;
  focus: Props['focus'];
  kind: string | null;
}) {
  const [quantity, setQuantity] = useState<number | string>(1);
  const [editing, setEditing] = useState(false);
  const [category, setCategory] = useState(item.category ?? '');
  const [transfer, setTransfer] = useState<{ source?: string; target: string }>();
  const [dimensions, setDimensions] = useState({ width: 10, depth: 10, height: 10 });
  const byKey = new Map(locations.map((option) => [option.value, option]));
  const lots = item.locations;
  const source = lots.find((l) => l.lotId === transfer?.source);
  const options = locations.filter((l) => !source || l.value !== locationKey(source));
  const destination = options.find((l) => l.value === transfer?.target);
  const amount = Number(quantity);
  const valid = validQuantity(quantity);
  const needsSize = destination?.spatial && !item.size;
  useEffect(() => {
    setTransfer(undefined);
    setQuantity(1);
  }, [focus]);
  useEffect(() => {
    const pane = document.querySelector('.detail-pane');
    if (pane) pane.scrollTop = 0;
    if (focus?.itemId === item.id)
      document.getElementById('lot-' + focus.lotId)?.scrollIntoView({ block: 'nearest' });
  }, [focus, item.id]);
  const adjust = async (key: string, delta: number) => {
    const lot = lots.find((l) => locationKey(l) === key);
    const option = byKey.get(key);
    if (!option || !valid || (!lot && delta < 0)) return;
    if (!lot && option.spatial && !item.size) {
      setTransfer({ target: key });
      return;
    }
    const previous = recent.find((l) => locationKey(l) === key);
    const ok = await mutate(
      lot ? 'adjust_stock' : 'put_back',
      lot
        ? { lotId: lot.lotId, delta }
        : {
            nodeId: option.nodeId,
            organizerId: option.organizerId,
            compartmentKey: option.compartmentKey,
            itemId: item.id,
            quantity: delta,
            placement: previous?.placement,
          },
      (delta < 0 ? 'Picked ' : 'Put back ') + amount + ' × ' + item.name + ' · ' + option.label,
    );
    if (ok) {
      if (delta < 0 && lot?.quantity === amount) remember(lot);
      setQuantity(1);
      setTransfer(undefined);
    }
  };
  const submit = async () => {
    if (!destination || !valid || (transfer?.source && !source)) return;
    const itemSize = needsSize
      ? {
          width: cmToMm(dimensions.width),
          depth: cmToMm(dimensions.depth),
          height: cmToMm(dimensions.height),
        }
      : undefined;
    const input = source
      ? {
          fromLotId: source.lotId,
          toNodeId: destination.nodeId,
          toOrganizerId: destination.organizerId,
          toCompartmentKey: destination.compartmentKey,
        }
      : {
          itemId: item.id,
          nodeId: destination.nodeId,
          organizerId: destination.organizerId,
          compartmentKey: destination.compartmentKey,
        };
    if (
      await mutate(
        source ? 'move_stock' : 'put_back',
        { ...input, quantity: amount, itemSize },
        (source ? 'Moved ' : 'Put back ') + amount + ' × ' + item.name + ' · ' + destination.label,
      )
    ) {
      setTransfer(undefined);
      setQuantity(1);
    }
  };
  const rows = lots.map(locationKey);
  for (const key of recent.map(locationKey)) if (byKey.has(key) && !rows.includes(key)) rows.push(key);
  rows.sort((a, b) => (byKey.get(a)?.label ?? '').localeCompare(byKey.get(b)?.label ?? ''));
  const moving = !!transfer;
  useEffect(() => {
    if (moving) document.querySelector<HTMLInputElement>('.transfer input')?.focus();
  }, [moving, transfer?.source]);
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Box>
          <Group gap="xs" wrap="nowrap">
            <Text className="title-md" onDoubleClick={onRename}>
              {item.name} · {item.totalQuantity} in stock
            </Text>
            <ActionIcon
              data-rename-action
              variant="subtle"
              aria-label="Rename item"
              title="Rename item (F2)"
              disabled={busy}
              onClick={onRename}
            >
              <Pencil size={16} />
            </ActionIcon>
          </Group>
          <Text c="dimmed">
            {[
              item.manufacturerPartNumber,
              item.size &&
                [item.size.width, item.size.depth, item.size.height].map(mmToCm).join(' × ') + ' cm',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </Box>
        <Button
          variant="subtle"
          onClick={() => {
            setCategory(item.category ?? '');
            setEditing(!editing);
          }}
        >
          Edit category
        </Button>
      </Group>
      {editing && (
        <Group
          component="form"
          align="end"
          onKeyDown={(event) => {
            if (event.key === 'Escape') setEditing(false);
          }}
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              await mutate(
                'set_item_category',
                { itemId: item.id, category: category.trim() },
                'Updated category for ' + item.name,
              )
            ) {
              onCategoryChange();
              setEditing(false);
            }
          }}
        >
          <Autocomplete
            autoFocus
            label="Category"
            data={categories}
            value={category}
            onChange={setCategory}
            clearable
          />
          <Button disabled={busy} type="submit">
            Save category
          </Button>
          <Button variant="default" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </Group>
      )}
      <Group align="end" justify="space-between">
        <NumberInput
          id="stock-quantity"
          label="Quantity"
          className="quantity"
          min={1}
          allowDecimal={false}
          allowNegative={false}
          value={quantity}
          onChange={setQuantity}
          error={!valid ? 'Enter a positive whole number' : undefined}
        />
        {!transfer && (
          <Button
            variant="default"
            disabled={busy || !locations.length}
            onClick={() => setTransfer({ target: '' })}
          >
            {rows.length ? 'Put back elsewhere' : 'Put back'}
          </Button>
        )}
      </Group>
      {transfer && (
        <Stack className="transfer" gap="xs">
          {transfer.source && (
            <Text>
              {source
                ? 'Move from ' + source.path + ' · ' + source.quantity + ' available'
                : 'Source no longer available'}
            </Text>
          )}
          {source && amount > source.quantity && (
            <Text role="alert" className="inline-error">
              Only {source.quantity} available. Reduce the quantity.
            </Text>
          )}
          <LocationSelect
            label={transfer.source ? 'Move to' : 'Put back in'}
            locations={options}
            value={transfer.target}
            onChange={(target) => setTransfer({ ...transfer, target })}
          />
          {needsSize && (
            <div className="compact-number-grid">
              {(['width', 'depth', 'height'] as const).map((field) => (
                <NumberInput
                  key={field}
                  label={field[0].toUpperCase() + field.slice(1) + ' (cm)'}
                  min={0.1}
                  decimalScale={1}
                  value={dimensions[field]}
                  onChange={(value) => setDimensions({ ...dimensions, [field]: Number(value) })}
                />
              ))}
            </div>
          )}
          <Group>
            <Button
              disabled={
                busy ||
                !destination ||
                !valid ||
                (!!transfer.source && (!source || source.quantity < amount)) ||
                (!!needsSize && Object.values(dimensions).some((v) => v <= 0))
              }
              onClick={submit}
            >
              {transfer.source ? 'Move stock' : 'Put back'}
            </Button>
            <Button variant="default" onClick={() => setTransfer(undefined)}>
              Cancel
            </Button>
          </Group>
        </Stack>
      )}
      {!rows.length && <Text c="dimmed">Out of stock. Choose a location to put stock back.</Text>}
      {!transfer &&
        rows.map((key) => {
          const option = byKey.get(key);
          const lot = lots.find((l) => locationKey(l) === key);
          if (!option) return null;
          const available = lot?.quantity ?? 0;
          return (
            <div
              className="lot-row"
              key={key}
              id={'lot-' + lot?.lotId}
              data-highlight={(!!lot && focus?.lotId === lot.lotId) || kind === option.kind || undefined}
            >
              <button
                className="row-button"
                title="Show in Layout"
                onClick={() => onOpenLayout(option.nodeId)}
              >
                <MapPin size={16} />
                <span>
                  {option.label}
                  <small>{storageKindLabel(option.kind)}</small>
                </span>
              </button>
              <strong>{available}</strong>
              <Group gap="xs">
                <Button
                  leftSection={<ArrowUpFromLine size={16} />}
                  disabled={busy || !valid || amount > available}
                  onClick={() => adjust(key, -amount)}
                >
                  Pick
                </Button>
                <Button
                  variant="default"
                  leftSection={<ArrowDownToLine size={16} />}
                  disabled={busy || !valid}
                  onClick={() => adjust(key, amount)}
                >
                  Put back
                </Button>
                <Button
                  variant="subtle"
                  disabled={busy || !lot || locations.length < 2}
                  onClick={() => setTransfer({ source: lot?.lotId, target: '' })}
                >
                  Move
                </Button>
              </Group>
            </div>
          );
        })}
    </Stack>
  );
}

function LocationSelect({
  label,
  locations,
  value,
  onChange,
  error,
}: {
  label: string;
  locations: LocationOption[];
  value: string;
  onChange: (value: string) => void;
  error?: React.ReactNode;
}) {
  const groups = new Map<string, LocationOption[]>();
  for (const option of locations) {
    const group = storageKindLabel(option.kind);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(option);
  }
  return (
    <Select
      className="location-select"
      label={label}
      searchable
      clearable
      placeholder="Search storage or cell"
      nothingFoundMessage="No matching locations"
      value={value || null}
      onChange={(next) => onChange(next ?? '')}
      error={error}
      data={Array.from(groups, ([group, items]) => ({
        group,
        items: items.map(({ label, value }) => ({ label, value })),
      }))}
    />
  );
}

function AddStockForm({
  locations,
  manufacturers,
  categories,
  busy,
  mutate,
  onOpenLayout,
}: StockProps & { manufacturers: string[] }) {
  const form = useForm({
    initialValues: {
      name: '',
      manufacturer: '',
      manufacturerPartNumber: '',
      category: '',
      tags: [] as string[],
      quantity: 1,
      locationKey: '',
      width: 10,
      depth: 10,
      height: 10,
    },
    validate: (values) => {
      const errors: Record<string, string> = {};
      if (!values.name.trim()) errors.name = 'Name is required';
      if (!locations.some((l) => l.value === values.locationKey)) errors.locationKey = 'Choose a location';
      if (!validQuantity(values.quantity)) errors.quantity = 'Quantity must be positive';
      if (locations.find((location) => location.value === values.locationKey)?.spatial) {
        if (Number(values.width) <= 0) errors.width = 'Required';
        if (Number(values.depth) <= 0) errors.depth = 'Required';
        if (Number(values.height) <= 0) errors.height = 'Required';
      }
      return errors;
    },
  });
  const submit = form.onSubmit(async (values) => {
    const location = locations.find((option) => option.value === values.locationKey);
    if (!location) return;
    if (
      await mutate(
        'add_or_create_item',
        {
          name: values.name,
          manufacturer: values.manufacturer,
          manufacturerPartNumber: values.manufacturerPartNumber,
          category: values.category,
          tags: values.tags,
          quantity: Number(values.quantity),
          nodeId: location.nodeId,
          organizerId: location.organizerId,
          compartmentKey: location.compartmentKey,
          size: location.spatial
            ? {
                width: cmToMm(Number(values.width)),
                depth: cmToMm(Number(values.depth)),
                height: cmToMm(Number(values.height)),
              }
            : undefined,
        },
        'Added ' + values.quantity + ' × ' + values.name + ' · ' + location.label,
      )
    ) {
      form.reset();
      form.setFieldValue('locationKey', location.value);
    }
  });
  const selectedLocation = locations.find((location) => location.value === form.values.locationKey);
  return (
    <Paper withBorder className="add-stock-pane" component="form" onSubmit={submit}>
      <Group justify="space-between">
        <Group gap="xs">
          <PackagePlus size={16} />
          <Text fw={700} size="sm">
            New stock
          </Text>
        </Group>
        <Button className="add-submit" type="submit" disabled={busy || !locations.length}>
          Add stock
        </Button>
      </Group>
      {!locations.length && (
        <Button variant="default" onClick={() => onOpenLayout('')}>
          Create storage
        </Button>
      )}
      <div className="stock-form-grid">
        <TextInput label="Item name" size="xs" withAsterisk {...form.getInputProps('name')} />
        <TextInput label="Part number" size="xs" {...form.getInputProps('manufacturerPartNumber')} />
        <Autocomplete
          label="Manufacturer"
          size="xs"
          data={manufacturers}
          {...form.getInputProps('manufacturer')}
        />
        <Autocomplete label="Category" size="xs" data={categories} {...form.getInputProps('category')} />
        <TagsInput label="Tags" size="xs" placeholder="Enter tag" {...form.getInputProps('tags')} />
        <NumberInput
          label="Quantity"
          size="xs"
          min={1}
          allowDecimal={false}
          {...form.getInputProps('quantity')}
        />
        <LocationSelect
          error={form.errors.locationKey}
          label="Stock location"
          value={form.values.locationKey}
          locations={locations}
          onChange={(value) => form.setFieldValue('locationKey', value)}
        />
        {selectedLocation?.spatial && (
          <>
            <NumberInput
              label="Item width (cm)"
              size="xs"
              min={0.1}
              decimalScale={1}
              withAsterisk
              {...form.getInputProps('width')}
            />
            <NumberInput
              label="Item depth (cm)"
              size="xs"
              min={0.1}
              decimalScale={1}
              withAsterisk
              {...form.getInputProps('depth')}
            />
            <NumberInput
              label="Item height (cm)"
              size="xs"
              min={0.1}
              decimalScale={1}
              withAsterisk
              {...form.getInputProps('height')}
            />
            <Text size="xs" c="dimmed">
              Direct stock is placed in this workspace and can be dragged in Layout.
            </Text>
          </>
        )}
      </div>
    </Paper>
  );
}
