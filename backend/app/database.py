from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

from app.config import settings

connect_args = {}
if settings.database_url.startswith("sqlite"):
    connect_args = {"check_same_thread": False}

engine = create_engine(
    settings.database_url,
    connect_args=connect_args,
    pool_pre_ping=True,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def sync_sqlite_missing_columns() -> None:
    """Safely add any newly introduced nullable/defaulted columns to an existing local SQLite dev DB."""
    if not settings.database_url.startswith("sqlite"):
        return
    insp = inspect(engine)
    existing_tables = set(insp.get_table_names())
    with engine.begin() as conn:
        for table_name, table in Base.metadata.tables.items():
            if table_name not in existing_tables:
                continue
            existing_cols = {c["name"] for c in insp.get_columns(table_name)}
            for col in table.columns:
                if col.name in existing_cols:
                    continue
                col_type = col.type.compile(dialect=engine.dialect)
                default_sql = ""
                if col.default is not None and isinstance(col.default.arg, (str, int, float, bool)):
                    arg = col.default.arg
                    if isinstance(arg, bool):
                        default_sql = f" DEFAULT {1 if arg else 0}"
                    elif isinstance(arg, str):
                        escaped = arg.replace("'", "''")
                        default_sql = f" DEFAULT '{escaped}'"
                    else:
                        default_sql = f" DEFAULT {arg}"
                elif col.nullable:
                    default_sql = " DEFAULT NULL"
                elif "INT" in col_type.upper() or "FLOAT" in col_type.upper() or "BOOL" in col_type.upper():
                    default_sql = " DEFAULT 0"
                elif "TEXT" in col_type.upper() or "VARCHAR" in col_type.upper() or "JSON" in col_type.upper():
                    default_sql = " DEFAULT ''"
                conn.execute(text(f'ALTER TABLE "{table_name}" ADD COLUMN "{col.name}" {col_type}{default_sql}'))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
