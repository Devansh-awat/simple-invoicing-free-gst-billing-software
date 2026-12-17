import { describe, expect, it } from 'vitest';
import { NO_PRESS, shouldCloseOnOverlayClick, startPress } from './useOverlayClose';

const overlay = {};
const panel = {};

describe('startPress', () => {
  it('counts a left press on the overlay itself', () => {
    expect(startPress({ button: 0, target: overlay, currentTarget: overlay }, false).downOnOverlay).toBe(true);
  });

  it('ignores a press that began inside the preview', () => {
    expect(startPress({ button: 0, target: panel, currentTarget: overlay }, false).downOnOverlay).toBe(false);
  });

  it('ignores right and middle buttons', () => {
    expect(startPress({ button: 2, target: overlay, currentTarget: overlay }, false).downOnOverlay).toBe(false);
    expect(startPress({ button: 1, target: overlay, currentTarget: overlay }, false).downOnOverlay).toBe(false);
  });

  it('notes whether the menu was open at the press', () => {
    expect(startPress({ button: 0, target: overlay, currentTarget: overlay }, true).menuWasOpen).toBe(true);
  });
});

describe('shouldCloseOnOverlayClick', () => {
  const clean = { downOnOverlay: true, menuWasOpen: false, upOnOverlay: true };

  it('closes when the press started and ended on the dark area', () => {
    expect(shouldCloseOnOverlayClick(clean)).toBe(true);
  });

  it('does not close when the press started inside and ended on the overlay (text selection)', () => {
    expect(shouldCloseOnOverlayClick({ ...clean, downOnOverlay: false })).toBe(false);
  });

  it('does not close when the press started on the overlay and ended inside', () => {
    expect(shouldCloseOnOverlayClick({ ...clean, upOnOverlay: false })).toBe(false);
  });

  it('does not close when the click only dismissed the menu', () => {
    expect(shouldCloseOnOverlayClick({ ...clean, menuWasOpen: true })).toBe(false);
  });

  it('does not close with no press recorded', () => {
    expect(shouldCloseOnOverlayClick(NO_PRESS)).toBe(false);
  });
});
