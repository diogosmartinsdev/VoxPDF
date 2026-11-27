import { afterEach, describe, expect, it, vi } from 'vitest'
import { assignDocumentCategory, json, status, uploadDocument, type Document } from './api'

afterEach(() => vi.unstubAllGlobals())

const document: Document = {
  id: 'test', title: 'Teste', filename: 'teste.pdf', author: '', pages: 3,
  extracted: 1, status: 'extracting', error: null, category_id: null,
}

describe('estado do leitor', () => {
  it('mostra progresso e erros de extração', () => {
    expect(status(document)).toBe('Extraindo 1 de 3 páginas')
    expect(status({ ...document, status: 'ready' })).toBe('3 pág.')
    expect(status({ ...document, error: 'Precisa de OCR' })).toBe('Precisa de OCR')
  })

  it('preserva a posição em segundos no JSON', () => {
    expect(json('PUT', { seconds: 2.5 }).body).toBe('{"seconds":2.5}')
  })
})

describe('categorias dos PDFs', () => {
  it('envia a categoria junto com o arquivo e preserva o nome do PDF', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...document, category_id: 4 }))
      .mockResolvedValueOnce(Response.json(document))
    vi.stubGlobal('fetch', fetch)
    const file = new File(['%PDF-'], 'edição & anexo.pdf', { type: 'application/pdf' })
    expect((await uploadDocument(file, 4)).category_id).toBe(4)
    const [path, request] = fetch.mock.calls[0]
    const params = new URL(path, 'http://localhost').searchParams
    expect(params.get('filename')).toBe(file.name)
    expect(params.get('category_id')).toBe('4')
    expect(request.body).toBe(file)
    await uploadDocument(file, null)
    expect(new URL(fetch.mock.calls[1][0], 'http://localhost').searchParams.has('category_id')).toBe(false)
  })

  it('permite mover um documento para Sem categoria', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await assignDocumentCategory('documento', null)
    expect(fetch).toHaveBeenCalledWith('/api/documents/documento/category',
      expect.objectContaining({ method: 'PUT', body: '{"category_id":null}' }))
  })
})
