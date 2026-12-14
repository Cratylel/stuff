import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  NumberInput,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { invoke } from '@tauri-apps/api/core';
import {
  Check,
  Archive,
  Armchair,
  Box as BoxIcon,
  Boxes,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderTree,
  ArrowLeft,
  ArrowRight,
  CornerLeftUp,
  Layers3,
  PackageOpen,
  PanelTop,
  Plus,
  Trash2,
  Warehouse,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { invokeSnapshot } from './api';
import { storageKindLabel } from './storage';
import { SpatialCanvas } from './SpatialCanvas';
import { childrenOf, cmToMm, mmToCm, workspaceFor } from './projection';
import type { Snapshot, StorageNode } from './types';

interface Props {
  snapshot: Snapshot;
  focus?: { id: string };
  onOpenStock: (itemId: string, lotId: string) => void;
  onSnapshot: (snapshot: Snapshot) => void;
  onOpenTypes: (kind: 'organizers' | 'racks') => void;
}
interface ContextTarget {
  nodeId: string;
  x: number;
  y: number;
}

export function LayoutView({ snapshot, focus, onSnapshot: publish, onOpenTypes, onOpenStock }: Props) {
  const firstRoom = snapshot.nodes.find((node) => node.kind === 'room')?.id;
  const [workspaceId, setWorkspaceId] = useState<string | undefined>(firstRoom);
  const [workspaceHistory, setWorkspaceHistory] = useState<string[]>(firstRoom ? [firstRoom] : []);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | undefined>(firstRoom);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(snapshot.nodes.filter((node) => node.kind === 'room').map((node) => node.id)),
  );
  const [error, setError] = useState<string>();
  const [depthLimit, setDepthLimit] = useState(6);
  const [contextTarget, setContextTarget] = useState<ContextTarget>();
  const [kindPickerId, setKindPickerId] = useState<string>();
  const [moving, setMoving] = useState(false);
  const [adding, setAdding] = useState<string>();
  const [filter, setFilter] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [viewKey, setViewKey] = useState(0);
  const workspace =
    snapshot.nodes.find((n) => n.id === workspaceId) ?? snapshot.nodes.find((n) => n.id === firstRoom);
  const selected = snapshot.nodes.find((n) => n.id === selectedId) ?? workspace;
  const addingTo = snapshot.nodes.find((n) => n.id === adding);
  const onSnapshot = (next: Snapshot) => {
    setError(undefined);
    publish(next);
  };
  const goToWorkspace = (id: string) => {
    if (workspaceHistory[historyIndex] !== id) {
      const history = [...workspaceHistory.slice(0, historyIndex + 1), id];
      setWorkspaceHistory(history);
      setHistoryIndex(history.length - 1);
    }
    setWorkspaceId(id);
    setError(undefined);
  };
  const reveal = (id: string) => {
    const ancestors: string[] = [];
    let current = snapshot.nodes.find((n) => n.id === id);
    while (current?.parentId) {
      ancestors.push(current.parentId);
      current = snapshot.nodes.find((n) => n.id === current?.parentId);
    }
    setExpanded((old) => new Set([...old, ...ancestors]));
    setDepthLimit((limit) => Math.max(limit, ancestors.length));
    setSelectedId(id);
  };
  const openWorkspace = (id: string) => {
    const target = workspaceFor(snapshot, id);
    if (target) goToWorkspace(target.id);
    reveal(id);
    setExpanded((old) => new Set([...old, id]));
  };
  const inspect = (id: string) => {
    const node = snapshot.nodes.find((n) => n.id === id);
    if (!node) return;
    if (node.id !== workspace?.id) goToWorkspace(node.parentId ?? id);
    reveal(id);
  };
  useEffect(() => {
    if (focus?.id) {
      setFilter(null);
      setSearch('');
      openWorkspace(focus.id);
    }
  }, [focus]);
  useEffect(() => {
    if (workspaceId === workspace?.id) return;
    setWorkspaceId(workspace?.id);
    setWorkspaceHistory(workspace ? [workspace.id] : []);
    setHistoryIndex(0);
  }, [workspace?.id, workspaceId]);
  const history = workspaceHistory.map((id) => snapshot.nodes.find((n) => n.id === id));
  const back = history.slice(0, historyIndex).map(Boolean).lastIndexOf(true);
  const forward = history.findIndex((n, i) => !!n && i > historyIndex);
  const navigate = (index: number) => {
    const node = history[index];
    if (node) {
      setHistoryIndex(index);
      setWorkspaceId(node.id);
      reveal(node.id);
    }
  };
  const goUp = () => {
    if (workspace?.parentId) openWorkspace(workspace.parentId);
  };
  const results = snapshot.nodes.filter(
    (n) => (!filter || n.kind === filter) && n.path.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const kinds = [...new Set(snapshot.nodes.map((n) => n.kind))].sort();
  const created = (next: Snapshot) => {
    const node = next.nodes.find(
      (n) =>
        !snapshot.nodes.some((old) => old.id === n.id) && (n.parentId ?? null) === (addingTo?.id ?? null),
    );
    onSnapshot(next);
    setCreatingRoom(false);
    setAdding(undefined);
    setFilter(null);
    setSearch('');
    if (node) {
      goToWorkspace(node.parentId ?? node.id);
      setSelectedId(node.id);
      setExpanded((old) => new Set([...old, node.parentId ?? node.id]));
    }
  };
  const showContextMenu = (nodeId: string, x: number, y: number) => {
    setSelectedId(nodeId);
    setContextTarget({ nodeId, x, y });
  };
  const moveInTree = async (nodeId: string, parentId: string) => {
    try {
      if (snapshot.nodes.find((n) => n.id === nodeId)?.parentId === parentId) return;
      onSnapshot(await invokeSnapshot('move_node', { nodeId, parentId }));
      setMoving(false);
      goToWorkspace(parentId);
      setExpanded((old) => new Set([...old, parentId]));
      setSelectedId(nodeId);
    } catch (reason) {
      setError(String(reason));
    }
  };
  return (
    <div
      className="layout-page"
      onClick={() => setContextTarget(undefined)}
      onKeyDown={(e) => {
        if (e.key === 'F2' && e.target instanceof HTMLElement) {
          const row = e.target.closest<HTMLElement>('[data-storage-id]');
          if (row?.dataset.storageId) {
            e.preventDefault();
            inspect(row.dataset.storageId);
            requestAnimationFrame(() => {
              const field = document.querySelector<HTMLInputElement>(
                '.layout-inspector [data-rename-action]',
              );
              field?.focus();
              field?.select();
            });
          }
        }
        if (e.key === 'Escape') setContextTarget(undefined);
      }}
    >
      <aside className="layout-tree">
        <div className="pane-title">
          <FolderTree size={16} />
          Storage
          <Button ml="auto" variant="subtle" disabled={!firstRoom} onClick={() => setCreatingRoom(true)}>
            Add room
          </Button>
        </div>
        <Stack p="sm" gap="xs">
          <TextInput
            label="Search storage"
            data-workspace-search
            onKeyDown={(event) => {
              if (event.key === 'Escape') setSearch('');
              if (event.key === 'Enter' && results.length) inspect(results[0].id);
            }}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          <Group wrap="nowrap" gap="xs">
            <Select
              label="Storage kind"
              placeholder="All kinds"
              clearable
              value={filter}
              onChange={setFilter}
              data={kinds.map((value) => ({ value, label: storageKindLabel(value) }))}
            />
            <NumberInput
              className="depth"
              hideControls
              label="Depth"
              min={1}
              allowDecimal={false}
              value={depthLimit}
              onChange={(value) => setDepthLimit(Math.max(1, Number(value) || 1))}
            />
          </Group>
        </Stack>
        <div className="tree-scroll">
          {filter || search ? (
            <Stack gap={0} p="xs">
              {results.map((n) => (
                <button
                  key={n.id}
                  className="row-button"
                  data-storage-id={n.id}
                  data-selected={n.id === selected?.id || undefined}
                  onClick={() => inspect(n.id)}
                  onDoubleClick={() => openWorkspace(n.id)}
                >
                  {selected?.id === n.id ? <Check size={16} /> : <TreeIcon kind={n.kind} />}
                  <span>
                    {n.name}
                    <small>{n.path}</small>
                  </span>
                </button>
              ))}
              {!results.length && <Text>No matches. Clear filters.</Text>}
            </Stack>
          ) : (
            <StorageTree
              snapshot={snapshot}
              depthLimit={depthLimit}
              selectedId={selected?.id}
              expanded={expanded}
              onToggle={(id) =>
                setExpanded((current) => {
                  const next = new Set(current);
                  next.has(id) ? next.delete(id) : next.add(id);
                  return next;
                })
              }
              onSelect={inspect}
              onOpen={openWorkspace}
              onMove={moveInTree}
              onContextMenu={showContextMenu}
            />
          )}
        </div>
      </aside>
      <main className="layout-center">
        {error && (
          <div role="alert" className="inline-error">
            {error}
            <Button variant="subtle" onClick={() => setError(undefined)}>
              Dismiss
            </Button>
          </div>
        )}
        {workspace ? (
          <>
            <Group className="workspace-navigation" gap="xs">
              <ActionIcon
                aria-label="Back"
                variant="subtle"
                disabled={back < 0}
                onClick={() => navigate(back)}
              >
                <ArrowLeft size={16} />
              </ActionIcon>
              <ActionIcon
                aria-label="Forward"
                variant="subtle"
                disabled={forward < 0}
                onClick={() => navigate(forward)}
              >
                <ArrowRight size={16} />
              </ActionIcon>
              <ActionIcon aria-label="Up" variant="subtle" disabled={!workspace.parentId} onClick={goUp}>
                <CornerLeftUp size={16} />
              </ActionIcon>
              <Text flex={1} truncate title={workspace.path}>
                {workspace.path}
              </Text>
              <Button variant="default" onClick={() => setViewKey((key) => key + 1)}>
                Fit view
              </Button>
              {!!workspace.allowedChildKinds.length && (
                <Button
                  onClick={() => {
                    setError(undefined);
                    setAdding(workspace.id);
                  }}
                >
                  Add storage
                </Button>
              )}
            </Group>
            <div
              className="canvas-container"
              onContextMenu={(event) => {
                if (event.defaultPrevented) return;
                event.preventDefault();
                if (workspace.allowedChildKinds.length) setAdding(workspace.id);
              }}
            >
              <SpatialCanvas
                key={workspace.id + viewKey}
                snapshot={snapshot}
                workspace={workspace}
                selectedId={selected?.id}
                onSelect={(id) => reveal(id || workspace.id)}
                onOpenWorkspace={openWorkspace}
                onNodeContextMenu={showContextMenu}
                onSnapshot={onSnapshot}
                onError={setError}
                onOpenStock={onOpenStock}
              />
            </div>
          </>
        ) : (
          <CreateRoom onSnapshot={created} onError={setError} />
        )}
      </main>
      <aside className="layout-inspector">
        <Inspector snapshot={snapshot} node={selected} onSnapshot={onSnapshot} onError={setError} />
        {selected && (
          <Stack gap="xs" p="sm">
            {selected.kind !== 'fixture' && selected.id !== workspace?.id && (
              <Button variant="default" onClick={() => openWorkspace(selected.id)}>
                Open workspace
              </Button>
            )}
            {!!selected.allowedChildKinds.length && selected.id !== workspace?.id && (
              <Button variant="default" onClick={() => setAdding(selected.id)}>
                Add storage here
              </Button>
            )}
            {selected.parentId && (
              <Button
                variant="default"
                onClick={() => {
                  setMoving(true);
                  setError(undefined);
                }}
              >
                Move storage
              </Button>
            )}
            <Button
              variant="default"
              onClick={(event) => {
                event.stopPropagation();
                showContextMenu(selected.id, event.clientX, event.clientY);
              }}
            >
              Storage actions
            </Button>
            {snapshot.stockLots
              .filter((l) => l.nodeId === selected.id)
              .map((l) => (
                <button className="row-button" key={l.id} onClick={() => onOpenStock(l.itemId, l.id)}>
                  {snapshot.items.find((i) => i.id === l.itemId)?.name} · {l.quantity}{' '}
                  {l.compartmentKey && '· Cell ' + l.compartmentKey}
                </button>
              ))}
          </Stack>
        )}
      </aside>
      {contextTarget && (
        <NodeActionsMenu
          snapshot={snapshot}
          target={contextTarget}
          onSnapshot={onSnapshot}
          onError={setError}
          onOpen={openWorkspace}
          onPickKind={setKindPickerId}
          onOpenTypes={onOpenTypes}
          onClose={() => setContextTarget(undefined)}
        />
      )}
      {moving && selected && (
        <MoveStorage
          key={selected.id}
          node={selected}
          snapshot={snapshot}
          onClose={() => setMoving(false)}
          error={error}
          onMove={moveInTree}
        />
      )}
      <Modal
        opened={!!addingTo}
        onClose={() => setAdding(undefined)}
        title={'Add storage to ' + addingTo?.name}
      >
        {addingTo && (
          <CreateChild
            key={addingTo.id}
            snapshot={snapshot}
            node={addingTo}
            onSnapshot={created}
            onError={setError}
            onOpenTypes={(kind) => {
              setAdding(undefined);
              onOpenTypes(kind);
            }}
          />
        )}
        {error && (
          <div role="alert" className="inline-error">
            {error}
          </div>
        )}
      </Modal>
      <Modal opened={creatingRoom} onClose={() => setCreatingRoom(false)} title="Add room">
        <CreateRoom onSnapshot={created} onError={setError} />
        {error && (
          <div role="alert" className="inline-error">
            {error}
          </div>
        )}
      </Modal>
      <StorageKindPicker
        key={kindPickerId}
        snapshot={snapshot}
        nodeId={kindPickerId}
        onSnapshot={onSnapshot}
        onClose={() => setKindPickerId(undefined)}
      />
    </div>
  );
}

function MoveStorage({
  node,
  snapshot,
  onClose,
  onMove,
  error,
}: {
  node: StorageNode;
  snapshot: Snapshot;
  onClose: () => void;
  onMove: (id: string, parent: string) => Promise<void>;
  error?: string;
}) {
  const [parent, setParent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const excluded = new Set([node.id]);
  for (const id of excluded) for (const child of childrenOf(snapshot, id)) excluded.add(child.id);
  const options = snapshot.nodes
    .filter((n) => !excluded.has(n.id) && n.id !== node.parentId && n.allowedChildKinds.includes(node.kind))
    .map((n) => ({ label: n.path, value: n.id }));
  return (
    <Modal opened onClose={onClose} title={'Move ' + node.name}>
      <Stack>
        {error && (
          <div className="inline-error" role="alert">
            {error}
          </div>
        )}
        {options.length ? (
          <Select label="New parent" data={options} searchable value={parent} onChange={setParent} />
        ) : (
          <Text>No compatible destination. Add storage first.</Text>
        )}
        <Group justify="end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!parent}
            loading={busy}
            onClick={async () => {
              if (parent) {
                setBusy(true);
                await onMove(node.id, parent);
                setBusy(false);
              }
            }}
          >
            Move storage
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CreateRoom({
  onSnapshot,
  onError,
}: {
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
}) {
  const form = useForm({ initialValues: { name: 'Bedroom', width: 400, depth: 350, height: 250 } });
  const create = form.onSubmit(async (values) => {
    try {
      onSnapshot(
        await invokeSnapshot('create_node', {
          name: values.name,
          kind: 'room',
          size: {
            width: cmToMm(Number(values.width)),
            depth: cmToMm(Number(values.depth)),
            height: cmToMm(Number(values.height)),
          },
        }),
      );
    } catch (reason) {
      onError(String(reason));
    }
  });
  return (
    <Box className="empty-canvas">
      <Paper withBorder p="md" className="room-bootstrap" component="form" onSubmit={create}>
        <Group gap="xs">
          <Warehouse size={16} />
          <Text fw={700}>Room dimensions</Text>
        </Group>
        <Text size="xs" c="dimmed" mt="xs">
          Enter the usable space in centimetres.
        </Text>
        <TextInput label="Room name" size="xs" mt="sm" {...form.getInputProps('name')} />
        <Text size="xs" c="dimmed" mt="sm">
          Dimensions (cm)
        </Text>
        <div className="compact-number-grid">
          <NumberInput label="Width" size="xs" min={1} step={1} {...form.getInputProps('width')} />
          <NumberInput label="Depth" size="xs" min={1} step={1} {...form.getInputProps('depth')} />
          <NumberInput label="Ceiling height" size="xs" min={1} step={1} {...form.getInputProps('height')} />
        </div>
        <Button type="submit" size="xs" loading={form.submitting} mt="sm" leftSection={<Plus size={16} />}>
          Create room
        </Button>
      </Paper>
    </Box>
  );
}

function StorageTree({
  snapshot,
  depthLimit,
  selectedId,
  expanded,
  onToggle,
  onSelect,
  onOpen,
  onMove,
  onContextMenu,
}: {
  snapshot: Snapshot;
  depthLimit: number;
  selectedId?: string;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onMove: (nodeId: string, parentId: string) => void;
  onContextMenu: (id: string, x: number, y: number) => void;
}) {
  const roots = snapshot.nodes.filter((node) => !node.parentId);
  return (
    <Stack gap={0} p="xs">
      {roots.map((node) => (
        <TreeRow
          key={node.id}
          snapshot={snapshot}
          node={node}
          depth={0}
          depthLimit={depthLimit}
          selectedId={selectedId}
          expanded={expanded}
          onToggle={onToggle}
          onSelect={onSelect}
          onOpen={onOpen}
          onMove={onMove}
          onContextMenu={onContextMenu}
        />
      ))}
    </Stack>
  );
}

function TreeRow({
  snapshot,
  node,
  depth,
  depthLimit,
  selectedId,
  expanded,
  onToggle,
  onSelect,
  onOpen,
  onMove,
  onContextMenu,
}: {
  snapshot: Snapshot;
  node: StorageNode;
  depth: number;
  depthLimit: number;
  selectedId?: string;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onMove: (nodeId: string, parentId: string) => void;
  onContextMenu: (id: string, x: number, y: number) => void;
}) {
  const children = childrenOf(snapshot, node.id).sort((left, right) => {
    if (node.kind === 'rack' && left.kind === 'shelf' && right.kind === 'shelf') {
      return (right.placement?.z ?? 0) - (left.placement?.z ?? 0);
    }
    return left.name.localeCompare(right.name);
  });
  const canExpand = children.length > 0 && depth < depthLimit;
  const isOpen = expanded.has(node.id);
  return (
    <>
      <Group
        className="tree-row"
        data-storage-id={node.id}
        tabIndex={0}
        role="button"
        onKeyDown={(e) => {
          if (e.currentTarget !== e.target) return;
          if (e.key === 'Enter') onOpen(node.id);
          if (e.key === ' ') {
            e.preventDefault();
            onSelect(node.id);
          }
        }}
        data-selected={selectedId === node.id || undefined}
        gap="xs"
        wrap="nowrap"
        pl={depth * 12}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData('application/x-stuff-node', node.id);
          event.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(event) => {
          if (
            event.dataTransfer.types.includes('application/x-stuff-node') &&
            node.allowedChildKinds.length
          ) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={(event) => {
          const sourceId = event.dataTransfer.getData('application/x-stuff-node');
          if (sourceId && sourceId !== node.id) onMove(sourceId, node.id);
        }}
        onClick={() => onSelect(node.id)}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onContextMenu(node.id, event.clientX, event.clientY);
        }}
        onDoubleClick={() => onOpen(node.id)}
        title={node.path}
      >
        <ActionIcon
          aria-label={(isOpen ? 'Collapse ' : 'Expand ') + node.name}
          onDoubleClick={(e) => e.stopPropagation()}
          aria-expanded={isOpen}
          variant="subtle"
          color="gray"
          disabled={!canExpand}
          onClick={(event) => {
            event.stopPropagation();
            if (canExpand) onToggle(node.id);
          }}
        >
          {canExpand && (isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />)}
        </ActionIcon>
        {selectedId === node.id ? <Check size={16} /> : <TreeIcon kind={node.kind} />}
        <Text size="xs" flex={1} truncate>
          {node.name}
        </Text>
        {node.kind === 'fixture' && (
          <Text c="dimmed" size="xs">
            fixture
          </Text>
        )}
      </Group>
      {canExpand &&
        isOpen &&
        children.map((child) => (
          <TreeRow
            key={child.id}
            snapshot={snapshot}
            node={child}
            depth={depth + 1}
            depthLimit={depthLimit}
            selectedId={selectedId}
            expanded={expanded}
            onToggle={onToggle}
            onSelect={onSelect}
            onOpen={onOpen}
            onMove={onMove}
            onContextMenu={onContextMenu}
          />
        ))}
      {children.length > 0 && depth === depthLimit && (
        <Text size="xs" c="dimmed" pl={(depth + 1) * 12}>
          Descendants hidden by depth limit
        </Text>
      )}
    </>
  );
}

function NodeActionsMenu({
  snapshot,
  target,
  onSnapshot,
  onError,
  onOpen,
  onPickKind,
  onOpenTypes,
  onClose,
}: {
  snapshot: Snapshot;
  target: ContextTarget;
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
  onOpen: (id: string) => void;
  onPickKind: (id: string) => void;
  onOpenTypes: (kind: 'organizers' | 'racks') => void;
  onClose: () => void;
}) {
  const node = snapshot.nodes.find((candidate) => candidate.id === target.nodeId);
  if (!node) return null;
  const openable = node.kind !== 'fixture';
  const descendants = countSubtreeNodes(snapshot, node.id) - 1;
  const left = Math.max(8, Math.min(target.x, window.innerWidth - 264));
  const top = Math.max(8, Math.min(target.y, window.innerHeight - 420));
  const duplicate = async () => {
    try {
      onSnapshot(await invoke<Snapshot>('clone_storage_subtree', { nodeIdValue: node.id }));
      onClose();
    } catch (reason) {
      onError(String(reason));
    }
  };
  const rename = () => {
    onClose();
    const field = document.querySelector<HTMLInputElement>('.layout-inspector [data-rename-action]');
    field?.focus();
    field?.select();
  };
  const captureType = async () => {
    if (node.kind !== 'rack' && node.kind !== 'organizer') return;
    const templateName = window.prompt('New reusable type name', `${node.name} type`);
    if (!templateName) return;
    try {
      onSnapshot(
        await invokeSnapshot(
          node.kind === 'rack' ? 'save_rack_as_template' : 'save_organizer_as_template',
          node.kind === 'rack'
            ? { rackId: node.id, templateName }
            : { organizerNodeId: node.id, templateName },
        ),
      );
      onClose();
      onOpenTypes(node.kind === 'rack' ? 'racks' : 'organizers');
    } catch (reason) {
      onError(String(reason));
    }
  };
  const removeWithChildren = async () => {
    const scope = descendants
      ? ` and its ${descendants} nested ${descendants === 1 ? 'object' : 'objects'}`
      : '';
    if (
      !window.confirm(
        `Delete “${node.name}”${scope}?\n\nStuff will refuse if any stock, reservations, or occupancy data are still inside it.`,
      )
    )
      return;
    try {
      onSnapshot(await invoke<Snapshot>('delete_storage_subtree', { nodeIdValue: node.id }));
      onClose();
    } catch (reason) {
      onError(String(reason));
    }
  };
  const orphanChildren = async () => {
    if (
      !window.confirm(
        `Delete “${node.name}” but keep its direct children?\n\nThe children move to this object’s parent and become unplaced.`,
      )
    )
      return;
    try {
      onSnapshot(await invoke<Snapshot>('delete_storage_orphan_children', { nodeIdValue: node.id }));
      onClose();
    } catch (reason) {
      onError(String(reason));
    }
  };
  const directChildren = snapshot.nodes.filter((candidate) => candidate.parentId === node.id).length;
  return (
    <Paper
      className="node-actions-menu"
      role="group"
      aria-label="Storage actions"
      ref={(element) => {
        if (element && !element.contains(document.activeElement)) element.querySelector('button')?.focus();
      }}
      withBorder
      style={{ left, top }}
      onClick={(event) => event.stopPropagation()}
    >
      <Text size="xs" fw={700} lineClamp={1}>
        {node.name}
      </Text>
      <Text size="xs" c="dimmed" mb="xs">
        {node.path}
      </Text>
      {openable && (
        <Button
          size="xs"
          variant="subtle"
          fullWidth
          justify="flex-start"
          onClick={() => {
            onOpen(node.id);
            onClose();
          }}
        >
          Open workspace
        </Button>
      )}
      <Button size="xs" variant="subtle" fullWidth justify="flex-start" onClick={rename}>
        Rename…
      </Button>
      {node.parentId && (
        <Button
          size="xs"
          variant="subtle"
          fullWidth
          justify="flex-start"
          onClick={() => {
            onPickKind(node.id);
            onClose();
          }}
        >
          Change storage kind…
        </Button>
      )}
      {(node.kind === 'rack' || node.kind === 'organizer') && (
        <Button size="xs" variant="subtle" fullWidth justify="flex-start" onClick={() => void captureType()}>
          Make reusable type…
        </Button>
      )}
      <Button
        size="xs"
        variant="subtle"
        fullWidth
        justify="flex-start"
        leftSection={<Copy size={16} />}
        onClick={() => void duplicate()}
      >
        Duplicate layout
      </Button>
      <Divider my="xs" />
      {descendants > 0 ? (
        <Button
          size="xs"
          variant="subtle"
          className="destructive"
          fullWidth
          justify="flex-start"
          leftSection={<Trash2 size={16} />}
          onClick={() => void removeWithChildren()}
        >
          Delete with children
        </Button>
      ) : (
        <Button
          size="xs"
          variant="subtle"
          className="destructive"
          fullWidth
          justify="flex-start"
          leftSection={<Trash2 size={16} />}
          onClick={() => void removeWithChildren()}
        >
          Delete
        </Button>
      )}
      {node.parentId && directChildren > 0 && (
        <Button
          size="xs"
          variant="subtle"
          className="destructive"
          fullWidth
          justify="flex-start"
          onClick={() => void orphanChildren()}
        >
          Delete, keep children
        </Button>
      )}
    </Paper>
  );
}

function StorageKindPicker({
  snapshot,
  nodeId,
  onSnapshot,
  onClose,
}: {
  snapshot: Snapshot;
  nodeId?: string;
  onSnapshot: (snapshot: Snapshot) => void;
  onClose: () => void;
}) {
  const node = snapshot.nodes.find((candidate) => candidate.id === nodeId);
  const parent = snapshot.nodes.find((candidate) => candidate.id === node?.parentId);
  const kinds =
    node?.kind === 'organizer'
      ? ['organizer', 'cell_less_organizer']
      : node
        ? (parent?.allowedChildKinds ?? (node.kind === 'room' ? ['room'] : []))
        : [];
  const currentTemplateId =
    snapshot.organizers.find((instance) => instance.nodeId === node?.id)?.templateId ?? '';
  const form = useForm({ initialValues: { kind: node?.kind ?? '', templateId: currentTemplateId } });
  useEffect(
    () => form.setValues({ kind: node?.kind ?? '', templateId: currentTemplateId }),
    [node?.id, currentTemplateId],
  );
  const [failure, setFailure] = useState('');
  const submit = form.onSubmit(async (values) => {
    if (!node) return;
    try {
      if (values.kind === 'organizer' && !values.templateId) throw new Error('Choose an organizer type.');
      const next =
        values.kind === 'organizer'
          ? await invokeSnapshot('assign_organizer_template', {
              organizerNodeId: node.id,
              templateId: values.templateId,
            })
          : await invokeSnapshot('update_node', { nodeId: node.id, kind: values.kind });
      onSnapshot(next);
      onClose();
    } catch (reason) {
      setFailure(String(reason));
    }
  });
  return (
    <Modal opened={Boolean(node)} onClose={onClose} title="Change storage kind" size="sm">
      {failure && (
        <div className="inline-error" role="alert">
          {failure}
        </div>
      )}
      <Text size="sm" c="dimmed">
        Choose an undivided organizer for a single storage area.
      </Text>
      <Box component="form" onSubmit={submit}>
        <Select
          label="Storage kind"
          mt="sm"
          data={kinds.map((kind) => ({ value: kind, label: storageKindLabel(kind) }))}
          {...form.getInputProps('kind')}
        />
        {form.values.kind === 'organizer' && (
          <Select
            label="Organizer type"
            mt="sm"
            data={snapshot.organizerTemplates.map((template) => ({
              value: template.id,
              label: template.name,
            }))}
            {...form.getInputProps('templateId')}
          />
        )}
        <Group justify="end" mt="md">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Change kind</Button>
        </Group>
      </Box>
    </Modal>
  );
}

function countSubtreeNodes(snapshot: Snapshot, rootId: string): number {
  const pending = [rootId];
  let count = 0;
  while (pending.length) {
    const id = pending.pop()!;
    count += 1;
    pending.push(...snapshot.nodes.filter((node) => node.parentId === id).map((node) => node.id));
  }
  return count;
}

function Inspector({
  snapshot,
  node,
  onSnapshot,
  onError,
}: {
  snapshot: Snapshot;
  node?: StorageNode;
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
}) {
  if (!node)
    return (
      <Box className="inspector-empty">
        <PanelTop size={16} />
        <Text size="sm" c="dimmed">
          Select one physical object.
        </Text>
      </Box>
    );
  return (
    <div>
      <div className="pane-title">
        <TreeIcon kind={node.kind} />
        <span>Properties</span>
      </div>
      <Box p="sm">
        <Badge variant="light">{storageKindLabel(node.kind)}</Badge>
        <Text fw={700} mt="xs">
          {node.name}
        </Text>
        <Text size="xs" c="dimmed" lineClamp={2}>
          {node.path}
        </Text>
        <Divider my="sm" />
        <NodeEditor
          key={JSON.stringify(node)}
          snapshot={snapshot}
          node={node}
          onSnapshot={onSnapshot}
          onError={onError}
        />
      </Box>
    </div>
  );
}

function NodeEditor({
  snapshot,
  node,
  onSnapshot,
  onError,
}: {
  snapshot: Snapshot;
  node: StorageNode;
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
}) {
  const form = useForm({ initialValues: nodeValues(node) });

  const organizerTemplate =
    node.kind === 'organizer'
      ? snapshot.organizerTemplates.find(
          (template) =>
            snapshot.organizers.find((organizer) => organizer.nodeId === node.id)?.templateId === template.id,
        )
      : undefined;
  const parent = snapshot.nodes.find((candidate) => candidate.id === node.parentId);
  const rackShelf = node.kind === 'shelf' && parent?.kind === 'rack';
  const save = async (values = form.getValues()) => {
    try {
      const input: Record<string, unknown> = { nodeId: node.id, name: values.name };
      if (node.parentId && (!node.placement || form.isDirty('x') || form.isDirty('y') || form.isDirty('z'))) {
        input.placement = rackShelf
          ? { x: node.placement?.x ?? 0, y: node.placement?.y ?? 0, z: cmToMm(Number(values.z)) }
          : { x: cmToMm(Number(values.x)), y: cmToMm(Number(values.y)), z: cmToMm(Number(values.z)) };
      }
      if (
        node.kind !== 'organizer' &&
        (!node.size || form.isDirty('width') || form.isDirty('height') || form.isDirty('depth'))
      ) {
        input.size = rackShelf
          ? {
              width: node.size?.width ?? 1,
              depth: node.size?.depth ?? 1,
              height: cmToMm(Number(values.height)),
            }
          : {
              width: cmToMm(Number(values.width)),
              depth: cmToMm(Number(values.depth)),
              height: cmToMm(Number(values.height)),
            };
      }
      onSnapshot(await invokeSnapshot('update_node', input));
    } catch (reason) {
      onError(String(reason));
    }
  };
  const sizeHeading =
    node.dimensionSemantics === 'usable'
      ? 'Usable dimensions'
      : node.dimensionSemantics === 'roomBounds'
        ? 'Room dimensions'
        : 'Outer dimensions';
  return (
    <Box component="form" onSubmit={form.onSubmit((values) => save(values))}>
      <TextInput
        required
        label="Name"
        size="xs"
        data-rename-action
        {...form.getInputProps('name')}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            form.setFieldValue('name', node.name);
            event.currentTarget.blur();
          }
        }}
      />
      {node.kind === 'organizer' ? (
        <Text size="xs" c="dimmed" mt="sm">
          Size comes from organizer type <b>{organizerTemplate?.name ?? 'unknown'}</b>
          {organizerTemplate &&
            ` · ${mmToCm(organizerTemplate.outerSize.width)} × ${mmToCm(organizerTemplate.outerSize.depth)} × ${mmToCm(organizerTemplate.outerSize.height)} cm`}
        </Text>
      ) : rackShelf ? (
        <>
          <Text size="xs" c="dimmed" mt="sm">
            Shelf footprint {mmToCm(node.size?.width ?? 0)} × {mmToCm(node.size?.depth ?? 0)} cm.
          </Text>
          <Text size="xs" c="dimmed" mt="sm">
            Shelf level (cm)
          </Text>
          <div className="compact-number-grid">
            <NumberInput
              label="Base height"
              size="xs"
              min={0}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('z')}
            />
            <NumberInput
              label="Clear height"
              size="xs"
              min={0.5}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('height')}
            />
          </div>
        </>
      ) : (
        <>
          <Text size="xs" c="dimmed" mt="sm">
            {sizeHeading} (cm)
          </Text>
          <div className="compact-number-grid">
            <NumberInput
              label="Width"
              size="xs"
              min={0.5}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('width')}
            />
            <NumberInput
              label="Depth"
              size="xs"
              min={0.5}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('depth')}
            />
            <NumberInput
              label={node.kind === 'room' ? 'Ceiling height' : 'Height'}
              size="xs"
              min={0.5}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('height')}
            />
          </div>
        </>
      )}
      {node.parentId && !rackShelf && <PlacementInputs form={form} parentName={parent?.name} />}
      <Group mt="md" gap="xs">
        <Button
          type="submit"
          disabled={!form.isDirty() && !!node.size && (!node.parentId || !!node.placement)}
          loading={form.submitting}
        >
          {node.parentId && !node.placement ? 'Save and place' : 'Save changes'}
        </Button>
        <Button variant="default" onClick={() => form.reset()}>
          Reset
        </Button>
      </Group>
    </Box>
  );
}

