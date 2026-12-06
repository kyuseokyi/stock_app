"""장전(NXT 프리마켓) 변동 종목 표 premarket_movers

- 새 표만(무중단 배포 중 옛 컨테이너와 함께 떠도 안전).
- 설계: docs/superpowers/specs/2026-12-07-premarket-movers-design.md

Revision ID: d5e3f9a2b8c4
Revises: c4d2e8f1a7b3
Create Date: 2026-12-07
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "d5e3f9a2b8c4"
down_revision = "c4d2e8f1a7b3"
branch_labels = None
depends_on = None

_JSONB = postgresql.JSONB(astext_type=sa.Text())
_EMPTY = sa.text("'[]'::jsonb")


def upgrade() -> None:
    op.create_table(
        "premarket_movers",
        sa.Column("trade_date", sa.Date(), primary_key=True),
        sa.Column("ticker", sa.String(20), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("market", sa.String(10), nullable=False, server_default=""),
        sa.Column("price", sa.Float(), nullable=False),
        sa.Column("prev_close", sa.Float(), nullable=False),
        sa.Column("change_rate", sa.Float(), nullable=False),
        sa.Column("volume", sa.BigInteger(), nullable=False),
        sa.Column("trading_value", sa.Float(), nullable=False),
        sa.Column("is_up", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_down", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_top_value", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("sector_name", sa.String(100), nullable=True),
        sa.Column("dart_items", _JSONB, nullable=False, server_default=_EMPTY),
        sa.Column("dart_keywords", _JSONB, nullable=False, server_default=_EMPTY),
        sa.Column("reason_keywords", _JSONB, nullable=False, server_default=_EMPTY),
        sa.Column("reason_summary", sa.String(300), nullable=True),
        sa.Column("reason_us_linked", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("reason_meta", _JSONB, nullable=True),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_premarket_movers_trade_date", "premarket_movers", ["trade_date"])


def downgrade() -> None:
    op.drop_index("ix_premarket_movers_trade_date", table_name="premarket_movers")
    op.drop_table("premarket_movers")
