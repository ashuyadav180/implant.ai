"""suggestion_lifecycle_fields

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-18 17:35:00
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "0003"
down_revision: Union[str, None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("suggestions", schema=None) as batch_op:
        batch_op.add_column(sa.Column("priority_score", sa.Integer(), nullable=True, server_default="20"))
        batch_op.add_column(sa.Column("superseded_reason", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("suggestions", schema=None) as batch_op:
        batch_op.drop_column("superseded_reason")
        batch_op.drop_column("priority_score")