function CreateChild({
  snapshot,
  node,
  onSnapshot,
  onError,
  onOpenTypes,
}: {
  snapshot: Snapshot;
  node: StorageNode;
  onSnapshot: (snapshot: Snapshot) => void;
  onError: (message: string) => void;
  onOpenTypes: (kind: 'organizers' | 'racks') => void;
}) {
  const options = node.allowedChildKinds.map((kind) => ({ value: kind, label: storageKindLabel(kind) }));
  const organizerTypes = snapshot.organizerTemplates;
  const [rackType, setRackType] = useState<string | null>(null);
  const form = useForm({ initialValues: childValues(node, organizerTypes[0]?.id) });
  useEffect(() => form.setValues(childValues(node, organizerTypes[0]?.id)), [node.id, organizerTypes[0]?.id]);
  if (!options.length)
    return (
      <Text size="xs" c="dimmed">
        This object cannot contain physical storage.
      </Text>
    );
  const create = form.onSubmit(async (values) => {
    try {
      const size = {
        width: cmToMm(Number(values.width)),
        depth: cmToMm(Number(values.depth)),
        height: cmToMm(Number(values.height)),
      };
      const placement = {
        x: cmToMm(Number(values.x)),
        y: cmToMm(Number(values.y)),
        z: cmToMm(Number(values.z)),
      };
      if (values.kind === 'rack' && rackType) {
        onSnapshot(
          await invokeSnapshot('instantiate_rack_template', {
            rackName: values.name,
            roomId: node.id,
            templateId: rackType,
            placement,
          }),
        );
      } else if (values.kind === 'shelf' && node.kind === 'rack') {
        onSnapshot(
          await invokeSnapshot('create_shelf', {
            name: values.name,
            parentId: node.id,
            placementKind: 'rack',
            altitude: cmToMm(Number(values.altitude)),
            usableHeight: cmToMm(Number(values.usableHeight)),
          }),
        );
      } else if (values.kind === 'shelf' && node.kind === 'room') {
        onSnapshot(
          await invokeSnapshot('create_shelf', {
            name: values.name,
            parentId: node.id,
            placementKind: 'room',
            usableSize: size,
            placement,
          }),
        );
      } else if (values.kind === 'organizer') {
        if (!values.templateId) {
          onError('Create or select an organizer type first.');
          return;
        }
        onSnapshot(
          await invokeSnapshot('create_organizer_from_template', {
            organizerName: values.name,
            parentId: node.id,
            templateId: values.templateId,
            placement,
          }),
        );
      } else {
        onSnapshot(
          await invokeSnapshot('create_node', {
            name: values.name,
            kind: values.kind,
            parentId: node.id,
            size,
            placement,
          }),
        );
      }
      form.setFieldValue('name', '');
    } catch (reason) {
      onError(String(reason));
    }
  });
  const kind = form.values.kind;
  const rackShelf = kind === 'shelf' && node.kind === 'rack';

  return (
    <Box component="form" onSubmit={create}>
      <TextInput
        required
        label="Name"
        placeholder={`e.g. ${kind === 'shelf' ? 'Parts shelf' : kind === 'fixture' ? 'Workbench' : 'Cable box'}`}
        size="xs"
        {...form.getInputProps('name')}
      />
      <Select label="Storage kind" data={options} size="xs" mt="xs" {...form.getInputProps('kind')} />
      {kind === 'rack' && (
        <Select
          label="Rack type"
          mt="xs"
          clearable
          placeholder="Custom rack"
          value={rackType}
          onChange={setRackType}
          data={snapshot.rackTemplates.map((t) => ({ value: t.id, label: t.name }))}
        />
      )}
      {kind === 'rack' && rackType ? (
        <PlacementInputs form={form} parentName={node.name} />
      ) : rackShelf ? (
        <>
          <Text size="xs" c="dimmed" mt="sm">
            Shelf footprint {mmToCm(Math.max(0, (node.size?.width ?? 0) - 10))} ×{' '}
            {mmToCm(Math.max(0, (node.size?.depth ?? 0) - 10))} cm.
          </Text>
          <Text size="xs" c="dimmed" mt="sm">
            Shelf level (cm)
          </Text>
          <div className="compact-number-grid">
            <NumberInput
              label="Base height"
              size="xs"
              min={0}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('altitude')}
            />
            <NumberInput
              label="Clear height"
              size="xs"
              min={0.5}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('usableHeight')}
            />
          </div>
        </>
      ) : kind === 'organizer' ? (
        <>
          {organizerTypes.length ? (
            <Select
              label="Organizer type"
              size="xs"
              mt="xs"
              data={organizerTypes.map((template) => ({
                value: template.id,
                label: `${template.name} · ${mmToCm(template.outerSize.width)} × ${mmToCm(template.outerSize.depth)} × ${mmToCm(template.outerSize.height)} cm`,
              }))}
              {...form.getInputProps('templateId')}
            />
          ) : (
            <Button variant="light" size="xs" mt="sm" onClick={() => onOpenTypes('organizers')}>
              Make an organizer type
            </Button>
          )}
          <PlacementInputs form={form} parentName={node.name} />
        </>
      ) : (
        <>
          <Text size="xs" c="dimmed" mt="sm">
            {kind === 'shelf' ? 'Usable shelf dimensions' : 'Outer dimensions'} (cm)
          </Text>
          <div className="compact-number-grid">
            <NumberInput
              label="Width"
              size="xs"
              min={0.5}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('width')}
            />
            <NumberInput
              label="Depth"
              size="xs"
              min={0.5}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('depth')}
            />
            <NumberInput
              label="Height"
              size="xs"
              min={0.5}
              step={0.5}
              decimalScale={1}
              {...form.getInputProps('height')}
            />
          </div>
          <PlacementInputs form={form} parentName={node.name} />
        </>
      )}
      <Button
        type="submit"
        size="xs"
        loading={form.submitting}
        mt="sm"
        leftSection={<Plus size={16} />}
        disabled={kind === 'organizer' && !organizerTypes.length}
      >
        Add {storageKindLabel(kind).toLowerCase()}
      </Button>
    </Box>
  );
}

