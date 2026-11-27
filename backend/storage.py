import logging
import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event
from sqlalchemy.engine import URL

ROOT = Path(__file__).resolve().parents[1]
logger = logging.getLogger(__name__)


class Storage:
    def __init__(self, directory=None):
        self.root = Path(directory or os.getenv("VOXPDF_DATA", ROOT / "data")).resolve()
        self.documents = self.root / "documents"
        self.models = self.root / "models"
        self.audio = self.root / "audio"
        for folder in (self.documents, self.models, self.audio):
            folder.mkdir(parents=True, exist_ok=True)
        self.engine = create_engine(URL.create("sqlite", database=str(self.root / "voxpdf.sqlite3")))
        event.listen(self.engine, "connect", self.configure)

    @staticmethod
    def configure(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")

    def migrate(self):
        with self.engine.connect() as connection:
            connection.exec_driver_sql("PRAGMA journal_mode=WAL")
            connection.commit()
        config = Config()
        config.set_main_option("script_location", str(Path(__file__).parent / "migrations"))
        with self.engine.begin() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
            config.attributes["connection"] = connection
            command.upgrade(config, "head")

    def query(self, statement, *parameters):
        with self.engine.connect() as connection:
            return [dict(row) for row in connection.exec_driver_sql(statement, parameters).mappings()]

    def write(self, statement, *parameters):
        with self.engine.begin() as connection:
            connection.exec_driver_sql(statement, parameters)

    def remove_document(self, identifier):
        staged = []
        try:
            with self.engine.begin() as connection:
                connection.exec_driver_sql("BEGIN IMMEDIATE")
                if not connection.exec_driver_sql(
                    "SELECT 1 FROM documents WHERE id=?", (identifier,),
                ).first():
                    return False
                unused = connection.exec_driver_sql(
                    """DELETE FROM audio_jobs
                    WHERE text IN (SELECT text FROM segments WHERE document=?)
                    AND text NOT IN (SELECT text FROM segments WHERE document<>?)
                    RETURNING key""",
                    (identifier, identifier),
                ).scalars().all()
                connection.exec_driver_sql("DELETE FROM progress WHERE document=?", (identifier,))
                connection.exec_driver_sql("DELETE FROM segments WHERE document=?", (identifier,))
                connection.exec_driver_sql("DELETE FROM documents WHERE id=?", (identifier,))
                files = [self.documents / f"{identifier}.pdf", *(self.audio / f"{key}.wav" for key in unused)]
                for original in files:
                    if original.is_file():
                        pending = original.with_suffix(original.suffix + ".deleted")
                        original.replace(pending)
                        staged.append((original, pending))
        except BaseException:
            for original, pending in reversed(staged):
                pending.replace(original)
            raise
        for _, pending in staged:
            self.discard_deleted_file(pending)
        return True

    @staticmethod
    def discard_deleted_file(pending):
        try:
            pending.unlink(missing_ok=True)
        except OSError:
            logger.warning("A limpeza do arquivo %s será retomada ao iniciar.", pending.name, exc_info=True)

    def recover_deleted_files(self):
        locations = ((self.documents, "pdf", "documents", "id"), (self.audio, "wav", "audio_jobs", "key"))
        for folder, extension, table, column in locations:
            for pending in folder.glob(f"*.{extension}.deleted"):
                original = pending.with_suffix("")
                exists = self.query(f"SELECT 1 FROM {table} WHERE {column}=?", original.stem)
                if exists and not original.is_file():
                    pending.replace(original)
                else:
                    self.discard_deleted_file(pending)
