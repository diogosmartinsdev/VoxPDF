# VoxPDF

Leitor local de PDFs textuais com narração neural em português brasileiro. Envie um PDF, visualize o original no PDF.js e ouça enquanto o servidor prepara os próximos trechos. O aplicativo guarda a biblioteca, os WAV gerados e o ponto de reprodução no computador que executa o servidor.

## Windows

No PowerShell, a partir desta pasta, com Python x64 3.11–3.13 e Node.js 22.12+:

```powershell
.\setup.ps1
.\start.ps1
```

Abra [VoxPDF](http://localhost:8080). Encerre com Ctrl+C. A instalação baixa dependências e a voz Faber do repositório oficial. Depois da instalação, upload e síntese funcionam sem rede externa. O diretório de dados é `data` por padrão. Defina `$env:VOXPDF_DATA` para alterá-lo.

### Vozes Kokoro em português brasileiro

Com o VoxPDF parado, execute `.\install-natural-voices.ps1` e depois `.\start.ps1`. O instalador baixa cerca de 354 MB de modelo e vozes, verifica os arquivos e sintetiza um trecho com Dora, Alex e Santa em CPU. Escolha a voz no player. Ao trocar de voz, pressione o botão principal para ouvir o trecho atual desde o início com a nova voz. A opção Faber continua disponível. Os PDFs e a posição ficam no mesmo banco.

### Categorias

Abra **Gerenciar categorias** na biblioteca para criar, renomear e excluir. Com um PDF aberto, use **Categoria do PDF** para movê-lo. Ao excluir uma categoria, seus PDFs ficam em **Sem categoria** e continuam disponíveis.

Escolha **Categoria para novos PDFs** antes de clicar em **Adicionar PDF**, ou solte o arquivo diretamente no grupo desejado. No computador, você também pode arrastar um PDF da biblioteca entre os grupos. Um PDF repetido abre o registro existente e mantém a categoria.

**Ir para a página** abre a página escolhida e inicia a narração no primeiro trecho dela. Se a página estiver sem texto extraível, a narração para.

No celular, ao abrir um PDF, o leitor mostra primeiro o texto extraído. Use **PDF original** para ver a página renderizada, **Biblioteca** para trocar ou organizar documentos e **Ajustes de áudio** para escolher a voz, a velocidade e os controles detalhados. As setas do player inferior iniciam a narração na página anterior ou seguinte.

Em PDFs bíblicos com livros identificáveis por marcadores ou links de índice, o player móvel exibe o livro atual. Toque no nome para escolher outro livro ou use as setas para ir ao livro anterior ou seguinte. O campo **Ir para a página** segue disponível para saltos precisos.

Para remover um documento, abra-o na biblioteca e escolha **Excluir PDF**. A confirmação apaga a cópia local, o texto extraído, a posição e o áudio sem uso em outros PDFs. O arquivo que você enviou permanece no local de origem.

O desenvolvimento é na mesma origem. Execute `npm.cmd run build` em `frontend` após alterar a interface. Consulte a API em `/docs` e o estado do servidor em `/api/health`. Swagger pode usar recursos externos de interface. A leitura não depende deles.

Para acesso em rede privada, defina `VOXPDF_ALLOWED_HOSTS` com IP/nomes explícitos, defina `VOXPDF_AUTH` com usuário e senha forte e execute `start.ps1 -Lan`. Abra o IP e porta no navegador. HTTP transmite credenciais e PDFs sem criptografia. Use somente em rede confiável ou atrás de HTTPS. Os dispositivos compartilham biblioteca e posição.

## Testes

```powershell
.\setup.ps1 -Tests
.\.venv\Scripts\python.exe -m pytest -q
Set-Location frontend
npm.cmd test
npm.cmd run e2e
```

O teste Playwright usa Microsoft Edge e um banco temporário. Veja [estado da entrega](TASKS.md), [compatibilidade](MODEL_COMPATIBILITY.md), [arquitetura](ARCHITECTURE.md) e [roadmap](ROADMAP.md). O [anexo original](docs/REQUISITOS_ORIGINAIS.txt) contém todos os requisitos.
## Recursos de leitura e escuta

1. No celular, inicie o áudio para ver os controles de mídia que o navegador disponibiliza na tela bloqueada.
2. Em **Marcadores e notas**, salve o trecho e o segundo atuais. Use **Ouvir daqui** para retomá-los.
3. Em **Preparar áudio e baixar**, selecione as páginas, prepare e baixe o WAV quando ficar pronto. Você também pode preparar o áudio de um resumo ou tradução. Depois de baixar, use o player de arquivos do celular.
4. Em **Ajustes de áudio**, ative o temporizador. O fim do capítulo usa o índice interno do PDF ou o livro bíblico detectado. Na ausência de índice, a opção para no fim da página.
5. Em **Buscar no livro**, pesquise palavras e frases. A busca bíblica aceita referências explícitas, como `João 3:16`, quando a edição e o texto extraído trazem essa numeração.
6. Em **Traduzir e ouvir em português**, selecione uma página, capítulo ou um intervalo de até 25 páginas. O Ollama traduz os trechos e o VoxPDF guarda o resultado.
7. Em páginas sem texto, use **Reconhecer texto desta página (OCR)**. Instale o Tesseract com os idiomas `por` e `eng`. Se necessário, configure `VOXPDF_TESSERACT` com o caminho do executável. Para reconhecer automaticamente páginas sem texto nos próximos uploads, defina `$env:VOXPDF_AUTO_OCR = "1"` antes de iniciar o VoxPDF.
8. Novos resumos podem ter referências clicáveis no formato `(p. N)`. Abra a página para conferir o contexto.
9. Adicione intervalos, resumos ou traduções à **Fila de escuta** e organize a sequência. A fila é salva no navegador em que foi criada.
10. Acompanhe a contagem de trechos prontos em **Preparar áudio e baixar**. Use **Ouvir intervalo** para começar antes do WAV ficar pronto.

## Resumir e ouvir com o Ollama

1. No computador que executa o VoxPDF, instale e abra o [Ollama para Windows](https://ollama.com/download/windows).
2. Em uma nova janela do PowerShell, baixe o modelo com `ollama pull qwen3:4b-instruct` (cerca de 2,5 GB).
3. No leitor do VoxPDF, abra **Resumir e ouvir**. Escolha as páginas do PDF e a duração aproximada da narração, de 1 a 15 minutos. Clique em **Gerar resumo**.
4. Quando o texto estiver pronto, clique em **Ouvir resumo**. O resultado fica salvo no VoxPDF e usa a voz selecionada no leitor.

A geração usa apenas texto já extraído e roda no computador do VoxPDF, mesmo quando o pedido vem do celular. O computador precisa ficar ligado, com o VoxPDF e o Ollama abertos, para gerar novos resumos. Você pode ouvir os resumos salvos com o VoxPDF ativo mesmo com o Ollama fechado. A primeira geração pode demorar mais enquanto o modelo carrega. Duração e fidelidade variam conforme o conteúdo, o modelo e a velocidade de reprodução.
