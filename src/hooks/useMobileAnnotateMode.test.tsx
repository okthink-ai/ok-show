import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTargetChain,
  resolveMobileAnnotateTarget,
  useMobileAnnotateMode,
} from './useMobileAnnotateMode';
import MobileAnnotateControls from '../components/MobileAnnotateControls';
import { CommentPopup } from '../components/CommentPopup';

function buildSlideDom() {
  const container = document.createElement('div');
  container.className = 'slide-container';
  const slide = document.createElement('div');
  slide.className = 'slide slide--active';
  const content = document.createElement('div');
  content.className = 'slide__content';
  const card = document.createElement('li');
  card.className = 'feature-grid-slide__feature';
  const heading = document.createElement('h2');
  heading.className = 'slide-header__title';
  const word = document.createElement('span');
  word.className = 'typewriter__word';
  const letter = document.createElement('span');
  letter.className = 'typewriter__letter typewriter__letter--highlight';
  letter.textContent = 'F';
  word.appendChild(letter);
  heading.appendChild(word);
  card.appendChild(heading);
  content.appendChild(card);
  slide.appendChild(content);
  container.appendChild(slide);
  document.body.appendChild(container);
  return { container, slide, content, card, heading, word, letter };
}

afterEach(() => {
  cleanup();
  document.body.classList.remove('is-mobile-annotating');
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('useMobileAnnotateMode', () => {
  it('resolves per-letter animation spans up to the semantic heading', () => {
    const { heading, letter } = buildSlideDom();
    expect(resolveMobileAnnotateTarget(letter)).toBe(heading);
  });

  it('builds an ancestor chain skipping .slide__content up to .slide--active', () => {
    const { slide, card, heading } = buildSlideDom();
    expect(buildTargetChain(heading)).toEqual([heading, card, slide]);
  });

  it('swallows slide clicks and picks elements on pointer tap while active', () => {
    const { container, heading } = buildSlideDom();
    const onContainerClick = vi.fn();
    container.addEventListener('click', onContainerClick);
    document.elementFromPoint = vi.fn(() => heading);

    const onPickElement = vi.fn();
    const onReplaceTarget = vi.fn();
    let hasPendingDraft = false;

    const { result, rerender } = renderHook(
      ({ pending }) => useMobileAnnotateMode({
        active: true,
        hasPendingDraft: pending,
        onPickElement,
        onReplaceTarget,
      }),
      { initialProps: { pending: hasPendingDraft } },
    );

    expect(document.body.classList.contains('is-mobile-annotating')).toBe(true);

    act(() => {
      fireEvent.pointerDown(heading, { pointerId: 1, clientX: 60, clientY: 90, pointerType: 'touch' });
      fireEvent.pointerUp(heading, { pointerId: 1, clientX: 60, clientY: 90, pointerType: 'touch' });
      fireEvent.click(heading, { clientX: 60, clientY: 90 });
    });

    expect(onContainerClick).not.toHaveBeenCalled();
    expect(onPickElement).toHaveBeenCalledTimes(1);
    expect(onPickElement.mock.calls[0][0].element).toBe(heading);

    hasPendingDraft = true;
    rerender({ pending: hasPendingDraft });

    expect(result.current.targetAdjust?.canWiden).toBe(true);
    expect(result.current.targetAdjust?.canNarrow).toBe(false);

    act(() => {
      result.current.targetAdjust?.onWiden();
    });

    expect(onReplaceTarget).toHaveBeenCalledTimes(1);
    expect(result.current.targetAdjust?.canNarrow).toBe(true);
  });
});

describe('MobileAnnotateControls and mobile CommentPopup', () => {
  it('renders the floating coin with badge and toggles the active top bar', () => {
    const onToggleActive = vi.fn();
    const onOpenAnnotations = vi.fn();

    const { rerender } = render(
      <MobileAnnotateControls
        active={false}
        annotationCount={2}
        hasPendingDraft={false}
        isDrawerOpen={false}
        savedFeedbackCount={null}
        onToggleActive={onToggleActive}
        onOpenAnnotations={onOpenAnnotations}
      />,
    );

    const coin = screen.getByRole('button', { name: 'Annotate slide elements' });
    expect(coin).toHaveTextContent('2');
    fireEvent.click(coin);
    expect(onToggleActive).toHaveBeenCalledTimes(1);

    rerender(
      <MobileAnnotateControls
        active={true}
        annotationCount={2}
        hasPendingDraft={false}
        isDrawerOpen={false}
        savedFeedbackCount={null}
        onToggleActive={onToggleActive}
        onOpenAnnotations={onOpenAnnotations}
      />,
    );

    expect(screen.getByText('Tap or drag to annotate')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Notes (2)' }));
    expect(onOpenAnnotations).toHaveBeenCalledTimes(1);
  });

  it('renders mobile bottom sheet with Save/Cancel, target widen/narrow, and guarded backdrop cancel', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const onWiden = vi.fn();
    const onNarrow = vi.fn();

    render(
      <CommentPopup
        position={{ x: 100, y: 200 }}
        onConfirm={onConfirm}
        onCancel={onCancel}
        isMobile={true}
        context={{ slideNumber: 4, slideTemplate: 'FeatureGridSlide', layout: 'mobile', selectedText: 'Repeatable workflows' }}
        targetAdjust={{ label: 'title', canWiden: true, canNarrow: false, onWiden, onNarrow }}
      />,
    );

    const backdrop = document.querySelector('.comment-popup-backdrop') as HTMLElement;
    // A stray click without pointerDown on the backdrop must not cancel the freshly opened sheet.
    fireEvent.click(backdrop);
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '↑ Wider' }));
    expect(onWiden).toHaveBeenCalledTimes(1);

    const saveButton = screen.getByRole('button', { name: 'Save note' });
    expect(saveButton).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('Describe the change…'), {
      target: { value: 'Make the title shorter' },
    });
    expect(saveButton).not.toBeDisabled();
    fireEvent.click(saveButton);
    expect(onConfirm).toHaveBeenCalledWith('Make the title shorter');
  });
});
