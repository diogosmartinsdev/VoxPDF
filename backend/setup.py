import argparse
import tempfile
import wave
from pathlib import Path

from filelock import FileLock

from .providers import Piper, download_faber, download_kokoro, kokoro_voices
from .storage import Storage


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", action="store_true")
    parser.add_argument("--natural-voices", action="store_true")
    options = parser.parse_args()
    storage = Storage()
    with FileLock(str(storage.root / "worker.lock"), timeout=0):
        storage.migrate()
        voices = []
        if options.voice:
            download_faber(storage.models)
            voices.append(Piper(storage.models))
        if options.natural_voices:
            download_kokoro(storage.models)
            voices.extend(kokoro_voices(storage.models).values())
        if voices:
            with tempfile.TemporaryDirectory(dir=storage.root) as directory:
                output = Path(directory) / "diagnostico.wav"
                for voice in voices:
                    voice.synthesize(
                        "A leitura começa com uma pausa. Depois, a história segue com calma.", output,
                    )
                    with wave.open(str(output)) as audio:
                        if not any(audio.readframes(audio.getnframes())):
                            raise RuntimeError(f"{voice.name} produziu um WAV sem áudio.")
                    print(f"Voz {voice.name} validada em CPU.", flush=True)


if __name__ == "__main__":
    main()