function PlacementInputs({
  form,
  parentName,
}: {
  form: Pick<ReturnType<typeof useForm<{ x: number; y: number; z: number }>>, 'getInputProps'>;
  parentName?: string;
}) {
  return (
    <>
      <Text size="xs" c="dimmed" mt="sm">
        Position inside {parentName ?? 'parent'} (cm)
      </Text>
      <div className="compact-number-grid">
        <NumberInput label="Left" size="xs" step={0.5} decimalScale={1} {...form.getInputProps('x')} />
        <NumberInput label="From front" size="xs" step={0.5} decimalScale={1} {...form.getInputProps('y')} />
        <NumberInput label="Base height" size="xs" step={0.5} decimalScale={1} {...form.getInputProps('z')} />
      </div>
    </>
  );
}

function childValues(node: StorageNode, templateId?: string) {
  return {
    name: '',
    kind: node.allowedChildKinds[0] ?? '',
    width: 30,
    depth: 20,
    height: 10,
    x: 0,
    y: 0,
    z: 0,
    altitude: 0,
    usableHeight: 10,
    templateId: templateId ?? '',
  };
}

function nodeValues(node: StorageNode) {
  return {
    name: node.name,
    width: mmToCm(node.size?.width ?? 100),
    depth: mmToCm(node.size?.depth ?? 100),
    height: mmToCm(node.size?.height ?? 100),
    x: mmToCm(node.placement?.x ?? 0),
    y: mmToCm(node.placement?.y ?? 0),
    z: mmToCm(node.placement?.z ?? 0),
  };
}

function TreeIcon({ kind }: { kind: string }) {
  const props = { size: 16 };
  if (kind === 'room') return <Warehouse {...props} />;
  if (kind === 'rack') return <Layers3 {...props} />;
  if (kind === 'shelf')
    return (
      <Text component="span" size="sm" c="dimmed">
        —
      </Text>
    );
  if (kind === 'drawer') return <Archive {...props} />;
  if (kind === 'fixture') return <Armchair {...props} />;
  if (kind === 'organizer' || kind === 'cell_less_organizer') return <Boxes {...props} />;
  if (kind === 'box' || kind === 'bin') return <BoxIcon {...props} />;
  return <PackageOpen {...props} />;
}
