import api from '../../api/client';
import type {
  DocumentTemplate,
  DocumentTemplateSummary,
  TemplateDocumentType,
  TemplateExportFile,
  TemplateInput,
  TemplatePaper,
  TemplateValidation,
  TemplateVariables,
} from './types';

const BASE = '/document-templates';

export type PreviewBody = {
  html: string;
  css: string;
  document_type: TemplateDocumentType;
  document_types?: TemplateDocumentType[];
  paper: TemplatePaper;
  custom_fields: Record<string, string>;
};

export const templateQueryKeys = {
  all: ['document-templates'] as const,
  list: () => ['document-templates', 'list'] as const,
  one: (id: number) => ['document-templates', 'one', id] as const,
  variables: () => ['document-templates', 'variables'] as const,
};

export async function fetchVariables(): Promise<TemplateVariables> {
  return (await api.get<TemplateVariables>(`${BASE}/variables`)).data;
}

export async function fetchTemplates(): Promise<DocumentTemplateSummary[]> {
  return (await api.get<DocumentTemplateSummary[]>(`${BASE}/`)).data;
}

export async function fetchTemplate(id: number): Promise<DocumentTemplate> {
  return (await api.get<DocumentTemplate>(`${BASE}/${id}`)).data;
}

export async function createTemplate(body: TemplateInput): Promise<DocumentTemplate> {
  return (await api.post<DocumentTemplate>(`${BASE}/`, body)).data;
}

export async function updateTemplate(id: number, body: TemplateInput): Promise<DocumentTemplate> {
  return (await api.put<DocumentTemplate>(`${BASE}/${id}`, body)).data;
}

export async function duplicateTemplate(id: number): Promise<DocumentTemplate> {
  return (await api.post<DocumentTemplate>(`${BASE}/${id}/duplicate`)).data;
}

export async function deleteTemplate(id: number): Promise<void> {
  await api.delete(`${BASE}/${id}`);
}

export async function validateTemplate(body: PreviewBody): Promise<TemplateValidation> {
  return (await api.post<TemplateValidation>(`${BASE}/validate`, body)).data;
}

export async function previewHtml(body: PreviewBody): Promise<string> {
  return (await api.post<string>(`${BASE}/preview-html`, body, { responseType: 'text' })).data;
}

export async function previewPdf(body: PreviewBody): Promise<Blob> {
  return (await api.post(`${BASE}/preview-pdf`, body, { responseType: 'blob', timeout: 60_000 })).data as Blob;
}

export async function exportTemplate(id: number): Promise<TemplateExportFile> {
  return (await api.get<TemplateExportFile>(`${BASE}/${id}/export`)).data;
}

export async function importTemplate(file: TemplateExportFile): Promise<DocumentTemplate> {
  return (await api.post<DocumentTemplate>(`${BASE}/import`, file)).data;
}
