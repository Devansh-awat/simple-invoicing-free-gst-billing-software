import type { SupplierNoteErrors } from '../../utils/supplierNoteErrors';

interface SupplierNoteFieldsProps {
  number: string;
  date: string;
  /** Today in India: the calendar offers no later day. */
  maxDate: string;
  errors: SupplierNoteErrors;
  onNumberChange: (value: string) => void;
  onDateChange: (value: string) => void;
}

/**
 * Keeps a closing "(16-12-2026)." on one line: at 390 wide the date otherwise breaks after
 * "(16-" and reads like two numbers (Naina, #1835).
 */
function keepDateWhole(text: string) {
  const match = /\(\d{2}-\d{2}-\d{4}\)\.?$/.exec(text);
  if (!match) return text;
  return (
    <>
      {text.slice(0, match.index)}
      <span style={{ whiteSpace: 'nowrap' }}>{match[0]}</span>
    </>
  );
}

/** The number and date on the supplier's own credit note, each with its error under it (#1831). */
export default function SupplierNoteFields({ number, date, maxDate, errors, onNumberChange, onDateChange }: SupplierNoteFieldsProps) {
  return (
    <div className="field-grid">
      <label>
        <span>Supplier credit note # *</span>
        <input
          id="credit-note-supplier-number"
          className="input"
          required
          value={number}
          aria-invalid={errors.number ? 'true' : undefined}
          aria-describedby={errors.number ? 'credit-note-supplier-number-error' : undefined}
          onChange={(event) => onNumberChange(event.target.value)}
          placeholder="The number on their credit note"
        />
        {errors.number ? <p className="field-error" id="credit-note-supplier-number-error" role="alert" style={{ margin: 0 }}>{errors.number}</p> : null}
      </label>
      <label>
        <span>Supplier credit note date *</span>
        <input
          id="credit-note-supplier-date"
          className="input"
          type="date"
          required
          max={maxDate}
          value={date}
          aria-invalid={errors.date ? 'true' : undefined}
          aria-describedby={errors.date ? 'credit-note-supplier-date-error' : undefined}
          onChange={(event) => onDateChange(event.target.value)}
        />
        {errors.date ? <p className="field-error" id="credit-note-supplier-date-error" role="alert" style={{ margin: 0 }}>{keepDateWhole(errors.date)}</p> : null}
      </label>
    </div>
  );
}
