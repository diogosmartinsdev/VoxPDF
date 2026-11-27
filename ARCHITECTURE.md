# Arquitetura

React/TypeScript e PDF.js usam a API FastAPI na mesma origem. Arquivos originais e WAV ficam em disco. SQLite em WAL, com chaves estrangeiras e migração Alembic, guarda biblioteca, segmentos, fila e posição.

Upload com limite configurável, SHA-256, assinatura e validação de estrutura. O worker extrai uma página por transação e guarda um cursor de recuperação. Pedidos de áudio do trecho atual precedem a antecipação. O cache identifica o texto, idioma da voz, versão do motor e bytes do modelo e da configuração. Um worker por diretório mantém o modelo CPU em memória e publica WAV por renomeação atômica.

A API publica alterações de documentos via SSE. O cliente consulta tarefas de áudio até estarem prontas. A Fase 1 assume uma biblioteca e uma posição compartilhadas por instalação. A rede exige configuração e autenticação explícitas.

Aceite da Fase 1. Abrir a interface, enviar um PDF textual, visualizar o original, receber o primeiro WAV sem gerar o livro inteiro, avançar entre trechos, pausar e retomar após reinício. Confirmar desduplicação, cache, erros úteis e fila persistente. A aceitação integral do produto segue o documento original.
