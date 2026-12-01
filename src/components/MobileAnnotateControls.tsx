import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FC, PointerEvent } from 'react';
import MaterialIcon from './MaterialIcon';
import './MobileAnnotateControls.css';

const COIN_SIZE = 54;
const EDGE_MARGIN = 16;
const TOP_MIN = 64;
const BOTTOM_CLEARANCE = 76;
const DRAG_THRESHOLD_PX = 8;

interface CoinPosition {
  side: 'left' | 'right';
  /** Offset from bottom of viewport in px. */
  bottom: number;
}

interface MobileAnnotateControlsProps {
  active: boolean;
  annotationCount: number;
  hasPendingDraft: boolean;
  isDrawerOpen: boolean;
  savedFeedbackCount: number | null;
  onToggleActive: () => void;
  onOpenAnnotations: () => void;
}

function clampBottom(bottom: number): number {
  const maxBottom = Math.max(BOTTOM_CLEARANCE, window.innerHeight - COIN_SIZE - TOP_MIN);
  return Math.round(Math.max(BOTTOM_CLEARANCE, Math.min(maxBottom, bottom)));
}

/**
 * Mobile authoring chrome for element annotation:
 * - A draggable floating coin in the thumb zone to enter/exit Annotate mode.
 * - A compact top status bar while Annotate mode is active, with quick Review and Done actions.
 * - A brief confirmation pill after saving an annotation.
 */
const MobileAnnotateControls: FC<MobileAnnotateControlsProps> = ({
  active,
  annotationCount,
  hasPendingDraft,
  isDrawerOpen,
  savedFeedbackCount,
  onToggleActive,
  onOpenAnnotations,
}) => {
  const [coinPos, setCoinPos] = useState<CoinPosition>({ side: 'right', bottom: BOTTOM_CLEARANCE });
  const [dragPoint, setDragPoint] = useState<{ left: number; top: number } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const handleResize = () => {
      setCoinPos((prev) => ({ ...prev, bottom: clampBottom(prev.bottom) }));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (isDrawerOpen) return null;

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      moved: false,
    };
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch { /* Pointer capture is optional. */ }
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;
    const maxLeft = Math.max(EDGE_MARGIN, window.innerWidth - COIN_SIZE - EDGE_MARGIN);
    const maxTop = Math.max(TOP_MIN, window.innerHeight - COIN_SIZE - BOTTOM_CLEARANCE);
    const left = Math.max(EDGE_MARGIN, Math.min(maxLeft, drag.originLeft + dx));
    const top = Math.max(TOP_MIN, Math.min(maxTop, drag.originTop + dy));
    setDragPoint({ left, top });
  };

  const finishDrag = (event: PointerEvent<HTMLButtonElement>, canceled = false) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch { /* Pointer capture may already have ended. */ }

    if (drag.moved && !canceled) {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const centerX = drag.originLeft + dx + COIN_SIZE / 2;
      const top = drag.originTop + dy;
      const side: 'left' | 'right' = centerX < window.innerWidth / 2 ? 'left' : 'right';
      const bottom = clampBottom(window.innerHeight - top - COIN_SIZE);
      setCoinPos({ side, bottom });
      suppressClickRef.current = true;
      window.setTimeout(() => { suppressClickRef.current = false; }, 120);
    }
    setDragPoint(null);
  };

  const handleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onToggleActive();
  };

  const coinStyle: CSSProperties = dragPoint
    ? { left: `${dragPoint.left}px`, top: `${dragPoint.top}px`, right: 'auto', bottom: 'auto' }
    : coinPos.side === 'left'
      ? { left: `${EDGE_MARGIN}px`, right: 'auto', bottom: `calc(${coinPos.bottom}px + env(safe-area-inset-bottom, 0px))` }
      : { right: `${EDGE_MARGIN}px`, left: 'auto', bottom: `calc(${coinPos.bottom}px + env(safe-area-inset-bottom, 0px))` };

  return (
    <>
      {active && !hasPendingDraft && (
        <div className="mobile-annotate-bar mobile-annotate-chrome" role="status" aria-live="polite">
          <div className="mobile-annotate-bar__status">
            <span className="mobile-annotate-bar__dot" aria-hidden="true" />
            <span>Tap or drag to annotate</span>
          </div>
          <div className="mobile-annotate-bar__actions">
            {annotationCount > 0 && (
              <button
                type="button"
                className="mobile-annotate-bar__btn mobile-annotate-bar__btn--review"
                onClick={onOpenAnnotations}
              >
                Notes ({annotationCount})
              </button>
            )}
            <button
              type="button"
              className="mobile-annotate-bar__btn mobile-annotate-bar__btn--done"
              onClick={onToggleActive}
            >
              Done
            </button>
          </div>
        </div>
      )}

      {savedFeedbackCount !== null && !hasPendingDraft && (
        <div className="mobile-annotate-saved mobile-annotate-chrome" role="status" aria-live="polite">
          <MaterialIcon name="check_circle" size="small" className="mobile-annotate-saved__icon" />
          <span>Saved note #{savedFeedbackCount}</span>
          <button
            type="button"
            className="mobile-annotate-saved__action"
            onClick={onOpenAnnotations}
          >
            Review
          </button>
        </div>
      )}

      {!hasPendingDraft && (
        <button
          type="button"
          className={`mobile-annotate-coin mobile-annotate-chrome ${active ? 'mobile-annotate-coin--active' : ''} ${dragPoint ? 'mobile-annotate-coin--dragging' : ''}`}
          style={coinStyle}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishDrag(e, false)}
          onPointerCancel={(e) => finishDrag(e, true)}
          onClick={handleClick}
          aria-pressed={active}
          aria-label={active ? 'Exit annotate mode' : 'Annotate slide elements'}
          title={active ? 'Exit annotate mode' : 'Annotate slide elements'}
        >
          <MaterialIcon name={active ? 'close' : 'edit_note'} size="medium" />
          {!active && annotationCount > 0 && (
            <span className="mobile-annotate-coin__badge" aria-hidden="true">
              {annotationCount}
            </span>
          )}
        </button>
      )}
    </>
  );
};

export default MobileAnnotateControls;
