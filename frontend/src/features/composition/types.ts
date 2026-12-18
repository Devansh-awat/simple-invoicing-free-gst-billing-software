/** Mirrors backend/src/schemas/composition_returns.py. */

export type FilingStatus = 'pending' | 'paid' | 'filed';

export type Cmp08Row = {
  sl_no: string;
  description: string;
  value: number | null;
  integrated_tax: number | null;
  central_tax: number | null;
  state_tax: number | null;
  cess: number | null;
  tracked: boolean;
  note: string;
};

export type CompositionFinding = {
  code: string;
  severity: 'warning' | 'check';
  message: string;
  documents: string[];
};

export type PurchaseSummary = {
  count: number;
  value: number;
  registered_count: number;
  registered_value: number;
  unregistered_count: number;
  unregistered_value: number;
  tax_paid_to_suppliers: number;
};

export type Filing = {
  status: FilingStatus;
  tax_paid: number | null;
  interest_paid: number | null;
  paid_on: string | null;
  filed_on: string | null;
  arn: string | null;
  notes: string | null;
  /** The rate recorded when the quarter was paid or filed. Optional for older servers. */
  rate?: number | null;
};

export type Cmp08Statement = {
  financial_year_start: number;
  financial_year_label: string;
  quarter: number;
  quarter_label: string;
  from_date: string;
  to_date: string;
  due_date: string;
  category: string;
  category_label: string;
  rate: number;
  tax_base: 'turnover' | 'taxable';
  bills_count: number;
  gross_bill_value: number;
  credit_notes_count: number;
  credit_note_value: number;
  outward_value: number;
  exempt_value: number;
  exempt_counted_in_tax_base: boolean;
  tax_base_value: number;
  tax: number;
  central_tax: number;
  state_tax: number;
  interest_estimate: number;
  rows: Cmp08Row[];
  findings: CompositionFinding[];
  purchases: PurchaseSummary;
  filing: Filing;
  overdue: boolean;
  notes: string[];
  disclaimer: string;
  /** The quarter ended before the company joined the scheme: nothing to file. */
  before_scheme?: boolean;
  /** The first day counted: the quarter's start, or the joining date inside it. */
  period_from?: string | null;
  /** True when the rate is the one recorded with a paid or filed quarter. */
  rate_recorded?: boolean;
  /** Tax before rounding each head to the rupee (section 170). */
  tax_exact?: number;
};

export type Cmp08QuarterBrief = {
  quarter: number;
  quarter_label: string;
  from_date: string;
  to_date: string;
  due_date: string;
  outward_value: number;
  exempt_value: number;
  tax: number;
  central_tax: number;
  state_tax: number;
  filing: Filing;
  overdue: boolean;
  check_count: number;
  before_scheme?: boolean;
};

export type Gstr4Summary = {
  financial_year_start: number;
  financial_year_label: string;
  due_date: string;
  category_label: string;
  rate: number;
  quarters: Cmp08QuarterBrief[];
  outward_value: number;
  exempt_value: number;
  tax: number;
  central_tax: number;
  state_tax: number;
  tax_paid: number;
  purchases: PurchaseSummary;
  filing: Filing;
  notes: string[];
  disclaimer: string;
};

export type FilingUpdate = {
  status: FilingStatus;
  tax_paid?: number | null;
  interest_paid?: number | null;
  paid_on?: string | null;
  filed_on?: string | null;
  arn?: string | null;
  notes?: string | null;
};

export type CompositionExportFormat = 'csv' | 'json' | 'pdf';
