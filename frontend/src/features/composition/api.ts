import api from '../../api/client';
import type { CompositionCategoryInfo, GstRegistrationUpdate, CompanyProfile, PdfPaper } from '../../types/api';
import type { Cmp08Statement, CompositionExportFormat, Filing, FilingUpdate, Gstr4Summary } from './types';

const BASE = '/ledgers/tax-ledger/composition';
const REPORT_TIMEOUT_MS = 60_000;

export async function fetchCategories(): Promise<CompositionCategoryInfo[]> {
  return (await api.get<CompositionCategoryInfo[]>('/company/gst-registration/categories')).data;
}

export async function saveGstRegistration(body: GstRegistrationUpdate): Promise<CompanyProfile> {
  return (await api.put<CompanyProfile>('/company/gst-registration', body)).data;
}

export async function fetchCmp08(financialYearStart: number, quarter: number, exemptInTaxBase?: boolean): Promise<Cmp08Statement> {
  const response = await api.get<Cmp08Statement>(`${BASE}/cmp08`, {
    params: { financial_year_start: financialYearStart, quarter, exempt_in_tax_base: exemptInTaxBase },
    timeout: REPORT_TIMEOUT_MS,
  });
  return response.data;
}

export async function fetchGstr4(financialYearStart: number): Promise<Gstr4Summary> {
  const response = await api.get<Gstr4Summary>(`${BASE}/gstr4`, {
    params: { financial_year_start: financialYearStart },
    timeout: REPORT_TIMEOUT_MS,
  });
  return response.data;
}

export async function saveCmp08Filing(financialYearStart: number, quarter: number, body: FilingUpdate): Promise<Filing> {
  const response = await api.put<Filing>(`${BASE}/cmp08/filing`, body, {
    params: { financial_year_start: financialYearStart, quarter },
  });
  return response.data;
}

export async function saveGstr4Filing(financialYearStart: number, body: FilingUpdate): Promise<Filing> {
  const response = await api.put<Filing>(`${BASE}/gstr4/filing`, body, {
    params: { financial_year_start: financialYearStart },
  });
  return response.data;
}

export async function downloadReturn(
  kind: 'cmp08' | 'gstr4',
  format: CompositionExportFormat,
  params: { financialYearStart: number; quarter?: number; exemptInTaxBase?: boolean },
  paper?: PdfPaper,
): Promise<void> {
  const response = await api.get(`${BASE}/${kind}/export-${format}`, {
    params: {
      financial_year_start: params.financialYearStart,
      quarter: params.quarter,
      exempt_in_tax_base: params.exemptInTaxBase,
      paper: format === 'pdf' ? paper : undefined,
    },
    responseType: 'blob',
    timeout: REPORT_TIMEOUT_MS,
  });
  const url = window.URL.createObjectURL(response.data as Blob);
  const link = document.createElement('a');
  link.href = url;
  link.download =
    kind === 'cmp08'
      ? `cmp08_statement_FY${params.financialYearStart}_Q${params.quarter}.${format}`
      : `gstr4_working_summary_FY${params.financialYearStart}.${format}`;
  link.click();
  window.URL.revokeObjectURL(url);
}
