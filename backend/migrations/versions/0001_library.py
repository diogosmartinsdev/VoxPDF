from alembic import op

revision = "0001"
down_revision = None


def upgrade():
    op.execute("""CREATE TABLE documents (
        id TEXT PRIMARY KEY, filename TEXT NOT NULL, title TEXT NOT NULL,
        author TEXT, pages INTEGER NOT NULL, extracted INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'queued', error TEXT,
        created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""")
    op.execute("""CREATE TABLE segments (
        id INTEGER PRIMARY KEY, document TEXT NOT NULL REFERENCES documents(id),
        page INTEGER NOT NULL, position INTEGER NOT NULL, text TEXT NOT NULL,
        UNIQUE(document, page, position)
    )""")
    op.execute("""CREATE TABLE audio_jobs (
        key TEXT PRIMARY KEY, voice TEXT NOT NULL, text TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued', priority INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, error TEXT
    )""")
    op.execute("CREATE INDEX audio_queue ON audio_jobs(state, priority)")
    op.execute("""CREATE TABLE progress (
        document TEXT PRIMARY KEY REFERENCES documents(id),
        segment INTEGER NOT NULL REFERENCES segments(id), voice TEXT NOT NULL,
        seconds REAL NOT NULL CHECK(seconds >= 0)
    )""")


def downgrade():
    for name in ("progress", "audio_jobs", "segments", "documents"):
        op.drop_table(name)
