from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade():
    op.execute("ALTER TABLE summaries ADD COLUMN completed INTEGER NOT NULL DEFAULT 0")
    op.execute("ALTER TABLE summaries ADD COLUMN total INTEGER NOT NULL DEFAULT 0")
