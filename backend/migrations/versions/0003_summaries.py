from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade():
    op.execute("""CREATE TABLE summaries (
        id TEXT PRIMARY KEY,
        document TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        first_page INTEGER NOT NULL,
        last_page INTEGER NOT NULL,
        minutes INTEGER NOT NULL,
        model TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued',
        error TEXT,
        UNIQUE(document,first_page,last_page,minutes,model)
    )""")
    op.execute("ALTER TABLE segments ADD COLUMN summary_id TEXT REFERENCES summaries(id) ON DELETE CASCADE")
    op.execute("CREATE INDEX summary_segments ON segments(summary_id,id)")
