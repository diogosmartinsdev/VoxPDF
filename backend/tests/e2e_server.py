from pathlib import Path
from shutil import copy2
from tempfile import TemporaryDirectory

import uvicorn

from backend.main import create_app
from backend.providers import Piper
from backend.storage import Storage

if __name__ == "__main__":
    installed = Piper(Storage().models)
    if not installed.available:
        raise SystemExit("Instale a voz Faber antes do teste Playwright.")
    with TemporaryDirectory() as directory:
        storage = Storage(Path(directory))
        for source in (installed.model, installed.config):
            copy2(source, storage.models / source.name)
        uvicorn.run(create_app(storage.root), host="127.0.0.1", port=8091, timeout_graceful_shutdown=2)
