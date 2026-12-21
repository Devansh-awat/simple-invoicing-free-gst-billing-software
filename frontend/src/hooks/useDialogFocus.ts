import { useEffect, useRef, type RefObject } from 'react';

/**
 * Pure helpers for dialog focus management and trapping.
 * These pure functions are decoupled from DOM mutations so they can be unit-tested
 * in plain Node/Vitest environments.
 */

export interface PickInitialTargetOptions<T> {
  initialTarget?: T | null;
  firstField?: T | null;
  panel?: T | null;
  isCoarsePointer?: boolean;
  isTextField?: (target: T) => boolean;
}

/**
 * Determines which element should receive initial focus when a dialog opens.
 *
 * Rules:
 * - Preferred target is `initialTarget` if provided, otherwise `firstField`, otherwise `panel`.
 * - On coarse pointer devices (touch screens), focusing text inputs opens the virtual keyboard
 *   over the dialog. If the candidate target is a text field, focus the panel instead.
 */
export function pickInitialTarget<T>(options: PickInitialTargetOptions<T>): T | null {
  const { initialTarget, firstField, panel, isCoarsePointer = false, isTextField } = options;

  const candidate = initialTarget ?? firstField ?? panel ?? null;
  if (!candidate) return null;

  if (isCoarsePointer && isTextField?.(candidate)) {
    return panel ?? null;
  }

  return candidate;
}

/**
 * Computes the next focus index when Tab or Shift+Tab is pressed inside a dialog.
 *
 * Behavior:
 * - When Tab is pressed (shiftKey = false):
 *   - If focus is at the last element (currentIndex === totalCount - 1), wrap to 0.
 *   - If focus is outside (-1 or >= totalCount), jump to 0.
 *   - Otherwise return currentIndex + 1.
 * - When Shift+Tab is pressed (shiftKey = true):
 *   - If focus is at the first element (currentIndex === 0), wrap to totalCount - 1.
 *   - If focus is outside (-1 or >= totalCount), jump to totalCount - 1.
 *   - Otherwise return currentIndex - 1.
 * - Returns -1 if totalCount is 0.
 */
export function nextFocusIndex(currentIndex: number, totalCount: number, shiftKey: boolean): number {
  if (totalCount <= 0) return -1;

  if (shiftKey) {
    if (currentIndex <= 0 || currentIndex >= totalCount) {
      return totalCount - 1;
    }
    return currentIndex - 1;
  }

  if (currentIndex < 0 || currentIndex >= totalCount - 1) {
    return 0;
  }
  return currentIndex + 1;
}

/**
 * Checks whether Tab or Shift+Tab navigation needs to be intercepted by the dialog trap.
 *
 * We only need to intercept Tab at the edges:
 * - Tab on the last element (wrapping to first)
 * - Shift+Tab on the first element (wrapping to last)
 * - Focus is outside the dialog panel (currentIndex === -1 or >= totalCount)
 */
export function shouldInterceptTab(currentIndex: number, totalCount: number, shiftKey: boolean): boolean {
  if (totalCount <= 0) return false;
  if (currentIndex < 0 || currentIndex >= totalCount) return true;
  if (!shiftKey && currentIndex === totalCount - 1) return true;
  if (shiftKey && currentIndex === 0) return true;
  return false;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'file',
  'image',
  'range',
  'color',
]);

/**
 * Returns true for textarea, select, and input EXCEPT button-like/non-text types.
 * Safe to call even in Node/SSR where global HTMLElement classes do not exist.
 */
export function isTextFieldElement(el: { tagName?: string; type?: string }): boolean {
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'textarea' || tag === 'select') {
    return true;
  }
  if (tag === 'input') {
    const type = (el.type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

/**
 * Checks whether an element is currently visible and not disabled or hidden.
 */
function isVisibleAndInteractive(el: HTMLElement): boolean {
  if (el.matches(':disabled')) {
    return false;
  }
  if (el.hidden || el.tabIndex === -1) {
    return false;
  }
  if (el.getClientRects().length === 0) {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden') {
      return false;
    }
  }
  return true;
}

/**
 * Finds all focusable elements inside the dialog container.
 */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    'a[href]',
    'button',
    'input',
    'select',
    'textarea',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');

  const elements = Array.from(container.querySelectorAll<HTMLElement>(selector));
  return elements.filter(isVisibleAndInteractive);
}

/**
 * Finds the first enabled, visible input/select/textarea in the panel.
 */
function getFirstField(container: HTMLElement): HTMLElement | null {
  const fields = Array.from(container.querySelectorAll<HTMLElement>('input, select, textarea'));
  const valid = fields.filter(isVisibleAndInteractive);
  return valid[0] ?? null;
}

// Module-level stack of active dialog panels. Only the top-most dialog traps focus.
const dialogStack: HTMLElement[] = [];

export interface UseDialogFocusOptions {
  initialFocus?: RefObject<HTMLElement | null>;
  /** For a dialog that stays mounted while closed and renders nothing: pass whether it is open. Defaults to true. */
  active?: boolean;
}

/**
 * Hook to manage dialog focus trapping, initial focus, and restoring focus on close.
 */
export function useDialogFocus(
  panelRef: RefObject<HTMLElement | null>,
  options?: UseDialogFocusOptions,
): void {
  const previousActiveElementRef = useRef<HTMLElement | null>(null);
  const active = options?.active ?? true;

  useEffect(() => {
    if (!active) return;
    const panel = panelRef.current;
    if (!panel) return;

    // Remember the previously active element before opening
    if (typeof document !== 'undefined') {
      previousActiveElementRef.current = document.activeElement as HTMLElement | null;
    }

    dialogStack.push(panel);

    const isCoarse =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;

    const initialCandidate = options?.initialFocus?.current ?? null;
    const firstField = getFirstField(panel);

    const target = pickInitialTarget({
      initialTarget: initialCandidate,
      firstField,
      panel,
      isCoarsePointer: isCoarse,
      isTextField: isTextFieldElement,
    });

    if (target) {
      target.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;

      // Only the top-most dialog on the stack traps focus
      if (dialogStack[dialogStack.length - 1] !== panel) return;

      const focusables = getFocusableElements(panel);
      if (focusables.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const currentIndex = active ? focusables.indexOf(active) : -1;

      if (shouldInterceptTab(currentIndex, focusables.length, e.shiftKey)) {
        e.preventDefault();
        const nextIndex = nextFocusIndex(currentIndex, focusables.length, e.shiftKey);
        focusables[nextIndex]?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);

      // Pop panel from the dialog stack
      const index = dialogStack.lastIndexOf(panel);
      if (index !== -1) {
        dialogStack.splice(index, 1);
      }

      // Restore focus on close
      const prev = previousActiveElementRef.current;
      if (
        prev &&
        typeof document !== 'undefined' &&
        prev !== document.body &&
        document.body.contains(prev)
      ) {
        prev.focus();
      } else if (typeof document !== 'undefined') {
        const main = document.querySelector<HTMLElement>('main');
        if (main) {
          main.tabIndex = -1;
          main.focus();
        }
      }
    };
  }, [panelRef, options?.initialFocus, active]);
}
