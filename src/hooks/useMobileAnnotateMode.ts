import { useCallback, useEffect, useRef, useState } from 'react';
import { getElementInfo } from '../utils/elementInfo';
import type { ElementInfo } from '../utils/elementInfo';
import { topLayerHost } from '../utils/topLayerHost';

const IGNORE_CHROME_SELECTOR = [
  '.mobile-annotate-chrome',
  '.comment-popup',
  '.comment-popup-backdrop',
  '.developer-tools-drawer',
  '.footer',
  '.copy-summary-overlay',
  '.annotation-badge',
  '.navigation-hint',
].join(', ');

/** Internal text-animation spans should resolve up to the real text element. */
const TEXT_EFFECT_SPAN_SELECTOR = [
  '.typewriter__letter',
  '.typewriter__word',
  '.typewriter',
  '.build-strike',
  '.build-strike-word',
].join(', ');

/**
 * Resolves a tapped DOM node to the cleanest annotatable element inside the
 * active slide, skipping authoring chrome and per-letter animation wrappers.
 */
export function resolveMobileAnnotateTarget(raw: EventTarget | null): HTMLElement | null {
  const start = raw instanceof HTMLElement
    ? raw
    : raw instanceof Text
      ? raw.parentElement
      : null;
  if (!start || start.closest(IGNORE_CHROME_SELECTOR)) return null;

  const slide = start.closest<HTMLElement>('.slide--active');
  if (!slide) return null;

  let current: HTMLElement | null = start;
  while (current && current !== slide && current.matches(TEXT_EFFECT_SPAN_SELECTOR)) {
    current = current.parentElement;
  }
  return current ?? slide;
}

/**
 * Returns the selectable ancestor chain from `origin` up to `.slide--active`,
 * stopping before `.slide-container` so the user stays within the slide.
 */
export function buildTargetChain(origin: HTMLElement): HTMLElement[] {
  const slide = origin.closest<HTMLElement>('.slide--active');
  const chain: HTMLElement[] = [origin];
  if (!slide) return chain;

  let current = origin.parentElement;
  while (current && current !== document.body && current !== document.documentElement) {
    // Skip the invisible .slide__content structural wrapper if it matches the slide box.
    if (!current.classList.contains('slide__content')) {
      chain.push(current);
    }
    if (current === slide) break;
    current = current.parentElement;
  }
  return chain;
}

/** Short human-readable label for a highlighted element on mobile. */
export function describeMobileTarget(element: HTMLElement): string {
  const info = getElementInfo(element);
  const firstClass = info.className && info.className !== '(no class)'
    ? info.className.split(/\s+/)[0]
    : '';
  if (firstClass) {
    const part = firstClass.includes('__') ? firstClass.split('__')[1] : firstClass;
    const readable = part.replace(/[-_]+/g, ' ').trim();
    if (readable) return readable;
  }
  if (info.componentName && info.componentName !== 'Unknown') return info.componentName;
  return `<${info.tagName}>`;
}

interface HighlightBoxElements {
  box: HTMLDivElement;
  label: HTMLDivElement;
}

function createHighlightElements(): HighlightBoxElements {
  const host = topLayerHost();
  const box = document.createElement('div');
  box.className = 'mobile-annotate-highlight';
  box.setAttribute('aria-hidden', 'true');

  const label = document.createElement('div');
  label.className = 'mobile-annotate-highlight__label';
  box.appendChild(label);

  host.appendChild(box);
  return { box, label };
}

function positionHighlight(elements: HighlightBoxElements, target: HTMLElement, locked: boolean) {
  const rect = target.getBoundingClientRect();
  const { box, label } = elements;
  box.style.left = `${rect.left}px`;
  box.style.top = `${rect.top}px`;
  box.style.width = `${rect.width}px`;
  box.style.height = `${rect.height}px`;
  box.classList.toggle('mobile-annotate-highlight--locked', locked);
  label.textContent = describeMobileTarget(target);
  // Flip label below the box when the element is near the top edge.
  box.classList.toggle('mobile-annotate-highlight--label-below', rect.top < 72);
}

export interface MobileTargetAdjust {
  label: string;
  canWiden: boolean;
  canNarrow: boolean;
  onWiden: () => void;
  onNarrow: () => void;
}

interface UseMobileAnnotateModeOptions {
  active: boolean;
  hasPendingDraft: boolean;
  onPickElement: (elementInfo: ElementInfo, position: { x: number; y: number }) => void;
  onReplaceTarget?: (elementInfo: ElementInfo, position: { x: number; y: number }) => void;
}

/**
 * Touch-friendly element picker for mobile slides.
 *
 * While active:
 * - Intercepts slide taps so tapping never accidentally advances slides.
 * - Supports both quick tap-to-annotate and touch-drag aiming with a live highlight box.
 * - Keeps the chosen element highlighted while the comment sheet is open and
 *   lets the user widen/narrow the selection up and down the element's ancestor chain.
 */
