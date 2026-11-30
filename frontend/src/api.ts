export type Document = {
  id: string; title: string; filename: string; author: string; pages: number;
  extracted: number; status: 'queued' | 'extracting' | 'ready' | 'no_text' | 'failed';
  error: string | null; category_id: number | null;
}
export type Category = { id: number; name: string }
export type BibleBook = { name: string; page: number }
export type Segment = { id: number; page: number; text: string; summary_id?: string }
export type Voice = { id: string; name: string; language: string; available: boolean }
export type Progress = { segment: number; voice: string; seconds: number }

export async function api<Result>(path: string, init?: RequestInit): Promise<Result> {
  const response = await fetch('/api' + path, init)
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(typeof data?.detail === 'string' ? data.detail : `Falha no servidor (${response.status}).`)
  }
  return response.status === 204 ? undefined as Result : response.json()
}

export function json(method: string, body: unknown, signal?: AbortSignal): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }
}

export function uploadDocument(file: File, category: number | null) {
  const params = new URLSearchParams({ filename: file.name })
  if (category !== null) params.set('category_id', String(category))
  return api<Document>('/documents?' + params, {
    method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file,
  })
}

export function assignDocumentCategory(identifier: string, category: number | null) {
  return api<void>(`/documents/${identifier}/category`, json('PUT', { category_id: category }))
}

export function status(doc: Document) {
  if (doc.error) return doc.error
  if (doc.status === 'ready') return `${doc.pages} pág.`
  return `Extraindo ${doc.extracted} de ${doc.pages} páginas`
}
