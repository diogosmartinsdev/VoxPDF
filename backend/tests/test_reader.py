import time
import wave
from urllib.parse import quote

import pymupdf
import pytest
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.providers import Piper, VOICE, kokoro_voices, split_text
from backend.storage import Storage


class FixtureVoice:
    name = "Voz de teste"
    language = "pt-BR"
    available = True
    fingerprint = "fixture"

    def __init__(self):
        self.calls = []

    def synthesize(self, text, destination):
        self.calls.append(text)
        with wave.open(str(destination), "wb") as output:
            output.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
            output.writeframes(b"\x00\x00" * 800)


def sample(*texts):
    with pymupdf.open() as pdf:
        for text in texts:
            page = pdf.new_page()
            if text:
                page.insert_text((72, 72), text)
        return pdf.tobytes()


def post(client, content, filename="livro.pdf"):
    return client.post(f"/api/documents?filename={quote(filename)}", content=content,
                       headers={"Content-Type": "application/pdf"})


def until(read, condition):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        result = read()
        if condition(result):
            return result
        time.sleep(0.03)
    pytest.fail("O worker não atingiu o estado esperado.")


def test_pipeline_cache_and_restart(tmp_path):
    voice = FixtureVoice()
    app = create_app(tmp_path, {VOICE: voice})
    with TestClient(app, base_url="http://localhost") as client:
        content = sample("Primeiro trecho para ler.", "Segundo trecho para antecipar.")
        upload = post(client, content)
        assert upload.status_code == 201
        identifier = upload.json()["id"]
        assert post(client, content, "mesmo.pdf").json()["id"] == identifier
        base = f"/api/documents/{identifier}"
        assert client.get(base + "/file", headers={"Range": "bytes=0-4"}).content == b"%PDF-"
        segments = until(lambda: client.get(base + "/segments").json(), lambda rows: len(rows) == 2)
        assert [row["page"] for row in segments] == [1, 2]
        segment = segments[0]["id"]
        path = base + f"/listen/{segment}"
        queued = client.post(path, json={"ahead": 1}).json()
        assert queued["prefetched"] == 1
        until(lambda: client.get("/api/audio/" + queued["key"]).json(), lambda job: job["state"] == "ready")
        assert client.get("/api/audio/" + queued["key"] + "/file").content.startswith(b"RIFF")
        until(lambda: voice.calls, lambda calls: len(calls) == 2)
        assert client.post(path, json={}).json()["key"] == queued["key"]
        assert client.put(base + "/progress", json={"segment": segment, "seconds": 0.05}).status_code == 204
    with TestClient(create_app(tmp_path, {VOICE: voice}), base_url="http://localhost") as client:
        assert len(client.get("/api/documents").json()) == 1
        assert client.get(base + "/progress").json()["seconds"] == 0.05
        assert client.post(path, json={}).json()["key"] == queued["key"]
        assert client.get("/api/audio/" + queued["key"]).json()["state"] == "ready"
    assert len(voice.calls) == 2


def test_invalid_scanned_and_origin(tmp_path, monkeypatch):
    monkeypatch.setenv("VOXPDF_MAX_UPLOAD_MB", "1")
    with TestClient(create_app(tmp_path), base_url="http://localhost") as client:
        assert post(client, b"not a pdf").status_code == 422
        assert post(client, b"%PDF- invalid").status_code == 422
        assert post(client, b"large" * 300_000).status_code == 413
        assert post(client, sample("Texto"), "texto.txt").status_code == 415
        assert client.post("/api/documents", headers={"Origin": "https://exemplo.org"}).status_code == 403
        assert client.get("/api/health", headers={"Host": "exemplo.org"}).status_code == 400
        assert post(client, sample("")).status_code == 201
        until(lambda: client.get("/api/documents").json(), lambda docs: docs[0]["status"] == "no_text")


def test_recovers_running_job(tmp_path):
    voice = FixtureVoice()
    storage = Storage(tmp_path)
    storage.migrate()
    key = "a" * 64
    storage.write("INSERT INTO audio_jobs(key,voice,text,priority,state) VALUES (?,?,?,0,'running')",
                  key, VOICE, "Recuperação")
    with TestClient(create_app(tmp_path, {VOICE: voice}), base_url="http://localhost") as client:
        until(lambda: client.get("/api/audio/" + key).json(), lambda job: job["state"] == "ready")
    storage.engine.dispose()


def test_pdf_worker_is_served_as_javascript(tmp_path):
    frontend = tmp_path / "dist"
    frontend.mkdir()
    (frontend / "pdf.worker.mjs").write_text("export {};", encoding="utf-8")
    with TestClient(create_app(tmp_path / "data", frontend=frontend), base_url="http://localhost") as client:
        worker = client.get("/pdf.worker.mjs")
        assert worker.status_code == 200
        assert worker.headers["content-type"].startswith("text/javascript")


