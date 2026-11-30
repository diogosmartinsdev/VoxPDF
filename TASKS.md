# Estado da entrega

## Navegação bíblica

- O seletor do player móvel mostra livros quando uma Bíblia em PDF tem marcadores ou links de índice reconhecidos. A navegação por páginas continua disponível nos demais PDFs.
- O teste local encontrou os 73 livros em ordem na Bíblia de teste com índice clicável e verificou a leitura de marcadores em um PDF sintético.

## Leitor para celular

- A tela móvel abre o texto com fonte maior, destaque do trecho narrado e player fixo. O PDF original, a biblioteca e os ajustes continuam acessíveis por seus botões. A apresentação em duas colunas segue disponível em telas largas.

## Salto de página sincronizado com a narração

- **Ir para a página** interrompe a narração atual e começa no primeiro trecho da página escolhida a partir de zero. Uma página sem texto mantém o áudio parado e exibe o motivo.
- Compilação TypeScript, build e quatro testes Vitest passaram. O teste direto da API confirmou página em branco, primeiro trecho da página de destino, WAV real do Faber e posição zero. O Playwright cobre o clique no salto e a troca do áudio durante a leitura.

## Categoria na importação

- O envio aceita a categoria escolhida. Também é possível soltar arquivos diretamente em um grupo ou arrastar um PDF existente para outro grupo.
- Em dados temporários, a API passou nos testes de envio com categoria, categoria inválida sem arquivo residual, duplicata sem mudança de grupo, movimentação e persistência após reinício. O teste de arrastar no navegador foi incluído no Playwright.

## Exclusão de documentos

- A exclusão confirmada remove a cópia do PDF, os trechos e a posição no VoxPDF. Áudios que ainda servem a outros documentos são preservados.
- Em dados temporários, a API passou nos testes de exclusão, arquivo em uso com reversão, áudio compartilhado, reenvio e exclusão durante síntese.

## Atualização 0.2.0

- O frontend recompilou com a biblioteca agrupada, os controles de categorias, a escolha da voz e o salto de página.
- Em um banco temporário, a API aplicou a migração 0002 a uma biblioteca 0001 existente, criou e renomeou categorias, rejeitou nomes duplicados, preservou a categoria após reinício e removeu o vínculo sem alterar o PDF ao excluir a categoria.
- A correção anterior do visualizador foi verificada pela resposta HTTP do componente JavaScript. O navegador automatizado não conseguiu abrir na sessão de verificação.
- O instalador Kokoro exige internet para baixar cerca de 354 MB e verifica cada arquivo e cada voz. A sessão de desenvolvimento não conseguiu obter o pacote de inferência e a autorização de download foi rejeitada. A audição de Dora, Alex e Santa permanece pendente.

## Concluído

- Fase 0. Anexo recuperado e preservado, ambiente Windows identificado, compatibilidade Blackwell pesquisada em fontes oficiais e recorte do MVP definido.
- Implementação da Fase 1. Código FastAPI, SQLite WAL e Alembic, worker persistente, armazenamento, Piper CPU, frontend React e PDF.js, scripts Windows e suítes Pytest, Vitest e Playwright.
- Verificações sem downloads. Sintaxe de 10 arquivos Python e dos scripts PowerShell, execução do SQL inicial em SQLite, integridade das quatro tabelas, segmentação de texto, funções TypeScript de estado e serialização, e SHA-256 do anexo. Todas passaram.

## Bloqueado neste ambiente

- O terminal não resolveu `pypi.org` nem `registry.npmjs.org`. A tentativa de autorização para instalar dependências foi rejeitada pela política do ambiente. Ficaram pendentes o build, a instalação da voz, a síntese real, os testes com dependências e a execução do aplicativo no navegador. Não foi gerado lockfile npm.
- O ambiente apresenta MX550 e não tem PyTorch. A inferência CUDA e os benchmarks da RTX 5060 de 8 GB ficam pendentes no hardware alvo. LAN entre dispositivos também não foi validada.

## Limites conhecidos do MVP

- O modelo padrão narra pt-BR. PDF com texto em outro idioma pode ser exibido. Tradução e detecção de idioma seguem na Fase 2.
- O PDF original é preservado. A extração aplica ordem espacial básica e normalização. Colunas complexas, tabelas, fórmulas e OCR seguem na Fase 5.
- A fila reaproveita tarefas em reinício, repete falhas e prioriza o trecho solicitado. Pausar o áudio pausa o player. Pausa/cancelamento de tarefas, gerência avançada de cache, recursos, backup e restauração seguem no backlog.
- A reprodução contínua depende das políticas do navegador. Há botão para iniciar a reprodução caso o navegador bloqueie autoplay.
- A Fase 1 usa CSS próprio e TanStack Query. Tailwind, Shadcn/UI, Zustand, IndexedDB, PWA e os demais requisitos seguem na especificação original.

## Validação das ferramentas de leitura

- O teste local de integração usou um PDF de três páginas, uma voz de teste e respostas simuladas de Ollama e OCR. Validou marcadores, busca, capítulos, ordenação depois de OCR, preparação em fila, conteúdo do WAV, cache de tradução e resumo, referências e exclusão dos dados vinculados.
- A validação do reconhecimento real precisa do Tesseract e dos idiomas instalados. Os controles de mídia e a reprodução contínua com o celular bloqueado dependem de validação no navegador do aparelho.

## Próximas validações

1. Em Windows com acesso aos registros, executar `setup.ps1 -Tests`, Pytest, Vitest e Playwright.
2. Ouvir o WAV gerado, validar pausa e retomada, reiniciar o servidor e confirmar biblioteca, cache e posição.
3. Executar diagnóstico no alvo RTX 5060 e medir inferência real antes da Fase 2.
4. Usar `ROADMAP.md` e `docs/REQUISITOS_ORIGINAIS.txt` como referência para Fases 2–7.
