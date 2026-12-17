import { useCallback, useRef } from 'react';
import type { PointerEvent, MouseEvent } from 'react';

export type OverlayPress = {
  /** Primary button went down on the overlay itself, not on something inside it. */
  downOnOverlay: boolean;
  /** The preview's "…" menu was open when the press began. */
  menuWasOpen: boolean;
  /** The same press came up on the overlay itself. */
  upOnOverlay: boolean;
};

export const NO_PRESS: OverlayPress = { downOnOverlay: false, menuWasOpen: false, upOnOverlay: false };

/** Only a left click or a touch that starts directly on the dark area counts. */
export function startPress(
  e: { button: number; target: unknown; currentTarget: unknown },
  menuOpen: boolean,
): OverlayPress {
  return { downOnOverlay: e.button === 0 && e.target === e.currentTarget, menuWasOpen: menuOpen, upOnOverlay: false };
}

/**
 * The click's own target is the nearest common ancestor of where the press
 * started and ended, so a drag from the panel out onto the overlay also reads
 * as "on the overlay". The press has to be checked at both ends.
 */
export function shouldCloseOnOverlayClick(press: OverlayPress): boolean {
  return press.downOnOverlay && press.upOnOverlay && !press.menuWasOpen;
}

/**
 * Closes a document preview when the dark area around it is clicked.
 *
 * The toolbar closes its "…" menu on mousedown, so by the time click fires the
 * menu is already shut. Pointerdown fires first, so the menu state is noted
 * there, and a click that only dismissed the menu does not close the preview.
 * Windows stacked on top (Share, Email, ...) are drawn inside the overlay, so
 * their events carry a different target and never count.
 */
export function useOverlayClose(onClose: () => void, menuOpen: boolean) {
  const press = useRef<OverlayPress>(NO_PRESS);

  const onPointerDown = useCallback((e: PointerEvent<HTMLElement>) => {
    press.current = startPress(e, menuOpen);
  }, [menuOpen]);

  const onPointerUp = useCallback((e: PointerEvent<HTMLElement>) => {
    press.current = { ...press.current, upOnOverlay: e.target === e.currentTarget };
  }, []);

  const onClick = useCallback((e: MouseEvent<HTMLElement>) => {
    const finished = press.current;
    press.current = NO_PRESS;
    if (e.target === e.currentTarget && shouldCloseOnOverlayClick(finished)) onClose();
  }, [onClose]);

  return { onPointerDown, onPointerUp, onClick };
}
