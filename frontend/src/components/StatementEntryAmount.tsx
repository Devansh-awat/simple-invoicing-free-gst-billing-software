import formatCurrency from '../utils/formatting';
import { formatBalanceDrCr } from '../utils/statementBalance';

/**
 * The money cell of a ledger statement row: the entry amount with its Dr/Cr
 * prefix (the size of this one entry), and under it the running balance
 * after the entry, labelled "Balance" so the two do not read as the same
 * figure. On a phone the cell becomes one flex row, amount left and balance
 * right, wrapping under when both do not fit.
 */
export default function StatementEntryAmount({
  debit,
  credit,
  balance,
  currencyCode,
}: {
  debit: number;
  credit: number;
  balance: number;
  currencyCode: string;
}) {
  return (
    <span className="invoice-row__price invoice-row__price--statement">
      <span>
        {debit > 0
          ? `Dr ${formatCurrency(debit, currencyCode)}`
          : `Cr ${formatCurrency(credit, currencyCode)}`}
      </span>
      <span className="invoice-row__balance table-subtext">
        {`Balance ${formatBalanceDrCr(balance, currencyCode)}`}
      </span>
    </span>
  );
}
