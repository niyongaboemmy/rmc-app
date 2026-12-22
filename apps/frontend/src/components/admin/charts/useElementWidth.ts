'use client';

import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The width an element is given, kept current as the layout changes.
 *
 * Charts are drawn in real pixels rather than stretched with a viewBox: scaled
 * SVG text and 2px lines blur and change weight with the container, and a label
 * that fits at one width collides at another.
 */
export function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(Math.round(element.getBoundingClientRect().width));
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0].contentRect.width);
      setWidth((current) => (current === next ? current : next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}
