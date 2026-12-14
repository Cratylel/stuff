import {
  ActionIcon,
  Button,
  useMantineColorScheme,
  AppShell,
  Badge,
  Box,
  Center,
  Group,
  Loader,
  Tabs,
  Text,
  Tooltip,
} from '@mantine/core';
import { listen } from '@tauri-apps/api/event';
import { Moon, Sun, Boxes, LayoutPanelTop, PackageSearch, Shapes } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { getSnapshot } from './api';
import { InventoryView } from './InventoryView';
import type { MainTab, Snapshot } from './types';

const LayoutView = lazy(async () => ({ default: (await import('./LayoutView')).LayoutView }));
const TypesView = lazy(async () => ({ default: (await import('./TypesView')).TypesView }));

// Mount on the first visit and retain unsaved form values between tabs.
function Workspace({ active, children }: { active: boolean; children: React.ReactNode }) {
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);
  if (!active && !visited) return null;
  return (
    <section hidden={!active}>
      <Suspense
        fallback={
          <Center h="100%">
            <Loader />
          </Center>
        }
      >
        {children}
      </Suspense>
    </section>
  );
}

export function App() {
  const [tab, setTab] = useState<MainTab>('inventory');
  const [typeTab, setTypeTab] = useState<'organizers' | 'racks'>('organizers');
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [layoutFocus, setLayoutFocus] = useState<{ id: string }>();
  const [inventoryFocus, setInventoryFocus] = useState<{ itemId: string; lotId: string }>();
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  const acceptSnapshot = useCallback((next: Snapshot) => {
    setSnapshot((previous) => (previous && previous.revision > next.revision ? previous : next));
    setError(undefined);
  }, []);
  const [error, setError] = useState<string>();

  const refresh = useCallback(
    async (fromDatabase = false) => {
      try {
        acceptSnapshot(await getSnapshot(fromDatabase));
      } catch (reason) {
        setError(String(reason));
      }
    },
    [acceptSnapshot],
  );

  useEffect(() => {
    void refresh(true);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen('stuff://changed', () => void refresh())
      .then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      })
      .catch(() => setError('Live updates unavailable. Use Ctrl+R to refresh.'));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [refresh]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('[role="dialog"]')) return;
      const modifier = event.ctrlKey || event.metaKey;
      const workspace = document.querySelector('.app-main > section:not([hidden])');
      if (event.key === 'F2') {
        const target = Array.from(
          workspace?.querySelectorAll<HTMLElement>('[data-rename-action]:not([disabled])') ?? [],
        ).find((element) => element.getClientRects().length);
        if (!target) return;
        event.preventDefault();
        if (target instanceof HTMLInputElement) {
          target.focus();
          target.select();
        } else target.click();
        return;
      }
      if (!modifier) return;
      if (event.key.toLowerCase() === 'f') {
        const search = workspace?.querySelector<HTMLInputElement>('[data-workspace-search]');
        if (search) {
          event.preventDefault();
          search.focus();
          search.select();
        }
        return;
      }
      if (['1', '2', '3', 'r'].includes(event.key.toLowerCase())) event.preventDefault();
      if (event.key === '1') setTab('inventory');
      if (event.key === '2') setTab('layout');
      if (event.key === '3') setTab('types');
      if (event.key.toLowerCase() === 'r') void refresh(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [refresh]);

  if (!snapshot) {
    if (error)
      return (
        <Center h="100vh">
          <Text role="alert">{error}</Text>
          <Button onClick={() => void refresh(true)}>Retry</Button>
        </Center>
      );
    return (
      <Center h="100vh" className="boot-screen">
        <Group gap="xs">
          <Loader size="sm" />
          <Text c="dimmed">Loading…</Text>
        </Group>
      </Center>
    );
  }

  const openLayout = (nodeId: string) => {
    setLayoutFocus({ id: nodeId });
    setTab('layout');
  };

  return (
    <AppShell header={{ height: 'var(--bar-height)' }} padding={0} className="stuff-shell">
      <AppShell.Header className="product-header" data-tauri-drag-region>
        <Group h="100%" px="md" gap="lg" wrap="nowrap">
          <Group gap={8} className="brand" data-tauri-drag-region>
            <Box className="brand-mark">
              <Boxes size={16} />
            </Box>
            <Text fw={700} size="sm">
              Stuff
            </Text>
          </Group>
          <Tabs value={tab} onChange={(value) => value && setTab(value as MainTab)} className="main-tabs">
            <Tabs.List>
              <Tabs.Tab value="inventory" leftSection={<PackageSearch size={16} />}>
                Inventory
              </Tabs.Tab>
              <Tabs.Tab value="layout" leftSection={<LayoutPanelTop size={16} />}>
                Layout
              </Tabs.Tab>
              <Tabs.Tab value="types" leftSection={<Shapes size={16} />}>
                Types
              </Tabs.Tab>
            </Tabs.List>
          </Tabs>
          <Box style={{ flex: 1 }} />
          <Tooltip label={snapshot.backend.connectionNote ?? 'Connected to STUFF_DATABASE_URL'}>
            <Badge data-mode={snapshot.backend.mode} size="sm">
              {snapshot.backend.mode === 'live' ? 'Live' : 'Demo'}
            </Badge>
          </Tooltip>
          <Text size="xs" c="dimmed" visibleFrom="lg">
            Ctrl 1–3 switch tabs · Ctrl F search · F2 rename
          </Text>
          <ActionIcon aria-label="Toggle theme" variant="subtle" onClick={toggleColorScheme}>
            {colorScheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </ActionIcon>
        </Group>
      </AppShell.Header>
      <AppShell.Main className="app-main">
        {error && <Box className="connection-error">{error}</Box>}
        <Workspace active={tab === 'inventory'}>
          <InventoryView
            snapshot={snapshot}
            focus={inventoryFocus}
            onOpenLayout={openLayout}
            onSnapshot={acceptSnapshot}
          />
        </Workspace>
        <Workspace active={tab === 'layout'}>
          <LayoutView
            snapshot={snapshot}
            focus={layoutFocus}
            onSnapshot={acceptSnapshot}
            onOpenTypes={(kind) => {
              setTypeTab(kind);
              setTab('types');
            }}
            onOpenStock={(itemId, lotId) => {
              setInventoryFocus({ itemId, lotId });
              setTab('inventory');
            }}
          />
        </Workspace>
        <Workspace active={tab === 'types'}>
          <TypesView
            snapshot={snapshot}
            activeTab={typeTab}
            onTabChange={setTypeTab}
            onSnapshot={acceptSnapshot}
            onOpenLayout={openLayout}
          />
        </Workspace>
      </AppShell.Main>
    </AppShell>
  );
}
