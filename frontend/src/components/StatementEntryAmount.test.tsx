import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import StatementEntryAmount from './StatementEntryAmount';

describe('StatementEntryAmount', () => {
  it('shows the entry amount and the running Dr balance after it', () => {
    const html = renderToString(
      <StatementEntryAmount debit={2400} credit={0} balance={3900} currencyCode="INR" />,
    );
    expect(html).toContain('Dr ₹2,400.00');
    expect(html).toContain('Balance ₹3,900.00 Dr');
    expect(html).not.toContain('-₹');
  });

  it('shows a Cr balance without a minus sign', () => {
    const html = renderToString(
      <StatementEntryAmount debit={0} credit={6000} balance={-2500} currencyCode="INR" />,
    );
    expect(html).toContain('Cr ₹6,000.00');
    expect(html).toContain('Balance ₹2,500.00 Cr');
    expect(html).not.toContain('-₹');
  });

  it('shows a settled balance as zero with no side', () => {
    const html = renderToString(
      <StatementEntryAmount debit={0} credit={0.3} balance={0} currencyCode="INR" />,
    );
    expect(html).toContain('Balance ₹0.00');
    expect(html).not.toContain('₹0.00 Dr');
    expect(html).not.toContain('₹0.00 Cr');
  });
});
