from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade():
    op.execute("""CREATE TABLE bookmarks (
        id INTEGER PRIMARY KEY,
        document TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        segment INTEGER NOT NULL,
        seconds REAL NOT NULL,
        voice TEXT NOT NULL,
        note TEXT NOT NULL
    )""")
    op.execute("CREATE INDEX bookmarks_document ON bookmarks(document,id)")
    op.execute("""CREATE TABLE audio_collections (
        id TEXT PRIMARY KEY,
        document TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        voice TEXT NOT NULL
    )""")
    op.execute("""CREATE TABLE audio_collection_parts (
        collection TEXT NOT NULL REFERENCES audio_collections(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        audio_key TEXT NOT NULL,
        PRIMARY KEY(collection,position)
    )""")
    op.execute("CREATE INDEX collections_document ON audio_collections(document)")
