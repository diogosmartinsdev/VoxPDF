import asyncio
import base64
import hashlib
import hmac
import json
import mimetypes
import os
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Thread
from typing import Annotated
from unicodedata import normalize
from uuid import uuid4

import pymupdf
from fastapi import FastAPI, HTTPException, Path as RoutePath, Query, Request, Response
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from filelock import FileLock
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .providers import Piper, VOICE, kokoro_voices
from .storage import ROOT, Storage
from .worker import PDF_LOCK, Worker

Digest = Annotated[str, RoutePath(pattern=r"^[a-f0-9]{64}$")]
WRITES = {"POST", "PUT", "PATCH", "DELETE"}


class Listen(BaseModel):
    voice: str = VOICE
    ahead: int = Field(default=2, ge=0, le=8)
    retry: bool = False


class Progress(BaseModel):
    segment: int = Field(gt=0)
    voice: str = VOICE
    seconds: float = Field(ge=0, le=86400, allow_inf_nan=False)


class CategoryName(BaseModel):
    name: str = Field(max_length=80)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value):
        name = normalize("NFC", " ".join(value.split()))
        if not name:
            raise ValueError("Digite um nome para a categoria.")
        return name


class DocumentCategory(BaseModel):
    category_id: int | None = Field(ge=1)


def inspect_pdf(path):
    with PDF_LOCK, pymupdf.open(path, filetype="pdf") as pdf:
        if not pdf.is_pdf or pdf.needs_pass or pdf.page_count < 1:
            raise ValueError("PDF inválido, vazio ou protegido por senha.")
        return pdf.page_count, pdf.metadata or {}


