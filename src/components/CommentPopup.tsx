import type { CSSProperties, KeyboardEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MobileTargetAdjust } from '../hooks/useMobileAnnotateMode';
import { topLayerHost } from '../utils/topLayerHost';
import './CommentPopup.css';

export interface CommentPopupContext {
  slideNumber: number;
  slideTemplate: string;
  layout: 'desktop' | 'mobile';
  selectedText?: string;
  surroundingContext?: { before: string; after: string };
}

interface CommentPopupProps {
  position: { x: number; y: number };
  onConfirm: (comment: string) => void;
  onCancel: () => void;
  initialComment?: string;
  onCommentChange?: (comment: string) => void;
  context?: CommentPopupContext;
  isMobile?: boolean;
  targetAdjust?: MobileTargetAdjust;
}

const POPUP_WIDTH = 280;
const POPUP_HEIGHT = 280;
const EDGE_MARGIN = 12;

function clampPosition(x: number, y: number): { x: number; y: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const clampedX = Math.min(x, vw - POPUP_WIDTH - EDGE_MARGIN);
  const clampedY = Math.min(y, vh - POPUP_HEIGHT - EDGE_MARGIN);

  return {
    x: Math.max(EDGE_MARGIN, clampedX),
    y: Math.max(EDGE_MARGIN, clampedY),
  };
}

function readKeyboardInset(): number {
  const vv = window.visualViewport;
  if (!vv) return 0;
  return Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
}

export function CommentPopup({
  position,
  onConfirm,
  onCancel,
  initialComment = '',
  onCommentChange,
  context,
  isMobile = false,
  targetAdjust,
}: CommentPopupProps) {
  const [comment, setComment] = useState(initialComment);
  const [keyboardInset, setKeyboardInset] = useState(() => (isMobile ? readKeyboardInset() : 0));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const backdropPressedRef = useRef(false);
  // Chosen once, so the popup stays put if a dialog opens behind it.
  const [host] = useState(topLayerHost);

  const clampedPos = clampPosition(position.x, position.y);

  // Auto-focus textarea on mount
  useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true });
  }, []);

  // Auto-grow textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, isMobile ? 140 : 220)}px`;
  }, [comment, isMobile]);

  // Keep the mobile bottom sheet sitting cleanly above the soft keyboard.
  useEffect(() => {
    if (!isMobile) return;
    const syncInset = () => setKeyboardInset(readKeyboardInset());
    syncInset();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncInset);
    vv?.addEventListener('scroll', syncInset);
    window.addEventListener('resize', syncInset);
    return () => {
      vv?.removeEventListener('resize', syncInset);
      vv?.removeEventListener('scroll', syncInset);
      window.removeEventListener('resize', syncInset);
    };
  }, [isMobile]);

  // Click-outside to cancel on desktop. Mobile uses the explicit backdrop scrim
  // so tapping target controls or dismissing the keyboard never drops the draft.
  useEffect(() => {
    if (isMobile) return;
    function handleMouseDown(e: MouseEvent) {
      if (popupRef.current && !popupRef.current.contains(e.target as Node)) {
        onCancel();
      }
    }
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isMobile, onCancel]);

  function submitComment() {
    if (comment.trim()) {
      onConfirm(comment.trim());
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitComment();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  }

  const popupStyle: CSSProperties = isMobile
    ? ({ '--keyboard-inset': `${keyboardInset}px` } as CSSProperties)
    : { left: clampedPos.x, top: clampedPos.y };

  const sheet = (
    <div
      ref={popupRef}
      className={`comment-popup ${isMobile ? 'comment-popup--mobile' : ''}`}
      style={popupStyle}
      role="dialog"
      aria-label="Add annotation"
    >
      {isMobile && <div className="comment-popup__grabber" aria-hidden="true" />}

      <div className="comment-popup__header">
        <label className="comment-popup__label" htmlFor="comment-popup-textarea">
          What should change?
        </label>
        {isMobile && (
          <button
            type="button"
            className="comment-popup__close"
            onClick={onCancel}
            aria-label="Cancel annotation"
          >
            ×
          </button>
        )}
      </div>

      {context && (
        <div className="comment-popup__context">
          <span>Slide {context.slideNumber}</span>
          <span className="comment-popup__context-sep">/</span>
          <span>{targetAdjust?.label ?? context.slideTemplate}</span>
          {!isMobile && (
            <>
              <span className="comment-popup__context-sep">/</span>
              <span>{context.layout}</span>
            </>
          )}
        </div>
      )}

      {isMobile && targetAdjust && (targetAdjust.canWiden || targetAdjust.canNarrow) && (
        <div className="comment-popup__scope" role="group" aria-label="Adjust target element">
          <span className="comment-popup__scope-label">Target</span>
          <div className="comment-popup__scope-actions">
            <button
              type="button"
              className="comment-popup__scope-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={targetAdjust.onWiden}
              disabled={!targetAdjust.canWiden}
            >
              ↑ Wider
            </button>
            <button
              type="button"
              className="comment-popup__scope-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={targetAdjust.onNarrow}
              disabled={!targetAdjust.canNarrow}
            >
              ↓ Narrower
            </button>
          </div>
        </div>
      )}

      {context?.selectedText && (
        <div className="comment-popup__selection">
          <span className="comment-popup__selection-label">Selected text</span>
          <blockquote>“{context.selectedText}”</blockquote>
          {(context.surroundingContext?.before || context.surroundingContext?.after) && (
            <p>
              {context.surroundingContext.before && `…${context.surroundingContext.before}`}
              <mark>{context.selectedText}</mark>
              {context.surroundingContext.after && `${context.surroundingContext.after}…`}
            </p>
          )}
        </div>
      )}

      <textarea
        id="comment-popup-textarea"
        ref={textareaRef}
        className="comment-popup__textarea"
        rows={isMobile ? 2 : 3}
        value={comment}
        onChange={(e) => {
          setComment(e.target.value);
          onCommentChange?.(e.target.value);
        }}
        onKeyDown={handleKeyDown}
        placeholder="Describe the change…"
        enterKeyHint="done"
      />

      {isMobile ? (
        <div className="comment-popup__actions">
          <button
            type="button"
            className="comment-popup__btn comment-popup__btn--secondary"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="comment-popup__btn comment-popup__btn--primary"
            onClick={submitComment}
            disabled={!comment.trim()}
          >
            Save note
          </button>
        </div>
      ) : (
        <p className="comment-popup__hint">Enter to confirm · Esc to cancel</p>
      )}
    </div>
  );

  if (isMobile) {
    return createPortal(
      <div
        className="comment-popup-backdrop"
        onPointerDown={(e) => {
          backdropPressedRef.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (backdropPressedRef.current && e.target === e.currentTarget) {
            backdropPressedRef.current = false;
            onCancel();
          }
        }}
        role="presentation"
      >
        {sheet}
      </div>,
      host,
    );
  }

  return createPortal(sheet, host);
}
