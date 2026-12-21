import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import ConfirmDialog from './ConfirmDialog';

describe('ConfirmDialog', () => {
  it('marks Cancel button as the first focus target', () => {
    const html = renderToString(
      <ConfirmDialog
        message="Are you sure you want to delete this invoice?"
        onConfirm={() => {}}
        onCancel={() => {}}
        title="Delete invoice"
        confirmText="Delete"
        cancelText="Cancel"
      />,
    );

    expect(html).toContain('data-initial-focus="true"');
    expect(html).toContain('tabindex="-1"');
    // Confirm data-initial-focus is on the Cancel button
    expect(html).toContain('class="button button--ghost"');
    expect(html).toMatch(/<button[^>]*data-initial-focus="true"[^>]*>Cancel<\/button>/);
  });

  it('renders title, message, and dialog accessibility attributes', () => {
    const html = renderToString(
      <ConfirmDialog
        message="Permanently remove ledger?"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Permanently remove ledger?');
    expect(html).toContain('Confirm action');
  });
});
