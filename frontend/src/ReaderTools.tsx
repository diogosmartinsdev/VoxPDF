import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, json, type Document, type Segment } from './api'

export type ListeningItem = { id: string; document: string; title: string; first: number; last: number; stream?: string }
export type Bookmark = {
  id: number; segment: number; page: number; text: string; summary_id?: string
  seconds: number; voice: string; note: string
}
type Collection = { id: string; label: string; ready: number; total: number; failed: number; voice: string }

export function Bookmarks({ doc, capture, play, canPlay }: {
  doc: Document
  capture: () => { segment: number; seconds: number; voice: string } | undefined
  play: (item: Bookmark) => void
  canPlay: boolean
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const queryClient = useQueryClient()
  const key = ['bookmarks', doc.id]
  const path = `/documents/${doc.id}/bookmarks`
  const list = useQuery({ queryKey: key, queryFn: () => api<Bookmark[]>(path), enabled: open })
  const create = useMutation({
    mutationFn: () => {
      const point = capture()
      if (!point) throw new Error('Abra uma página com texto ou comece a ouvir para criar o marcador.')
      return api(path, json('POST', { ...point, note }))
    },
    onSuccess: () => { setNote(''); return queryClient.invalidateQueries({ queryKey: key }) },
  })
  const remove = useMutation({
    mutationFn: (id: number) => api<void>(path + '/' + id, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  })
  return <details className="summary-panel" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Marcadores e notas</summary>
    <form onSubmit={event => { event.preventDefault(); create.mutate() }}>
      <label>Nota <input maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
      <button disabled={create.isPending}>Marcar posição</button>
    </form>
    {list.data?.map(item => <div className="reader-tool-row" key={item.id}>
      <p><strong>{item.note || (item.page ? `Página ${item.page}` : 'Resumo ou tradução')}</strong><br />
        {item.text.slice(0, 100)}</p>
      <button type="button" disabled={!canPlay} onClick={() => play(item)}>Ouvir daqui</button>
      <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(item.id)}>Remover</button>
    </div>)}
    {(create.error || remove.error || list.error) && <p role="alert">{(create.error || remove.error || list.error)?.message}</p>}
  </details>
}

export function BookSearch({ doc, play, show, canPlay }: {
  doc: Document; play: (segment: Segment) => void; show: (page: number) => void; canPlay: boolean
}) {
  const [input, setInput] = useState('')
  const [term, setTerm] = useState('')
  const results = useQuery({
    queryKey: ['search', doc.id, term],
    queryFn: ({ signal }) => api<Segment[]>(`/documents/${doc.id}/search?q=${encodeURIComponent(term)}`, { signal }),
    enabled: term.length >= 2,
  })
  return <details className="summary-panel">
    <summary>Buscar no livro</summary>
    <form onSubmit={event => { event.preventDefault(); setTerm(input.trim()) }}>
      <label>Palavra, frase ou referência <input minLength={2} maxLength={150} required value={input}
        onChange={event => setInput(event.target.value)} /></label>
      <button>Buscar</button>
    </form>
    {term && results.isFetching && <p role="status">Buscando…</p>}
    {results.isError && <p role="alert">{results.error.message}</p>}
    {results.data?.length === 0 && <p>Nenhum resultado no texto extraído.</p>}
    {results.data?.map(segment => <div className="reader-tool-row" key={segment.id}>
      <p>{segment.text}</p>
      <button type="button" onClick={() => show(segment.page)}>Página {segment.page}</button>
      <button type="button" disabled={!canPlay} onClick={() => play(segment)}>Ouvir daqui</button>
    </div>)}
  </details>
}

export function AudioCollections({ doc, page, voice, enqueue, addToQueue, bookRange, listen }: {
  doc: Document
  page: number
  voice: string
  enqueue: (first: number, last: number) => Promise<unknown>
  addToQueue: (first: number, last: number) => void
  bookRange?: { first: number; last: number }
  listen: (first: number, last: number) => void
}) {
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const path = `/documents/${doc.id}/audio-collections`
  const list = useQuery({
    queryKey: ['audio-collections', doc.id], queryFn: () => api<Collection[]>(path),
    enabled: open, refetchInterval: open ? 2500 : false,
  })
  const prepare = useMutation({ mutationFn: () => enqueue(Number(first), Number(last)) })
  const valid = Number(first) >= 1 && Number(last) >= Number(first) && Number(last) <= doc.pages
  return <details className="summary-panel" onToggle={event => {
    const expanded = event.currentTarget.open
    setOpen(expanded)
    if (expanded && !first) setFirst(String(page))
    if (expanded && !last) setLast(String(page))
  }}>
    <summary>Preparar áudio e baixar</summary>
    <form onSubmit={event => { event.preventDefault(); prepare.mutate() }}>
      <label>Primeira página <input type="number" min={1} max={doc.pages} required value={first}
        onChange={e => setFirst(e.target.value)} /></label>
      <label>Última página <input type="number" min={Number(first)} max={doc.pages} required value={last}
        onChange={e => setLast(e.target.value)} /></label>
      {bookRange && <button type="button" onClick={() => {
        setFirst(String(bookRange.first))
        setLast(String(bookRange.last))
      }}>Usar capítulo ou livro atual</button>}
      <button disabled={!voice || !valid || prepare.isPending}>Preparar áudio</button>
      <button type="button" disabled={!voice || !valid} onClick={() => listen(Number(first), Number(last))}>
        Ouvir intervalo
      </button>
      <button type="button" disabled={!valid} onClick={() => {
        addToQueue(Number(first), Number(last))
        setNotice('Adicionado à fila de escuta.')
      }}>Adicionar à fila de escuta</button>
    </form>
    {notice && <p role="status">{notice}</p>}
    {(prepare.error || list.error) && <p role="alert">{(prepare.error || list.error)?.message}</p>}
    {list.data?.map(item => <div className="reader-tool-row" key={item.id}>
      <span>{item.label} · {item.ready} de {item.total} trechos prontos
        {item.failed > 0 && ` · ${item.failed} falharam. Prepare o mesmo intervalo para repetir.`}</span>
      {item.total === item.ready ? <a href={'/api' + path + '/' + item.id + '/download'}>Baixar WAV</a> :
        <progress aria-label={item.label} value={item.ready} max={item.total} />}
    </div>)}
  </details>
}

export function ListeningQueue({ items, play, remove, move }: {
  items: ListeningItem[]; play: (item: ListeningItem) => void
  remove: (id: string) => void; move: (id: string, step: number) => void
}) {
  if (!items.length) return null
  return <details className="summary-panel">
    <summary>Fila de escuta ({items.length})</summary>
    {items.map((item, index) => <div className="reader-tool-row" key={item.id}>
      <span>{item.title}{!item.stream && ` · páginas ${item.first}–${item.last}`}</span>
      <button type="button" onClick={() => play(item)}>Ouvir</button>
      <button type="button" aria-label="Subir na fila" disabled={index === 0} onClick={() => move(item.id, -1)}>↑</button>
      <button type="button" aria-label="Descer na fila" disabled={index === items.length - 1} onClick={() => move(item.id, 1)}>↓</button>
      <button type="button" onClick={() => remove(item.id)}>Remover</button>
    </div>)}
  </details>
}
