import { useComputedColorScheme } from '@mantine/core';
import { useLayoutEffect, useRef, useState } from 'react';

export function useCanvasSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const resize = () =>
      setSize({ width: Math.max(1, host.clientWidth), height: Math.max(1, host.clientHeight) });
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    return () => observer.disconnect();
  }, []);
  return { ref, ...size };
}

export function usePalette() {
  const scheme = useComputedColorScheme('dark');
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue('--' + name).trim();
  return {
    scheme,
    ink: token('ink'),
    muted: token('ink-muted'),
    surface: token('surface-1'),
    group: token('surface-3'),
    border: token('outline'),
    divider: token('divider'),
    accent: token('accent'),
    selected: token('accent-container'),
    success: token('success'),
    stock: token('success-container'),
    error: token('error'),
    warning: token('warning'),
    font: token('font-sans'),
    fontSize: parseFloat(token('canvas-font-size')),
    padding: parseFloat(token('space-4')),
  };
}

export function fitSurface(
  width: number,
  height: number,
  physicalWidth: number,
  physicalHeight: number,
  padding: number,
) {
  const scale = Math.min(
    Math.max(1, width - 2 * padding) / Math.max(1, physicalWidth),
    Math.max(1, height - 2 * padding) / Math.max(1, physicalHeight),
  );
  return {
    scale,
    origin: { x: (width - physicalWidth * scale) / 2, y: (height - physicalHeight * scale) / 2 },
  };
}
