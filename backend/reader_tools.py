import hashlib
import re
import wave
from tempfile import TemporaryFile
from typing import Annotated

import pymupdf
from fastapi import HTTPException, Path as RoutePath, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .bible import canonical_book, is_bible_name, read_bible_books, unaccent
from .ocr import ocr_text
from .providers import split_text
from .worker import PDF_LOCK

Digest = Annotated[str, RoutePath(pattern=r"^[a-f0-9]{64}$")]
CollectionId = Annotated[str, RoutePath(pattern=r"^[a-f0-9]{32}$")]


class Bookmark(BaseModel):
    segment: int = Field(gt=0)
    seconds: float = Field(ge=0, le=86400, allow_inf_nan=False)
    voice: str = Field(max_length=100)
    note: str = Field(max_length=500)


class CollectionRequest(BaseModel):
    first_page: int = Field(gt=0)
    last_page: int = Field(gt=0)
    voice: str = Field(max_length=100)
    summary: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


def add_audio(db, connection, rows, voice_id, voice, priority, retry=False):
    keys = []
    for offset, row in enumerate(rows):
        key = hashlib.sha256(f"{voice.fingerprint}\0{row['text']}".encode()).hexdigest()
        connection.exec_driver_sql(
            """INSERT INTO audio_jobs(key,voice,text,priority) VALUES (?,?,?,?)
            ON CONFLICT(key) DO UPDATE SET priority=min(audio_jobs.priority,excluded.priority)""",
            (key, voice_id, row["text"], priority if offset == 0 else max(priority, 1)),
        )
        if retry and (priority > 0 or offset == 0):
            connection.exec_driver_sql(
                "UPDATE audio_jobs SET state='queued',attempts=0,error=NULL WHERE key=? AND state='failed'", (key,),
            )
        if not (db.audio / f"{key}.wav").is_file():
            connection.exec_driver_sql(
                "UPDATE audio_jobs SET state='queued',attempts=0 WHERE key=? AND state='ready'", (key,),
            )
        keys.append(key)
    return keys


def combine_audio(paths):
    output = TemporaryFile()
    try:
        with wave.open(output, "wb") as wav:
            settings = None
            total = 0
            for path in paths:
                with wave.open(str(path), "rb") as source:
                    current = source.getparams()[:3]
                    if settings is None:
                        settings = current
                        wav.setparams((*settings, 0, "NONE", "not compressed"))
                    if current != settings:
                        raise ValueError("Os trechos usam formatos de voz diferentes.")
                    total += source.getnframes() * current[0] * current[1]
                    if total > 2_000_000_000:
                        raise ValueError("O arquivo é muito grande. Escolha um intervalo menor.")
                    while chunk := source.readframes(65536):
                        wav.writeframesraw(chunk)
        output.seek(0)
        return output
    except BaseException:
        output.close()
        raise


