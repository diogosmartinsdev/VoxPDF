# Fase 0 · compatibilidade

O terminal disponível reportou Windows 11 26H2 (build 26300), Python 3.13.17 x64, Node 22.23.1, npm 11.4.2 e NVIDIA GeForce MX550 de 2.048 MiB (7.5), driver 610.60. O driver reporta CUDA UMD 13.3. PyTorch não estava instalado. NVCC, FFmpeg, Tesseract e Ollama estavam fora do PATH. A consulta CIM de vídeo ficou bloqueada. A RTX 5060 não estava disponível neste ambiente.

- A RTX 5060 é Blackwell, capacidade 12.0 (`sm_120`). Use uma wheel Windows publicada com suporte ao Blackwell, como a série PyTorch 2.7 com CUDA 12.8, ou uma versão posterior compatível com o modelo. Confirme driver, Python e versões pareadas de torch e torchaudio. A versão CUDA do driver não comprova a compatibilidade da wheel. [NVIDIA](https://developer.nvidia.com/cuda/gpus) · [PyTorch](https://pytorch.org/get-started/previous-versions/)
- Piper 1.5 e Faber médio pt-BR foram selecionados para o MVP. Usam ONNX em CPU e dispensam PyTorch. Há wheel Windows x64 ABI estável. [Wheel](https://pypi.org/project/piper-tts/1.5.0/) · [Voz](https://huggingface.co/rhasspy/piper-voices/blob/2f358b6/pt/pt_BR/faber/medium/MODEL_CARD)
- Kokoro-ONNX 0.6.1 é opcional e usa CPU. Usa o Kokoro 82M v1.0 em precisão completa, fonemização pt-BR, três perfis e síntese contínua. O instalador verifica o SHA-256 oficial dos pesos e executa um teste de síntese por perfil. [Vozes](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md) · [Distribuição ONNX](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1)
- Chatterbox pt-BR e XTTS v2 ficam para clonagem após teste de dependências, amostras autorizadas, VRAM e licença. XTTS tem licença própria para os pesos. [Chatterbox](https://github.com/resemble-ai/chatterbox) · [XTTS](https://huggingface.co/coqui/XTTS-v2)
- Tradução especializada e Ollama ficam para a Fase 2. Whisper/Faster Whisper serão avaliados para validar amostras. Nenhum destes modelos é instalado pelo MVP.

Em um ambiente que já tenha PyTorch, execute `python scripts/diagnose.py` para verificar arquitetura, alocação, operação CUDA e sincronização. Rode também a inferência do modelo escolhido antes de declarar suporte à RTX 5060.
