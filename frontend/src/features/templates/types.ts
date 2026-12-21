/** Mirrors backend/src/schemas/document_template.py. */

export type TemplateDocumentType =
  | 'tax_invoice'
  | 'bill_of_supply'
  | 'quotation'
  | 'proforma'
  | 'credit_note'
  | 'delivery_challan';

export type TemplatePaper = 'a4' | 'a5' | 'thermal80' | 'thermal58';

export type TemplateInput = {
  name: string;
  description: string | null;
  document_types: TemplateDocumentType[];
  default_for: TemplateDocumentType[];
  paper: TemplatePaper;
  html: string;
  css: string;
  custom_fields: Record<string, string>;
};

export type DocumentTemplate = TemplateInput & {
  id: number;
  created_at: string;
  updated_at: string;
  uses_tax_variables: boolean;
};

export type DocumentTemplateSummary = {
  id: number;
  name: string;
  description: string | null;
  document_types: TemplateDocumentType[];
  default_for: TemplateDocumentType[];
  paper: TemplatePaper;
  updated_at: string;
};

export type TemplateVariable = {
  path: string;
  group: string;
  group_label: string;
  description: string;
  example: string;
  tax: boolean;
  /** 'value', 'list' (loop over it), 'item' (inside the items loop) or 'flag'. */
  kind: string;
};

export type TemplateVariables = {
  document_types: Record<TemplateDocumentType, string>;
  tax_document_types: TemplateDocumentType[];
  composition: boolean;
  variables: TemplateVariable[];
  css_notes: string[];
  /** The starter for documents without tax, and the one for documents that must show it. */
  starter_html: string;
  starter_tax_html: string;
  starter_css: string;
};

export type TemplateValidation = {
  ok: boolean;
  message: string | null;
  variable: string | null;
  line: number | null;
  variables: string[];
  uses_tax_variables: boolean;
};

export type TemplateExportFile = {
  format: 'simple-invoicing-template';
  version: number;
  name: string;
  description?: string | null;
  document_types: TemplateDocumentType[];
  paper?: TemplatePaper;
  html: string;
  css?: string;
  custom_fields?: Record<string, string>;
};
