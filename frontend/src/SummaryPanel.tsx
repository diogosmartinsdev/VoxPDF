import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, json, type Document, type Segment } from './api'

type Summary = {
  id: string
  first_page: number
  last_page: number
  minutes: number
  state: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled'
  error: string | null
  completed: number
  total: number
}

export function SummaryPanel({ doc, page, canPlay, active, play, translation = false, showPage, enqueue, queue, bookRange }: {
  doc: Document
  page: number
  canPlay: boolean
  active?: number
  play: (segment: Segment) => void
  translation?: boolean
  showPage: (page: number) => void
  enqueue: (id: string, first: number, last: number) => Promise<unknown>
  queue: (id: string, first: number, last: number, label: string) => void
  bookRange?: { first: number; last: number }
}) {
  const base = `/documents/${doc.id}`
  const [open, setOpen] = useState(false)
  const jobsPath = base + (translation ? '/translations' : '/summaries')
  const [showTranslation, setShowTranslation] = useState(true)
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState('')
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [minutes, setMinutes] = useState('3')
  const queryClient = useQueryClient()
  const key = [translation ? 'translations' : 'summaries', doc.id]
  const summaries = useQuery({
    queryKey: key,
    queryFn: () => api<Summary[]>(jobsPath),
    enabled: open,
    refetchInterval: query => open && query.state.data?.some(
      item => item.state === 'queued' || item.state === 'running',
    ) ? 2000 : false,
  })
  const selectedSummary = summaries.data?.find(item => item.id === selected)
  const passages = useQuery({
    queryKey: ['summary-text', doc.id, selected],
    queryFn: () => api<Segment[]>(base + `/segments?summary=${selected}`),
    enabled: open && selectedSummary?.state === 'ready',
  })
  const firstPassage = passages.data?.[0]
  const generate = useMutation({
    mutationFn: (range: Pick<Summary, 'first_page' | 'last_page' | 'minutes'>) =>
      api<{ id: string }>(jobsPath, json('POST', range)),
    onSuccess: ({ id }) => {
      setSelected(id)
      return queryClient.invalidateQueries({ queryKey: key })
    },
  })
  const prepare = useMutation({
    mutationFn: (item: Summary) => enqueue(item.id, item.first_page, item.last_page),
    onSuccess: () => setNotice('Áudio solicitado. Acompanhe em Preparar áudio e baixar.'),
  })
  const cancel = useMutation({
    mutationFn: (id: string) => api<void>(base + `/summaries/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  })

  return <details className="summary-panel" open={open} onToggle={event => {
    const expanded = event.currentTarget.open
    setOpen(expanded)
    if (expanded && !first) setFirst(String(page))
    if (expanded && !last) setLast(String(Math.min(doc.pages, page + 9)))
  }}>
    <summary>{translation ? 'Traduzir e ouvir em português' : 'Resumir e ouvir'}</summary>
    <form onSubmit={event => {
      event.preventDefault()
      generate.mutate({ first_page: Number(first), last_page: Number(last), minutes: Number(minutes) })
    }}>
      <label>Página inicial
        <input type="number" inputMode="numeric" min={1} max={doc.pages} required
          value={first} onChange={event => setFirst(event.target.value)} />
      </label>
      <label>Página final
        <input type="number" inputMode="numeric" min={Number(first) || 1} max={doc.pages} required
          value={last} onChange={event => setLast(event.target.value)} />
      </label>
      {!translation && <label>Duração desejada (min)
        <input type="number" inputMode="numeric" min={1} max={15} required
          value={minutes} onChange={event => setMinutes(event.target.value)} />
      </label>}
      {translation && bookRange && bookRange.last - bookRange.first < 25 &&
        <button type="button" onClick={() => { setFirst(String(bookRange.first)); setLast(String(bookRange.last)) }}>
          Usar capítulo ou livro atual
        </button>}
      <button type="submit" className="primary" disabled={generate.isPending || !doc.extracted}>
        {translation ? 'Traduzir páginas' : 'Gerar resumo'}
      </button>
    </form>
    {translation && <p>Traduza até 25 páginas por pedido.</p>}
    {!translation && Number(last) - Number(first) >= 30 && <p>Em intervalos longos, o Ollama resume uma seleção de trechos ao longo das páginas.</p>}
    {generate.isError && <p role="alert">{generate.error.message}</p>}
    {summaries.isError && <p role="alert">{translation ? 'Não foi possível carregar as traduções.' : 'Não foi possível carregar os resumos salvos.'}</p>}
    {!!summaries.data?.length && <label>{translation ? 'Traduções salvas' : 'Resumos salvos'}
      <select value={selected} onChange={event => { setSelected(event.target.value); setNotice('') }}>
        <option value="">Escolha {translation ? 'uma tradução' : 'um resumo'}</option>
        {summaries.data.map(item => <option key={item.id} value={item.id}>
          Páginas {item.first_page}–{item.last_page}{!translation && ` · alvo de ${item.minutes} min`}
        </option>)}
      </select>
    </label>}
    {selectedSummary?.state === 'queued' && <p role="status">{translation ? 'Tradução na fila.' : 'Resumo na fila.'}</p>}
    {selectedSummary?.state === 'running' && <p role="status">
      {translation ? (selectedSummary.total ?
        'Traduzindo trecho ' + (selectedSummary.completed + 1) + ' de ' + selectedSummary.total + '…' : 'Preparando os trechos…') :
        selectedSummary.total === 0 ? 'Preparando os trechos…' :
        selectedSummary.completed + 1 === selectedSummary.total ? 'Escrevendo o resumo final…' :
          `Resumindo bloco ${selectedSummary.completed + 1} de ${selectedSummary.total - 1}…`}
      {selectedSummary.total > 0 && <> <progress value={selectedSummary.completed} max={selectedSummary.total}
        aria-label={translation ? 'Progresso da tradução' : 'Progresso do resumo'} /></>}
    </p>}
    {(selectedSummary?.state === 'running' || selectedSummary?.state === 'queued') &&
      <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate(selectedSummary.id)}>{translation ? 'Cancelar tradução' : 'Cancelar resumo'}</button>}
    {cancel.isError && <p role="alert">{cancel.error.message}</p>}
    {selectedSummary?.state === 'cancelled' && <p role="status">{translation ? 'Tradução cancelada.' : 'Resumo cancelado.'} O Ollama pode terminar o bloco em andamento antes de começar outro.</p>}
    {selectedSummary?.state === 'failed' && <p role="alert">{selectedSummary.error}</p>}
    {passages.isError && <p role="alert">Não foi possível abrir o texto salvo.</p>}
    {firstPassage && selectedSummary && <>
      <div className="toolbar">
        <button type="button" className="primary" disabled={!canPlay} onClick={() => play(firstPassage)}>
          {translation ? 'Ouvir tradução' : 'Ouvir resumo'}
        </button>
        <button type="button" disabled={!canPlay || prepare.isPending} onClick={() => prepare.mutate(selectedSummary)}>
          Preparar para baixar
        </button>
        <button type="button" onClick={() => {
          queue(selected, selectedSummary.first_page, selectedSummary.last_page, translation ? 'Tradução' : 'Resumo')
          setNotice('Adicionado à fila de escuta.')
        }}>Adicionar à fila</button>
        {translation && <button type="button" onClick={() => {
          if (showTranslation) showPage(selectedSummary.first_page)
          setShowTranslation(!showTranslation)
        }}>{showTranslation ? 'Ver original no leitor' : 'Ver tradução'}</button>}
      </div>
      {notice && <p role="status">{notice}</p>}
      {prepare.error && <p role="alert">{prepare.error.message}</p>}
      {(!translation || showTranslation) && <div className="summary-text" aria-label={translation ? 'Texto traduzido' : 'Texto do resumo'}>
        {passages.data?.map(segment => <p key={segment.id} className={segment.id === active ? 'highlight' : undefined}>
          {translation ? segment.text : segment.text.split(/(\(p\.\s*\d+\))/g).map((part, index) => {
            const source = /^\(p\.\s*(\d+)\)$/.exec(part)
            return source ? <button key={index} className="page-reference" onClick={() => showPage(Number(source[1]))}>
              {part}
            </button> : part
          })}
        </p>)}
      </div>}
    </>}
  </details>
}
