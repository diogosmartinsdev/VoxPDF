import hashlib
import importlib.metadata
import importlib.util
import re
import shutil
import wave
from functools import cached_property
from pathlib import Path
from typing import Protocol
from urllib.request import urlopen

VOICE = "pt_BR-faber-medium"
REVISION = "2f358b6"
KOKORO_RELEASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/"
KOKORO_ASSETS = {
    "kokoro-v1.0.onnx": "beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}
KOKORO_PROFILES = {"pf_dora": "Dora", "pm_alex": "Alex", "pm_santa": "Santa"}


class SpeechProvider(Protocol):
    name: str
    language: str
    available: bool
    fingerprint: str

    def synthesize(self, text: str, destination: Path) -> None: ...


class Piper:
    name = "Faber"
    language = "pt-BR"

    def __init__(self, models):
        self.model = models / f"{VOICE}.onnx"
        self.config = self.model.with_suffix(".onnx.json")

    @property
    def available(self):
        return self.model.is_file() and self.config.is_file()

    @cached_property
    def fingerprint(self):
        hashes = []
        for path in (self.model, self.config):
            with path.open("rb") as source:
                hashes.append(hashlib.file_digest(source, "sha256").hexdigest())
        return ":".join([VOICE, self.language, importlib.metadata.version("piper-tts"), *hashes])

    @cached_property
    def voice(self):
        from piper import PiperVoice

        return PiperVoice.load(self.model)

    def synthesize(self, text, destination):
        with wave.open(str(destination), "wb") as audio:
            self.voice.synthesize_wav(text, audio)


def download_faber(models):
    provider = Piper(models)
    base = f"https://huggingface.co/rhasspy/piper-voices/resolve/{REVISION}/pt/pt_BR/faber/medium/"
    for path in (provider.model, provider.config):
        download_asset(base, path)


def sha256(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def download_asset(base, path, expected=None):
    if path.is_file() and (expected is None or sha256(path) == expected):
        return
    temporary = path.with_suffix(path.suffix + ".part")
    try:
        print(f"Baixando {path.name}…", flush=True)
        with urlopen(base + path.name, timeout=60) as source, temporary.open("wb") as target:
            shutil.copyfileobj(source, target)
        if expected and sha256(temporary) != expected:
            raise RuntimeError(f"A soma SHA-256 de {path.name} não confere.")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


class KokoroEngine:
    def __init__(self, models):
        self.model = models / "kokoro-v1.0.onnx"
        self.styles = models / "voices-v1.0.bin"

    @property
    def available(self):
        return (self.model.is_file() and self.styles.is_file()
                and importlib.util.find_spec("kokoro_onnx") is not None)

    @cached_property
    def fingerprint(self):
        versions = [importlib.metadata.version(name) for name in
                    ("kokoro-onnx", "onnxruntime", "phonemizer", "espeakng-loader")]
        return ":".join([*versions, sha256(self.model), sha256(self.styles)])

    @cached_property
    def model_session(self):
        from kokoro_onnx import Kokoro
        from onnxruntime import InferenceSession

        session = InferenceSession(str(self.model), providers=["CPUExecutionProvider"])
        return Kokoro.from_session(session, str(self.styles))


class KokoroVoice:
    language = "pt-BR"
    pace = 0.95
    sentence_pause = 0.34
    clause_pause = 0.13

    def __init__(self, engine, profile):
        self.engine = engine
        self.profile = profile
        self.name = f"{KOKORO_PROFILES[profile]} (Kokoro)"

    @property
    def available(self):
        return self.engine.available

    @property
    def fingerprint(self):
        return (f"kokoro:{self.profile}:{self.language}:{self.pace}:{self.sentence_pause}:"
                f"{self.clause_pause}:continuous:{self.engine.fingerprint}")

    def synthesize(self, text, destination):
        import numpy as np

        samples, sample_rate = self.engine.model_session.create(
            text, voice=self.profile, lang="pt-br", speed=self.pace,
            sentence_pause=self.sentence_pause, clause_pause=self.clause_pause, continuous=True,
        )
        if not samples.size or not np.isfinite(samples).all() or not np.any(samples):
            raise RuntimeError("Kokoro não produziu áudio de voz válido.")
        pcm = np.rint(np.clip(samples, -1, 1) * 32767).astype("<i2")
        with wave.open(str(destination), "wb") as audio:
            audio.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
            audio.writeframes(pcm.tobytes())


def kokoro_voices(models):
    engine = KokoroEngine(models)
    return {f"kokoro-{profile}": KokoroVoice(engine, profile) for profile in KOKORO_PROFILES}


def download_kokoro(models):
    for filename, expected in KOKORO_ASSETS.items():
        download_asset(KOKORO_RELEASE, models / filename, expected)


def split_text(text, limit=420):
    text = re.sub(r"(?<=\w)-\n(?=\w)", "", text)
    for paragraph in re.split(r"\n\s*\n", text):
        remaining = " ".join(paragraph.split())
        while len(remaining) > limit:
            sentence = list(re.finditer(r"[.!?…](?=\s)", remaining[:limit]))
            boundary = sentence[-1].end() if sentence else remaining.rfind(" ", 0, limit)
            boundary = boundary if boundary > 0 else limit
            yield remaining[:boundary].strip()
            remaining = remaining[boundary:].lstrip()
        if remaining:
            yield remaining
