import { useQueryClient } from '@tanstack/react-query'
import { Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, assignDocumentCategory, json, type Category, type Document } from './api'

export function CategoryManager({ categories }: { categories: Category[] }) {
  const client = useQueryClient()
  const [editing, setEditing] = useState<Category>()
  const [removing, setRemoving] = useState<Category>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await api<Category>(editing ? `/categories/${editing.id}` : '/categories',
        json(editing ? 'PUT' : 'POST', { name }))
      await client.invalidateQueries({ queryKey: ['categories'] })
      setEditing(undefined)
      setName('')
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(category: Category) {
    setBusy(true)
    setError('')
    try {
      await api<void>(`/categories/${category.id}`, { method: 'DELETE' })
      await Promise.all([
        client.invalidateQueries({ queryKey: ['categories'] }),
        client.invalidateQueries({ queryKey: ['library'] }),
      ])
      setRemoving(undefined)
      if (editing?.id === category.id) {
        setEditing(undefined)
        setName('')
      }
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <details className="category-manager">
    <summary>Gerenciar categorias</summary>
    <form className="category-form" onSubmit={event => {
      event.preventDefault()
      void save()
    }}>
      <label htmlFor="category-name">{editing ? 'Renomear categoria' : 'Nova categoria'}</label>
      <input id="category-name" value={name} maxLength={80} required autoComplete="off"
        onChange={event => setName(event.target.value)} />
      <button type="submit" disabled={busy || !name.trim()}>{editing ? 'Salvar' : 'Criar'}</button>
      {editing && <button type="button" disabled={busy} onClick={() => {
        setEditing(undefined)
        setName('')
        setError('')
      }}>Cancelar edição</button>}
    </form>
    <ul className="category-list">
      {categories.map(category => <li key={category.id}>
        <span>{category.name}</span>
        <button type="button" disabled={busy} aria-label={`Editar ${category.name}`}
          onClick={() => {
            setEditing(category)
            setName(category.name)
            setError('')
          }}><Pencil size={16} /></button>
        <button type="button" disabled={busy} aria-label={`Excluir ${category.name}`}
          onClick={() => setRemoving(category)}><Trash2 size={16} /></button>
      </li>)}
    </ul>
    {removing && <div className="category-confirm">
      <p>Excluir “{removing.name}”? Os PDFs ficam em Sem categoria.</p>
      <button type="button" disabled={busy} onClick={() => void remove(removing)}>Excluir categoria</button>
      <button type="button" disabled={busy} onClick={() => setRemoving(undefined)}>Cancelar</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </details>
}

export function DocumentCategory({ doc, categories }: { doc: Document; categories: Category[] }) {
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function move(value: string) {
    setBusy(true)
    setError('')
    try {
      await assignDocumentCategory(doc.id, value ? Number(value) : null)
      await client.invalidateQueries({ queryKey: ['library'] })
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="document-category">
    <label>Categoria do PDF <select disabled={busy} value={doc.category_id ?? ''}
      onChange={event => void move(event.target.value)}>
      <option value="">Sem categoria</option>
      {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
    </select></label>
    {error && <p role="alert">{error}</p>}
  </div>
}
