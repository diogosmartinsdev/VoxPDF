import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { AudioLines, BookOpen, Trash2, Upload } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type DragEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { api, assignDocumentCategory, status, uploadDocument, type Category, type Document, type Voice } from './api'
import { CategoryManager, DocumentCategory } from './Categories'
import { Reader } from './Reader'
import './style.css'

const client = new QueryClient()
const documentDrag = 'application/x-voxpdf-document'

function App() {
  const [selected, setSelected] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadCategory, setUploadCategory] = useState<number | null>(null)
  const [dropCategory, setDropCategory] = useState<number | null>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmDelete, setConfirmDelete] = useState('')
  const [deleting, setDeleting] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const library = useQuery({ queryKey: ['library'], queryFn: () => api<Document[]>('/documents'), refetchInterval: 5000 })
  const voices = useQuery({ queryKey: ['voices'], queryFn: () => api<Voice[]>('/voices') })
  const categories = useQuery({
    queryKey: ['categories'], queryFn: () => api<Category[]>('/categories'), refetchInterval: 5000,
  })
  const libraryCategories = categories.data || []
  const destination = libraryCategories.some(category => category.id === uploadCategory) ? uploadCategory : null
  const groups = new Map<number | null, Document[]>()
  for (const item of library.data || []) {
    const key = item.category_id ?? null
    const group = groups.get(key) || []
    group.push(item)
    groups.set(key, group)
  }
  const doc = library.data?.find(item => item.id === selected)

  useEffect(() => {
    const events = new EventSource('/api/events')
    events.addEventListener('documents', () => void client.invalidateQueries({ queryKey: ['library'] }))
    return () => events.close()
  }, [])

  async function upload(files: FileList | null, category: number | null) {
    if (!files?.length || uploading) return
    setError('')
    setNotice('')
    setUploading(true)
    const failures = []
    const existing = []
    for (const file of Array.from(files)) {
      try {
        const result = await uploadDocument(file, category)
        if (result.category_id !== category) existing.push(file.name)
        await client.invalidateQueries({ queryKey: ['library'] })
        setSelected(result.id)
      } catch (reason) {
        failures.push(`${file.name} · ${(reason as Error).message}`)
      }
    }
    setError(failures.join(' '))
    if (existing.length) setNotice(`Já estavam na biblioteca e mantiveram a categoria: ${existing.join(', ')}.`)
    setUploading(false)
  }

  async function dropOnCategory(event: DragEvent<HTMLElement>, category: number | null) {
    event.preventDefault()
    event.stopPropagation()
    setDropCategory(undefined)
    const identifier = event.dataTransfer.getData(documentDrag)
    const item = library.data?.find(book => book.id === identifier)
    if (!item) {
      await upload(event.dataTransfer.files, category)
      return
    }
    if (item.category_id === category) return
    setError('')
    setNotice('')
    try {
      await assignDocumentCategory(item.id, category)
      await client.invalidateQueries({ queryKey: ['library'] })
    } catch (reason) {
      setError((reason as Error).message)
    }
  }

  async function remove(item: Document) {
    if (deleting) return
    setDeleting(item.id)
    setDeleteError('')
    try {
      await api<void>(`/documents/${item.id}`, { method: 'DELETE' })
      setSelected(current => current === item.id ? '' : current)
      setConfirmDelete('')
      client.removeQueries({ queryKey: ['segments', item.id] })
      client.removeQueries({ queryKey: ['progress', item.id] })
      client.setQueryData<Document[]>(['library'], current => current?.filter(book => book.id !== item.id))
      await client.invalidateQueries({ queryKey: ['library'] })
    } catch (reason) {
      setDeleteError((reason as Error).message)
    } finally {
      setDeleting('')
    }
  }

  return <div className="layout" onDragOver={event => {
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
  }} onDrop={event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setDropCategory(undefined)
    void upload(event.dataTransfer.files, destination)
  }}>
    <aside>
      <div className="brand"><AudioLines /> VoxPDF</div>
      <label className="upload-category">Categoria para novos PDFs
        <select value={destination ?? ''} disabled={uploading || categories.isPending}
          onChange={event => setUploadCategory(event.target.value ? Number(event.target.value) : null)}>
          <option value="">Sem categoria</option>
          {libraryCategories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
      </label>
      <button className="primary add" disabled={uploading} onClick={() => input.current?.click()}>
        <Upload size={18} />{uploading ? 'Enviando…' : 'Adicionar PDF'}
      </button>
      <input ref={input} hidden type="file" accept=".pdf,application/pdf" multiple onChange={event => {
        void upload(event.currentTarget.files, destination)
        event.currentTarget.value = ''
      }} />
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <h2>Biblioteca</h2>
      {library.isError && <p role="alert">Servidor indisponível.</p>}
      {categories.isError && <p role="alert">Não foi possível carregar as categorias.</p>}
      <CategoryManager categories={libraryCategories} />
      <nav aria-label="Biblioteca">
        {[{ id: null, name: 'Sem categoria' }, ...libraryCategories].map(category => {
          const books = groups.get(category.id) || []
          if (category.id === null && !books.length && !libraryCategories.length) return null
          return <section className="library-group" key={category.id ?? 'uncategorized'} aria-label={category.name}
            data-drop-target={dropCategory === category.id ? true : undefined}
            onDragOver={event => {
              const moving = event.dataTransfer.types.includes(documentDrag)
              if (!moving && !event.dataTransfer.types.includes('Files')) return
              event.preventDefault()
              event.stopPropagation()
              event.dataTransfer.dropEffect = moving ? 'move' : 'copy'
              setDropCategory(category.id)
            }}
            onDragLeave={event => {
              if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
                setDropCategory(current => current === category.id ? undefined : current)
              }
            }}
            onDrop={event => void dropOnCategory(event, category.id)}>
            <h3>{category.name}</h3>
            {books.length === 0 && <p>Nenhum PDF</p>}
            {books.map(item => <button key={item.id} className="book"
              draggable={item.id !== deleting}
              onDragStart={event => {
                event.dataTransfer.setData(documentDrag, item.id)
                event.dataTransfer.effectAllowed = 'move'
              }}
              onDragEnd={() => setDropCategory(undefined)}
              aria-current={selected === item.id ? 'true' : undefined} onClick={() => setSelected(item.id)}>
              <BookOpen size={19} /><span><strong>{item.title}</strong><small>{status(item)}</small></span>
            </button>)}
          </section>
        })}
      </nav>
    </aside>
    <main>
      {doc ? <Fragment key={doc.id}>
        <div className="document-actions">
          <DocumentCategory doc={doc} categories={libraryCategories} />
          {confirmDelete !== doc.id && <button className="delete-document" type="button" disabled={Boolean(deleting)}
            onClick={() => {
              setDeleteError('')
              setConfirmDelete(doc.id)
            }}><Trash2 size={16} /> Excluir PDF</button>}
        </div>
        {confirmDelete === doc.id && <section className="document-confirm" aria-label="Confirmar exclusão">
          <p>Excluir <strong>{doc.title}</strong> da biblioteca? O PDF, o texto extraído e a posição de leitura serão removidos.</p>
          <button className="delete-document" type="button" disabled={Boolean(deleting)} onClick={() => void remove(doc)}>
            {deleting ? 'Excluindo…' : 'Excluir definitivamente'}
          </button>
          <button type="button" disabled={Boolean(deleting)} onClick={() => setConfirmDelete('')}>Cancelar</button>
          {deleteError && <p role="alert">{deleteError}</p>}
        </section>}
        {deleting !== doc.id && <Reader doc={doc} voices={voices.data || []} />}
      </Fragment> : <div className="empty">
        <BookOpen size={44} strokeWidth={1.3} />
        <h1>Sua biblioteca, em voz alta.</h1>
        <p>Adicione um PDF ou escolha um documento da biblioteca para ouvir.</p>
      </div>}
    </main>
  </div>
}

createRoot(document.getElementById('root')!).render(<QueryClientProvider client={client}><App /></QueryClientProvider>)
