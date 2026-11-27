from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    op.execute("""CREATE TABLE categories (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE
    )""")
    op.execute("ALTER TABLE documents ADD COLUMN category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL")
    op.execute("CREATE INDEX documents_category ON documents(category_id)")


def downgrade():
    op.execute("DROP INDEX documents_category")
    op.execute("ALTER TABLE documents DROP COLUMN category_id")
    op.drop_table("categories")