def register_reader_routes(app, db, document):
    @app.get("/api/documents/{identifier}/bookmarks")
    def bookmarks(identifier: Digest):
        document(identifier)
        return db().query(
            """SELECT b.id,b.seconds,b.voice,b.note,s.id AS segment,s.page,s.text,s.summary_id
            FROM bookmarks b JOIN segments s ON s.id=b.segment AND s.document=b.document
            WHERE b.document=? ORDER BY b.id DESC""", identifier,
        )

    @app.post("/api/documents/{identifier}/bookmarks", status_code=201)
    def save_bookmark(identifier: Digest, payload: Bookmark):
        document(identifier)
        with db().engine.begin() as connection:
            result = connection.exec_driver_sql(
                """INSERT INTO bookmarks(document,segment,seconds,voice,note)
                SELECT document,id,?,?,? FROM segments WHERE document=? AND id=? RETURNING id""",
                (payload.seconds, payload.voice, payload.note.strip(), identifier, payload.segment),
            ).first()
        if not result:
            raise HTTPException(404, "Trecho não encontrado.")
        return {"id": result[0]}

    @app.delete("/api/documents/{identifier}/bookmarks/{bookmark}", status_code=204)
    def remove_bookmark(identifier: Digest, bookmark: int):
        db().write("DELETE FROM bookmarks WHERE document=? AND id=?", identifier, bookmark)
        return Response(status_code=204)

    @app.get("/api/documents/{identifier}/chapters")
    def chapters(identifier: Digest):
        item = document(identifier)
        with PDF_LOCK:
            path = db().documents / f"{identifier}.pdf"
            if not path.is_file():
                raise HTTPException(404, "PDF não encontrado.")
            with pymupdf.open(path) as pdf:
                entries = [entry for entry in pdf.get_toc() if 1 <= entry[2] <= item["pages"]]
        if not entries:
            return []
        level = min(entry[0] for entry in entries)
        names = {page: title for depth, title, page in entries if depth == level}
        return [{"name": title, "page": page} for page, title in sorted(names.items())]

    @app.get("/api/documents/{identifier}/range-start")
    def range_start(identifier: Digest, first: Annotated[int, Query(ge=1)], last: Annotated[int, Query(ge=1)]):
        document(identifier)
        return db().query(
            """SELECT id,page,text FROM segments WHERE document=? AND summary_id IS NULL
            AND page BETWEEN ? AND ? ORDER BY page,position LIMIT 1""", identifier, first, last,
        )

    @app.get("/api/documents/{identifier}/search")
    def search(identifier: Digest, q: Annotated[str, Query(min_length=2, max_length=150)]):
        item = document(identifier)
        term = " ".join(unaccent(q).split())
        if not term:
            return []
        first, last = 1, item["pages"]
        reference = re.fullmatch(r"(.+?)\s+(\d+)[:.,](\d+)", term)
        explicit = None
        if reference and is_bible_name(f"{item['title']} {item['filename']}"):
            name = canonical_book(reference[1])
            if not name:
                return []
            with PDF_LOCK:
                books = read_bible_books(db().documents / f"{identifier}.pdf")
            for i, book in enumerate(books):
                if book["name"] == name:
                    first = book["page"]
                    last = books[i + 1]["page"] if i + 1 < len(books) else last
                    break
            else:
                return []
            explicit = re.compile(rf"(?<!\d){reference[2]}\s*[:,.]\s*{reference[3]}(?!\d)")
        results = []
        with db().engine.connect() as connection:
            rows = connection.exec_driver_sql(
                """SELECT id,page,text FROM segments WHERE document=? AND summary_id IS NULL
                AND page BETWEEN ? AND ? ORDER BY page,position""", (identifier, first, last),
            ).mappings()
            for row in rows:
                text = unaccent(row["text"])
                if (explicit.search(text) if explicit else term in text):
                    results.append(dict(row))
                    if len(results) >= 50:
                        break
        return results

    @app.post("/api/documents/{identifier}/ocr/{page}")
    def scan_page(identifier: Digest, page: int):
        item = document(identifier)
        if not 1 <= page <= item["extracted"]:
            raise HTTPException(409, "Aguarde a extração inicial desta página.")
        with PDF_LOCK:
            if db().query("SELECT 1 FROM segments WHERE document=? AND page=? LIMIT 1", identifier, page):
                raise HTTPException(409, "Esta página já tem texto.")
            source = db().documents / f"{identifier}.pdf"
            if not source.is_file():
                raise HTTPException(404, "PDF não encontrado.")
            with pymupdf.open(source) as pdf:
                passages = list(split_text(ocr_text(pdf[page - 1])))
            if not passages:
                raise HTTPException(422, "O OCR não encontrou texto nesta página.")
            with db().engine.begin() as connection:
                connection.exec_driver_sql(
                    "INSERT INTO segments(document,page,position,text) VALUES (?,?,?,?)",
                    [(identifier, page, index, text) for index, text in enumerate(passages)],
                )
                connection.exec_driver_sql(
                    "UPDATE documents SET status='ready',error=NULL WHERE id=? AND status='no_text'", (identifier,),
                )
        return {"segments": len(passages)}

    @app.get("/api/documents/{identifier}/audio-collections")
    def collections(identifier: Digest):
        document(identifier)
        return db().query(
            """SELECT c.id,c.label,c.voice,count(*) AS total,
            sum(CASE WHEN a.state='ready' THEN 1 ELSE 0 END) AS ready,
            sum(CASE WHEN a.state='failed' THEN 1 ELSE 0 END) AS failed
            FROM audio_collections c JOIN audio_collection_parts p ON p.collection=c.id
            LEFT JOIN audio_jobs a ON a.key=p.audio_key
            WHERE c.document=? GROUP BY c.id ORDER BY c.rowid DESC""", identifier,
        )

    @app.post("/api/documents/{identifier}/audio-collections", status_code=202)
    def prepare(identifier: Digest, payload: CollectionRequest):
        item = document(identifier)
        voice = app.state.voices.get(payload.voice)
        if not voice or not voice.available:
            raise HTTPException(409, "Escolha uma voz instalada.")
        with db().engine.begin() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
            if payload.summary:
                rows = connection.exec_driver_sql(
                    "SELECT text FROM segments WHERE document=? AND summary_id=? ORDER BY position LIMIT 2001",
                    (identifier, payload.summary),
                ).mappings().all()
                meta = connection.exec_driver_sql(
                    "SELECT first_page,last_page,minutes FROM summaries WHERE id=? AND document=?",
                    (payload.summary, identifier),
                ).mappings().first()
                kind = "Tradução" if meta and meta["minutes"] == 0 else "Resumo"
                label = f"{kind} · páginas {meta['first_page']}–{meta['last_page']}" if meta else kind
            else:
                if not 1 <= payload.first_page <= payload.last_page <= item["pages"]:
                    raise HTTPException(422, "Escolha um intervalo válido.")
                if payload.last_page > item["extracted"]:
                    raise HTTPException(409, "Aguarde a extração das páginas escolhidas.")
                rows = connection.exec_driver_sql(
                    """SELECT text FROM segments WHERE document=? AND summary_id IS NULL
                    AND page BETWEEN ? AND ? ORDER BY page,position LIMIT 2001""",
                    (identifier, payload.first_page, payload.last_page),
                ).mappings().all()
                label = f"Páginas {payload.first_page}–{payload.last_page}"
            if not rows:
                raise HTTPException(422, "Este intervalo não tem texto disponível.")
            if len(rows) > 2000:
                raise HTTPException(422, "Escolha um intervalo menor para este arquivo.")
            keys = add_audio(db(), connection, rows, payload.voice, voice, priority=2, retry=True)
            collection = hashlib.sha256((identifier + ":" + ",".join(keys)).encode()).hexdigest()[:32]
            connection.exec_driver_sql(
                "INSERT OR IGNORE INTO audio_collections(id,document,label,voice) VALUES (?,?,?,?)",
                (collection, identifier, label, payload.voice),
            )
            connection.exec_driver_sql(
                "INSERT OR IGNORE INTO audio_collection_parts(collection,position,audio_key) VALUES (?,?,?)",
                [(collection, index, key) for index, key in enumerate(keys)],
            )
        app.state.worker.wake.set()
        return {"id": collection}

    @app.get("/api/documents/{identifier}/audio-collections/{collection}/download")
    def download(identifier: Digest, collection: CollectionId):
        rows = db().query(
            """SELECT p.audio_key,a.state FROM audio_collections c
            JOIN audio_collection_parts p ON p.collection=c.id LEFT JOIN audio_jobs a ON a.key=p.audio_key
            WHERE c.document=? AND c.id=? ORDER BY p.position""", identifier, collection,
        )
        if not rows:
            raise HTTPException(404, "Áudio não encontrado.")
        if any(row["state"] != "ready" for row in rows):
            raise HTTPException(409, "O áudio ainda está sendo preparado.")
        try:
            output = combine_audio(db().audio / (row["audio_key"] + ".wav") for row in rows)
        except (ValueError, OSError, EOFError, wave.Error) as error:
            raise HTTPException(409, "Não foi possível montar o WAV. Prepare o áudio novamente ou escolha menos páginas.") from error

        def data():
            with output:
                while chunk := output.read(256 * 1024):
                    yield chunk

        size = output.seek(0, 2)
        output.seek(0)
        return StreamingResponse(data(), media_type="audio/wav", headers={
            "Content-Disposition": f'attachment; filename="VoxPDF-{collection[:8]}.wav"',
            "Content-Length": str(size),
        })