def create_app(directory=None, voices=None, frontend=None):
    max_bytes = int(os.getenv("VOXPDF_MAX_UPLOAD_MB", "150")) * 1024 * 1024
    hosts = os.getenv("VOXPDF_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]").split(",")
    credential = os.getenv("VOXPDF_AUTH", "")
    if any(host not in {"localhost", "127.0.0.1", "[::1]"} for host in hosts):
        if "*" in "".join(hosts) or ":" not in credential or len(credential.split(":", 1)[1]) < 12:
            raise RuntimeError("Hosts de rede exigem lista explícita e autenticação.")

    @asynccontextmanager
    async def lifespan(app):
        db = Storage(directory)
        with FileLock(str(db.root / "worker.lock"), timeout=0):
            db.migrate()
            db.recover_deleted_files()
            app.state.db = db
            app.state.voices = voices if voices is not None else {
                **kokoro_voices(db.models), VOICE: Piper(db.models),
            }
            worker = Worker(db, app.state.voices)
            app.state.worker = worker
            worker.recover()
            thread = Thread(target=worker.run, name="voxpdf-worker")
            thread.start()
            try:
                yield
            finally:
                worker.stop.set()
                worker.wake.set()
                thread.join()
                db.engine.dispose()

    app = FastAPI(title="VoxPDF", lifespan=lifespan, swagger_ui_parameters={"tryItOutEnabled": True})
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)

    @app.middleware("http")
    async def protect(request: Request, call_next):
        if credential:
            expected = "Basic " + base64.b64encode(credential.encode()).decode()
            supplied = request.headers.get("authorization", "").encode()
            if not hmac.compare_digest(supplied, expected.encode()):
                return Response(status_code=401, headers={"WWW-Authenticate": 'Basic realm="VoxPDF"'})
        if request.method in WRITES:
            origin = request.headers.get("origin")
            if origin and origin != f"{request.url.scheme}://{request.headers.get('host')}":
                return Response(status_code=403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "private, no-store"
        return response

    def db():
        return app.state.db

    def document(identifier):
        rows = db().query("SELECT * FROM documents WHERE id=?", identifier)
        if not rows:
            raise HTTPException(404, "Documento não encontrado.")
        return rows[0]

    @app.get("/api/health")
    def health():
        return {"status": "ok", "worker": not app.state.worker.stop.is_set()}

    @app.get("/api/voices")
    def list_voices():
        return [{"id": key, "name": voice.name, "language": voice.language, "available": voice.available}
                for key, voice in app.state.voices.items()]

    @app.get("/api/documents")
    def library():
        return db().query("SELECT * FROM documents ORDER BY created DESC, rowid DESC")

    @app.get("/api/categories")
    def categories():
        return db().query("SELECT id,name FROM categories ORDER BY name_key")

    @app.post("/api/categories", status_code=201)
    def create_category(payload: CategoryName):
        try:
            with db().engine.begin() as connection:
                row = connection.exec_driver_sql(
                    "INSERT INTO categories(name,name_key) VALUES (?,?) RETURNING id,name",
                    (payload.name, payload.name.casefold()),
                ).mappings().one()
        except IntegrityError:
            raise HTTPException(409, "Já existe uma categoria com esse nome.") from None
        return dict(row)

    @app.put("/api/categories/{category_id}")
    def rename_category(category_id: int, payload: CategoryName):
        try:
            with db().engine.begin() as connection:
                row = connection.exec_driver_sql(
                    "UPDATE categories SET name=?,name_key=? WHERE id=? RETURNING id,name",
                    (payload.name, payload.name.casefold(), category_id),
                ).mappings().first()
        except IntegrityError:
            raise HTTPException(409, "Já existe uma categoria com esse nome.") from None
        if row is None:
            raise HTTPException(404, "Categoria não encontrada.")
        return dict(row)

    @app.delete("/api/categories/{category_id}", status_code=204)
    def delete_category(category_id: int):
        with db().engine.begin() as connection:
            result = connection.exec_driver_sql("DELETE FROM categories WHERE id=?", (category_id,))
            if not result.rowcount:
                raise HTTPException(404, "Categoria não encontrada.")
        return Response(status_code=204)

    @app.put("/api/documents/{identifier}/category", status_code=204)
    def set_category(identifier: Digest, payload: DocumentCategory):
        try:
            with db().engine.begin() as connection:
                result = connection.exec_driver_sql(
                    "UPDATE documents SET category_id=? WHERE id=?", (payload.category_id, identifier),
                )
                if not result.rowcount:
                    raise HTTPException(404, "Documento não encontrado.")
        except IntegrityError:
            raise HTTPException(404, "Categoria não encontrada.") from None
        return Response(status_code=204)

    @app.delete("/api/documents/{identifier}", status_code=204)
    def delete_document(identifier: Digest):
        try:
            with PDF_LOCK:
                removed = db().remove_document(identifier)
        except PermissionError:
            raise HTTPException(409, "O arquivo ainda está em uso. Feche outras abas do leitor e tente novamente.") from None
        if not removed:
            raise HTTPException(404, "Documento não encontrado.")
        return Response(status_code=204)

    @app.get("/api/events")
    async def events(request: Request):
        async def stream():
            previous = None
            for _ in range(120):
                if await request.is_disconnected():
                    return
                current = await run_in_threadpool(
                    db().query, "SELECT id, extracted, status, category_id FROM documents ORDER BY id"
                )
                if current != previous:
                    yield "event: documents\ndata: " + json.dumps(current) + "\n\n"
                    previous = current
                else:
                    yield ": ativo\n\n"
                await asyncio.sleep(1)

        return StreamingResponse(stream(), media_type="text/event-stream")

    @app.post("/api/documents", status_code=201)
    async def upload(request: Request, filename: str, category_id: Annotated[int | None, Query(ge=1)] = None):
        filename = filename.replace("\\", "/").rsplit("/", 1)[-1][:255]
        if not filename.lower().endswith(".pdf") or request.headers.get("content-type") != "application/pdf":
            raise HTTPException(415, "Envie um arquivo PDF.")
        declared = request.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > max_bytes:
            raise HTTPException(413, "O arquivo excede o limite configurado.")
        root = db().documents
        temporary = root / f"{uuid4().hex}.part"
        digest = hashlib.sha256()
        size = 0
        signature = bytearray()
        try:
            with temporary.open("wb") as target:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > max_bytes:
                        raise HTTPException(413, "O arquivo excede o limite configurado.")
                    signature.extend(chunk[:max(0, 5 - len(signature))])
                    if len(signature) == 5 and signature != b"%PDF-":
                        raise HTTPException(422, "Assinatura PDF inválida.")
                    digest.update(chunk)
                    target.write(chunk)
            if len(signature) != 5:
                raise HTTPException(422, "Arquivo PDF vazio ou incompleto.")
            identifier = digest.hexdigest()
            try:
                pages, metadata = await run_in_threadpool(inspect_pdf, temporary)
            except (ValueError, RuntimeError):
                raise HTTPException(422, "PDF inválido, vazio ou protegido por senha.") from None
            destination = root / f"{identifier}.pdf"
            with db().engine.begin() as connection:
                connection.exec_driver_sql("BEGIN IMMEDIATE")
                if category_id is not None and not connection.exec_driver_sql(
                    "SELECT 1 FROM categories WHERE id=?", (category_id,),
                ).first():
                    raise HTTPException(404, "A categoria selecionada não existe mais.")
                inserted = connection.exec_driver_sql(
                    """INSERT INTO documents(id,filename,title,author,pages,category_id)
                    VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING""",
                    (identifier, filename, (metadata.get("title") or filename[:-4])[:512],
                     (metadata.get("author") or "")[:512], pages, category_id),
                )
                if inserted.rowcount or not destination.exists():
                    temporary.replace(destination)
            app.state.worker.wake.set()
            return document(identifier)
        finally:
            temporary.unlink(missing_ok=True)

    @app.get("/api/documents/{identifier}/file")
    def pdf_file(identifier: Digest):
        document(identifier)
        return FileResponse(db().documents / f"{identifier}.pdf", media_type="application/pdf",
                            headers={"Content-Security-Policy": "sandbox"})

    @app.get("/api/documents/{identifier}/segments")
    def segments(identifier: Digest, page: int | None = None, after: int = 0):
        document(identifier)
        if page is not None:
            return db().query(
                "SELECT id,page,text FROM segments WHERE document=? AND page=? ORDER BY position",
                identifier, page,
            )
        return db().query(
            "SELECT id,page,text FROM segments WHERE document=? AND id>? ORDER BY id LIMIT 100",
            identifier, after,
        )

    @app.post("/api/documents/{identifier}/listen/{segment}")
    def listen(identifier: Digest, segment: int, options: Listen):
        voice = app.state.voices.get(options.voice)
        if not voice or not voice.available:
            raise HTTPException(409, "Instale uma voz disponível para gerar áudio.")
        fingerprint = voice.fingerprint
        keys = []
        with db().engine.begin() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
            rows = connection.exec_driver_sql(
                "SELECT id,text FROM segments WHERE document=? AND id>=? ORDER BY id LIMIT ?",
                (identifier, segment, options.ahead + 1),
            ).mappings().all()
            if not rows or rows[0]["id"] != segment:
                raise HTTPException(404, "Trecho não encontrado.")
            for index, row in enumerate(rows):
                key = hashlib.sha256(f"{fingerprint}\0{row['text']}".encode()).hexdigest()
                connection.exec_driver_sql(
                    """INSERT INTO audio_jobs(key,voice,text,priority) VALUES (?,?,?,?)
                    ON CONFLICT(key) DO UPDATE SET priority=min(audio_jobs.priority,excluded.priority)""",
                    (key, options.voice, row["text"], 0 if index == 0 else 1),
                )
                keys.append(key)
            if options.retry:
                connection.exec_driver_sql(
                    "UPDATE audio_jobs SET state='queued', attempts=0,error=NULL WHERE key=? AND state='failed'",
                    (keys[0],),
                )
            for key in keys:
                if not (db().audio / f"{key}.wav").is_file():
                    connection.exec_driver_sql(
                        "UPDATE audio_jobs SET state='queued',attempts=0 WHERE key=? AND state='ready'",
                        (key,),
                    )
        app.state.worker.wake.set()
        return {"key": keys[0], "prefetched": len(keys) - 1}

    @app.get("/api/audio/{key}")
    def audio_status(key: Digest):
        rows = db().query("SELECT state,error FROM audio_jobs WHERE key=?", key)
        if not rows:
            raise HTTPException(404, "Áudio não encontrado.")
        return rows[0]

    @app.get("/api/audio/{key}/file")
    def audio_file(key: Digest):
        path = db().audio / f"{key}.wav"
        if audio_status(key)["state"] != "ready" or not path.is_file():
            raise HTTPException(404, "Áudio indisponível.")
        return FileResponse(path, media_type="audio/wav")

    @app.get("/api/documents/{identifier}/progress")
    def get_progress(identifier: Digest):
        document(identifier)
        rows = db().query("SELECT segment,voice,seconds FROM progress WHERE document=?", identifier)
        return rows[0] if rows else None

    @app.put("/api/documents/{identifier}/progress", status_code=204)
    def save_progress(identifier: Digest, progress: Progress):
        if progress.voice not in app.state.voices:
            raise HTTPException(422, "Trecho ou voz inválidos.")
        with db().engine.begin() as connection:
            result = connection.exec_driver_sql(
                """INSERT INTO progress(document,segment,voice,seconds)
                SELECT document,id,?,? FROM segments WHERE id=? AND document=?
                ON CONFLICT(document) DO UPDATE SET segment=excluded.segment,
                voice=excluded.voice,seconds=excluded.seconds""",
                (progress.voice, progress.seconds, progress.segment, identifier),
            )
            if not result.rowcount:
                raise HTTPException(422, "Trecho ou voz inválidos.")
        return Response(status_code=204)

    dist = Path(frontend or ROOT / "frontend" / "dist")
    if dist.is_dir():
        mimetypes.add_type("text/javascript", ".mjs")
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return app


app = create_app()
