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
