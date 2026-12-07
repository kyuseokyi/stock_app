"""장중 세션 변동 종목 — premarket_movers 에 session(pre|close_bet)·테마 칸, 기본 키 (날짜, 세션, 종목)

- 기존 행은 session='pre'(장전). 15시 종가매매(close_bet)가 같은 표를 쓴다.
- 설계: docs/superpowers/specs/2026-12-07-close-bet-design.md

Revision ID: e6f4a1b3c9d5
Revises: d5e3f9a2b8c4
Create Date: 2026-12-07
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "e6f4a1b3c9d5"
down_revision = "d5e3f9a2b8c4"
branch_labels = None
depends_on = None

_T = "premarket_movers"
_PK = "premarket_movers_pkey"


def upgrade() -> None:
    op.add_column(_T, sa.Column("session", sa.String(10), nullable=False, server_default="pre"))
    op.add_column(_T, sa.Column("themes", postgresql.JSONB(astext_type=sa.Text()), nullable=False,
                                server_default=sa.text("'[]'::jsonb")))
    op.add_column(_T, sa.Column("primary_theme_id", sa.Integer(), nullable=True))
    op.add_column(_T, sa.Column("primary_theme_name", sa.String(100), nullable=True))
    op.add_column(_T, sa.Column("is_theme_leader", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.drop_constraint(_PK, _T, type_="primary")
    op.create_primary_key(_PK, _T, ["trade_date", "session", "ticker"])


def downgrade() -> None:
    op.execute(f"DELETE FROM {_T} WHERE session <> 'pre'")
    op.drop_constraint(_PK, _T, type_="primary")
    op.create_primary_key(_PK, _T, ["trade_date", "ticker"])
    op.drop_column(_T, "is_theme_leader")
    op.drop_column(_T, "primary_theme_name")
    op.drop_column(_T, "primary_theme_id")
    op.drop_column(_T, "themes")
    op.drop_column(_T, "session")