export function useMobileAnnotateMode({
  active,
  hasPendingDraft,
  onPickElement,
  onReplaceTarget,
}: UseMobileAnnotateModeOptions): {
  targetAdjust: MobileTargetAdjust | undefined;
  clearSelection: () => void;
} {
  const [chain, setChain] = useState<HTMLElement[]>([]);
  const [depth, setDepth] = useState(0);
  const highlightRef = useRef<HighlightBoxElements | null>(null);
  const draggingRef = useRef<{
    pointerId: number;
    currentTarget: HTMLElement;
    lastPoint: { x: number; y: number };
  } | null>(null);
  const pickPointRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const latestRef = useRef({ active, hasPendingDraft, onPickElement, onReplaceTarget });
  latestRef.current = { active, hasPendingDraft, onPickElement, onReplaceTarget };

  const removeHighlight = useCallback(() => {
    highlightRef.current?.box.remove();
    highlightRef.current = null;
  }, []);

  const showHighlight = useCallback((target: HTMLElement, locked: boolean) => {
    if (!highlightRef.current || !highlightRef.current.box.isConnected) {
      highlightRef.current = createHighlightElements();
    }
    positionHighlight(highlightRef.current, target, locked);
  }, []);

  const clearSelection = useCallback(() => {
    setChain([]);
    setDepth(0);
    removeHighlight();
  }, [removeHighlight]);

  // Clear highlight when pending draft closes (saved or canceled) or mode exits.
  useEffect(() => {
    if (!hasPendingDraft && !draggingRef.current) {
      setChain([]);
      setDepth(0);
      removeHighlight();
    }
  }, [hasPendingDraft, removeHighlight]);

  useEffect(() => {
    if (!active) {
      draggingRef.current = null;
      setChain([]);
      setDepth(0);
      removeHighlight();
      document.body.classList.remove('is-mobile-annotating');
      return;
    }

    document.body.classList.add('is-mobile-annotating');

    const handlePointerDown = (event: PointerEvent) => {
      if (latestRef.current.hasPendingDraft) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const target = resolveMobileAnnotateTarget(event.target);
      if (!target) return;

      draggingRef.current = {
        pointerId: event.pointerId,
        currentTarget: target,
        lastPoint: { x: event.clientX, y: event.clientY },
      };
      showHighlight(target, false);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const drag = draggingRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;

      const underPointer = document.elementFromPoint(event.clientX, event.clientY);
      const nextTarget = resolveMobileAnnotateTarget(underPointer);
      drag.lastPoint = { x: event.clientX, y: event.clientY };
      if (nextTarget && nextTarget !== drag.currentTarget) {
        drag.currentTarget = nextTarget;
        showHighlight(nextTarget, false);
      }
    };

    const handlePointerUp = (event: PointerEvent) => {
      const drag = draggingRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      draggingRef.current = null;

      const finalTarget = resolveMobileAnnotateTarget(
        document.elementFromPoint(event.clientX, event.clientY),
      ) ?? drag.currentTarget;

      if (!finalTarget) {
        removeHighlight();
        return;
      }

      const nextChain = buildTargetChain(finalTarget);
      const point = { x: event.clientX, y: event.clientY };
      pickPointRef.current = point;
      setChain(nextChain);
      setDepth(0);
      showHighlight(finalTarget, true);
      latestRef.current.onPickElement(getElementInfo(finalTarget), point);
    };

    const handlePointerCancel = (event: PointerEvent) => {
      if (draggingRef.current?.pointerId !== event.pointerId) return;
      draggingRef.current = null;
      removeHighlight();
    };

    // Capture click/dblclick on slides while annotating so SlideContainer never
    // navigates slides or opens the desktop inline double-click text editor.
    const swallowSlideClick = (event: MouseEvent) => {
      const el = event.target instanceof Element ? event.target : null;
      if (!el || el.closest(IGNORE_CHROME_SELECTOR)) return;
      if (!el.closest('.slide-container')) return;
      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('pointermove', handlePointerMove, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerCancel, true);
    window.addEventListener('click', swallowSlideClick, true);
    window.addEventListener('dblclick', swallowSlideClick, true);

    return () => {
      draggingRef.current = null;
      document.body.classList.remove('is-mobile-annotating');
      removeHighlight();
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerCancel, true);
      window.removeEventListener('click', swallowSlideClick, true);
      window.removeEventListener('dblclick', swallowSlideClick, true);
    };
  }, [active, removeHighlight, showHighlight]);

  const selectedElement = chain[depth];

  // Reposition locked highlight when viewport resizes (e.g. mobile keyboard opens).
  useEffect(() => {
    if (!selectedElement || !hasPendingDraft) return;
    const sync = () => {
      if (selectedElement.isConnected) showHighlight(selectedElement, true);
    };
    sync();
    window.addEventListener('resize', sync);
    window.visualViewport?.addEventListener('resize', sync);
    window.visualViewport?.addEventListener('scroll', sync);
    return () => {
      window.removeEventListener('resize', sync);
      window.visualViewport?.removeEventListener('resize', sync);
      window.visualViewport?.removeEventListener('scroll', sync);
    };
  }, [selectedElement, hasPendingDraft, showHighlight]);

  const stepDepth = useCallback((delta: number) => {
    const nextDepth = Math.max(0, Math.min(chain.length - 1, depth + delta));
    if (nextDepth === depth) return;
    const nextTarget = chain[nextDepth];
    if (!nextTarget) return;
    setDepth(nextDepth);
    showHighlight(nextTarget, true);
    const rect = nextTarget.getBoundingClientRect();
    const point = {
      x: pickPointRef.current.x || rect.left + rect.width / 2,
      y: pickPointRef.current.y || rect.top + rect.height / 2,
    };
    const replace = latestRef.current.onReplaceTarget ?? latestRef.current.onPickElement;
    replace(getElementInfo(nextTarget), point);
  }, [chain, depth, showHighlight]);

  const targetAdjust: MobileTargetAdjust | undefined = hasPendingDraft && selectedElement
    ? {
        label: describeMobileTarget(selectedElement),
        canWiden: depth < chain.length - 1,
        canNarrow: depth > 0,
        onWiden: () => stepDepth(1),
        onNarrow: () => stepDepth(-1),
      }
    : undefined;

  return { targetAdjust, clearSelection };
}
