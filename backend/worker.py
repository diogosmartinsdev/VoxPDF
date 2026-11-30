import logging
import os
from pathlib import Path
from threading import Event, Lock

import pymupdf
from fastapi import HTTPException

from .ocr import ocr_text

from .providers import split_text

logger = logging.getLogger(__name__)
PDF_LOCK = Lock()


class Worker:
    def __init__(self, storage, voices):
        self.db = storage
        self.voices = voices
        self.stop = Event()
        self.wake = Event()
        self.auto_ocr = os.getenv("VOXPDF_AUTO_OCR") == "1"

    def recover(self):
        self.db.write("UPDATE audio_jobs SET state='queued' WHERE state='running'")

    def extract_page(self, document):
        identifier, index = document["id"], document["extracted"]
        with pymupdf.open(self.db.documents / f"{identifier}.pdf") as pdf:
            page = pdf[index]
            text = page.get_text("text", sort=True)
            if self.auto_ocr and not text.strip():
                try:
                    text = ocr_text(page)
                except HTTPException as error:
                    logger.warning("%s O OCR automático foi desativado até reiniciar o VoxPDF.", error.detail)
                    self.auto_ocr = False
        chunks = list(split_text(text))
        with self.db.engine.begin() as connection:
            for position, chunk in enumerate(chunks):
                connection.exec_driver_sql(
                    "INSERT INTO segments(document,page,position,text) VALUES (?,?,?,?)",
                    (identifier, index + 1, position, chunk),
                )
            final = index + 1 == document["pages"]
            status, error = "extracting", None
            if final:
                found = connection.exec_driver_sql(
                    "SELECT 1 FROM segments WHERE document=? LIMIT 1", (identifier,)
                ).first()
                status = "ready" if found else "no_text"
                error = None if found else "PDF sem texto extraível. Pode precisar de OCR."
            connection.exec_driver_sql(
                "UPDATE documents SET extracted=?, status=?, error=? WHERE id=?",
                (index + 1, status, error, identifier),
            )

    def render(self, job):
        key = job["key"]
        output = self.db.audio / f"{key}.wav"
        temporary = Path(str(output) + ".part")
        with self.db.engine.begin() as connection:
            claim = connection.exec_driver_sql(
                "UPDATE audio_jobs SET state='running' WHERE key=? AND state='queued'", (key,),
            )
            if not claim.rowcount:
                return
        try:
            if not output.is_file():
                self.voices[job["voice"]].synthesize(job["text"], temporary)
            with self.db.engine.begin() as connection:
                published = connection.exec_driver_sql(
                    "UPDATE audio_jobs SET state='ready', error=NULL WHERE key=? AND state='running'", (key,),
                )
                if published.rowcount and temporary.is_file():
                    temporary.replace(output)
        except Exception:
            logger.exception("Falha de síntese para %s", key)
            state = "queued" if job["attempts"] < 2 else "failed"
            self.db.write(
                "UPDATE audio_jobs SET state=?, attempts=attempts+1, error=? WHERE key=? AND state='running'",
                state, "Falha ao gerar áudio. Verifique a instalação da voz.", key,
            )
        finally:
            temporary.unlink(missing_ok=True)

    def run(self):
        while not self.stop.is_set():
            try:
                jobs = self.db.query(
                    "SELECT * FROM audio_jobs WHERE state='queued' ORDER BY priority, rowid LIMIT 1"
                )
                documents = self.db.query(
                    "SELECT * FROM documents WHERE status IN ('queued','extracting') ORDER BY created LIMIT 1"
                )
                if jobs and (jobs[0]["priority"] == 0 or not documents):
                    self.render(jobs[0])
                elif documents:
                    document = documents[0]
                    with PDF_LOCK:
                        if self.db.query("SELECT 1 FROM documents WHERE id=?", document["id"]):
                            try:
                                self.extract_page(document)
                            except Exception:
                                logger.exception("Falha de extração para %s", document["id"])
                                self.db.write(
                                    "UPDATE documents SET status='failed',error=? WHERE id=?",
                                    "Não foi possível extrair uma página do PDF.", document["id"],
                                )
                else:
                    self.wake.wait(0.4)
                    self.wake.clear()
            except Exception:
                logger.exception("Falha no worker")
                self.stop.wait(1)
