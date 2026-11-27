import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

test('envia, visualiza, ouve, pausa e recupera posição', async ({ page }) => {
  const pdf = execFileSync('../.venv/Scripts/python.exe', ['-c', [
    'import pymupdf, sys',
    'pdf = pymupdf.open()',
    'pdf.new_page().insert_text((72, 72), "Este documento de teste precisa de varios segundos de leitura em voz alta.")',
    'pdf.new_page().insert_text((72, 72), "Esta e a segunda pagina do documento de teste.")',
    'sys.stdout.buffer.write(pdf.tobytes())',
  ].join('\n')])
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({ name: 'teste.pdf', mimeType: 'application/pdf', buffer: pdf })
  await expect(page.getByRole('heading', { name: 'teste' })).toBeVisible()
  await expect.poll(() => page.locator('canvas').evaluate(canvas => canvas.getAttribute('width'))).not.toBeNull()
  const pageNumber = page.getByRole('spinbutton', { name: 'Ir para a página' })
  await pageNumber.fill('3')
  await pageNumber.press('Enter')
  await expect(page.getByText('Página 1 de 2')).toBeVisible()
  await page.getByRole('button', { name: 'Ouvir do início' }).click()
  const audio = page.locator('audio')
  await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeGreaterThan(0.2)
  await audio.evaluate(element => element.pause())
  await expect.poll(() => audio.evaluate(element => element.paused)).toBe(true)
  const identifier = await page.request.get('/api/documents').then(response => response.json())
    .then(rows => rows.find((row: { filename: string }) => row.filename === 'teste.pdf').id)
  await expect.poll(async () => {
    const response = await page.request.get(`/api/documents/${identifier}/progress`)
    return (await response.json())?.seconds
  }).toBeGreaterThan(0.2)
  await page.reload()
  await page.getByRole('button', { name: /teste/ }).click()
  await page.getByRole('button', { name: 'Continuar ouvindo' }).click()
  await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeGreaterThan(0.2)
  await expect.poll(() => page.getByText('Página 2 de 2').isVisible(), { timeout: 25_000 }).toBe(true)
})

test('salto interrompe a narração anterior e começa no primeiro trecho da página pedida', async ({ page }) => {
  const pdf = execFileSync('../.venv/Scripts/python.exe', ['-c', [
    'import pymupdf, sys',
    'pdf = pymupdf.open()',
    'pdf.new_page().insert_text((72, 72), "Esta leitura vai comecar na primeira pagina e ainda vai durar alguns segundos.")',
    'pdf.new_page()',
    'pdf.new_page().insert_text((72, 72), "Aqui comeca a terceira pagina. A leitura deve iniciar por esta frase.")',
    'sys.stdout.buffer.write(pdf.tobytes())',
  ].join('\n')])
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({ name: 'salto.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page.getByRole('button', { name: 'Ouvir do início' }).click()
  const audio = page.locator('audio')
  await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeGreaterThan(0.25)
  const pageNumber = page.getByRole('spinbutton', { name: 'Ir para a página' })
  await pageNumber.fill('2')
  await page.getByRole('button', { name: 'Ir', exact: true }).click()
  await expect(page.getByText('Página 2 de 3')).toBeVisible()
  await expect(page.getByText('A página 2 não tem texto para narrar.')).toBeVisible()
  await expect.poll(() => audio.evaluate(element => element.paused)).toBe(true)
  const identifier = await page.request.get('/api/documents').then(response => response.json())
    .then(rows => rows.find((row: { filename: string }) => row.filename === 'salto.pdf').id)
  const segmentsPath = `/api/documents/${identifier}/segments?page=3`
  await expect.poll(async () => (await (await page.request.get(segmentsPath)).json()).length).toBeGreaterThan(0)
  const [first] = await (await page.request.get(segmentsPath)).json()
  const requested = page.waitForResponse(response => response.request().method() === 'POST'
    && response.url().endsWith(`/api/documents/${identifier}/listen/${first.id}`))
  await pageNumber.fill('3')
  await pageNumber.press('Enter')
  await expect(page.getByText('Página 3 de 3')).toBeVisible()
  const { key } = await (await requested).json()
  await expect(audio).toHaveAttribute('src', `/api/audio/${key}/file`)
  await expect(page.locator('.highlight')).toContainText(first.text)
  await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeGreaterThan(0.25)
  await audio.evaluate(element => element.pause())
  await expect.poll(async () => {
    const response = await page.request.get(`/api/documents/${identifier}/progress`)
    return (await response.json())?.segment
  }).toBe(first.id)
})

test('envia um PDF à categoria escolhida e permite arrastá-lo', async ({ page }) => {
  const pdf = execFileSync('../.venv/Scripts/python.exe', ['-c', [
    'import pymupdf, sys',
    'pdf = pymupdf.open()',
    'pdf.new_page().insert_text((72, 72), "Documento para organizar por categoria.")',
    'sys.stdout.buffer.write(pdf.tobytes())',
  ].join('\n')])
  for (const name of ['Ensaios', 'Romances']) {
    const response = await page.request.post('/api/categories', { data: { name } })
    expect(response.status()).toBe(201)
  }
  await page.goto('/')
  const selector = page.getByLabel('Categoria para novos PDFs')
  await selector.selectOption({ label: 'Ensaios' })
  await page.locator('input[type=file]').setInputFiles({ name: 'categoria.pdf', mimeType: 'application/pdf', buffer: pdf })
  const essays = page.getByRole('region', { name: 'Ensaios' })
  const novels = page.getByRole('region', { name: 'Romances' })
  const uncategorized = page.getByRole('region', { name: 'Sem categoria' })
  const bookName = { name: /^categoria/ }
  const book = essays.getByRole('button', bookName)
  await expect(book).toBeVisible()
  await book.dragTo(novels)
  await expect(novels.getByRole('button', bookName)).toBeVisible()
  await novels.getByRole('button', bookName).dragTo(uncategorized)
  await expect(uncategorized.getByRole('button', bookName)).toBeVisible()
})