def test_categories_and_document_membership(tmp_path):
    with TestClient(create_app(tmp_path), base_url="http://localhost") as client:
        identifier = post(client, sample("Um trecho para categorizar.")).json()["id"]
        created = client.post("/api/categories", json={"name": "  Ficção  "})
        assert created.status_code == 201
        category = created.json()
        assert category["name"] == "Ficção"
        assert client.post("/api/categories", json={"name": "FICÇÃO"}).status_code == 409
        assert client.get("/api/categories").json() == [category]
        assignment = f"/api/documents/{identifier}/category"
        assert client.put(assignment, json={"category_id": category["id"]}).status_code == 204
        assert client.get("/api/documents").json()[0]["category_id"] == category["id"]
        route = f"/api/categories/{category['id']}"
        assert client.put(route, json={"name": "Romances"}).json()["name"] == "Romances"
    with TestClient(create_app(tmp_path), base_url="http://localhost") as client:
        assert client.get("/api/categories").json()[0]["name"] == "Romances"
        assert client.delete(route).status_code == 204
        assert client.put(assignment, json={"category_id": category["id"]}).status_code == 404
        assert client.get("/api/documents").json()[0]["category_id"] is None
        assert client.get(f"/api/documents/{identifier}/file").content.startswith(b"%PDF-")


def test_upload_uses_chosen_category_without_moving_duplicates(tmp_path):
    with TestClient(create_app(tmp_path), base_url="http://localhost") as client:
        chosen = client.post("/api/categories", json={"name": "Ensaios"}).json()["id"]
        other = client.post("/api/categories", json={"name": "Romances"}).json()["id"]
        pdf = sample("Este texto começa na categoria escolhida.")
        upload = "/api/documents?filename=livro.pdf&category_id="
        headers = {"Content-Type": "application/pdf"}
        rejected = client.post(upload + str(other + 1), content=pdf, headers=headers)
        assert rejected.status_code == 404
        assert client.get("/api/documents").json() == []
        first = client.post(upload + str(chosen), content=pdf, headers=headers)
        assert first.status_code == 201
        assert first.json()["category_id"] == chosen
        duplicate = client.post(upload + str(other), content=pdf, headers=headers)
        assert duplicate.json()["id"] == first.json()["id"]
        assert duplicate.json()["category_id"] == chosen
        assert len(client.get("/api/documents").json()) == 1


def test_delete_document_preserves_shared_audio_and_allows_reupload(tmp_path):
    voice = FixtureVoice()
    app = create_app(tmp_path, {VOICE: voice})
    with TestClient(app, base_url="http://localhost") as client:
        shared = "Um trecho usado em dois documentos."
        original = sample(shared, "Trecho exclusivo.")
        first = post(client, original).json()["id"]
        second = post(client, sample(shared)).json()["id"]
        base = f"/api/documents/{first}"
        segments = until(lambda: client.get(base + "/segments").json(), lambda rows: len(rows) == 2)
        until(lambda: client.get(f"/api/documents/{second}/segments").json(), bool)
        assert client.put(base + "/progress", json={"segment": segments[0]["id"], "seconds": 0.05}).status_code == 204
        keys = []
        for segment in segments:
            job = client.post(base + f"/listen/{segment['id']}", json={"ahead": 0}).json()
            key = job["key"]
            until(lambda: client.get("/api/audio/" + key).json(), lambda audio: audio["state"] == "ready")
            keys.append(key)
        shared_audio, exclusive_audio = [tmp_path / "audio" / f"{key}.wav" for key in keys]
        assert client.delete(base).status_code == 204
        assert client.get(base + "/file").status_code == 404
        assert client.get(base + "/segments").status_code == 404
        assert not (tmp_path / "documents" / f"{first}.pdf").exists()
        assert shared_audio.exists()
        assert not exclusive_audio.exists()
        assert client.get("/api/audio/" + keys[1]).status_code == 404
        assert client.get(f"/api/documents/{second}/file").status_code == 200
        assert client.delete(base).status_code == 404
        assert post(client, original).json()["id"] == first
        assert client.get(base + "/progress").json() is None


def test_split():
    text = "Narra-\nção.\n\n" + "texto " * 150
    parts = list(split_text(text, 100))
    assert parts[0] == "Narração."
    assert all(0 < len(part) <= 100 for part in parts)
    assert " ".join(parts[1:]).split() == ["texto"] * 150


def test_real_voice(tmp_path):
    voice = Piper(Storage().models)
    if not voice.available:
        pytest.skip("Instale a voz Faber para executar a síntese real.")
    output = tmp_path / "speech.wav"
    voice.synthesize("Esta é uma narração de teste do VoxPDF.", output)
    with wave.open(str(output)) as audio:
        assert audio.getframerate() == 22050
        assert any(audio.readframes(audio.getnframes()))


def test_real_kokoro_voices(tmp_path):
    voices = list(kokoro_voices(Storage().models).values())
    if not voices[0].available:
        pytest.skip("Instale as vozes Kokoro para executar a síntese real.")
    assert len({voice.fingerprint for voice in voices}) == len(voices)
    for index, voice in enumerate(voices):
        output = tmp_path / f"kokoro-{index}.wav"
        voice.synthesize("Olá! A nossa leitura começa aqui, com calma e clareza.", output)
        with wave.open(str(output)) as audio:
            assert audio.getframerate() == 24000
            assert any(audio.readframes(audio.getnframes()))
