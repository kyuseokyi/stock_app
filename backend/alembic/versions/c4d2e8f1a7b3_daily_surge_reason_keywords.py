"""급등락 분석 — 원인 키워드(자동) 4컬럼 + 관리자 수정 표

- 컬럼 추가·새 표만(무중단 배포 중 옛 컨테이너와 함께 떠도 안전). 기존 행은 빈 목록·false·NULL.
- 설계: docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md

Revision ID: c4d2e8f1a7b3
Revises: b3f1c7a9d2e6
Create Date: 2026-12-04
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "c4d2e8f1a7b3"
down_revision = "b3f1c7a9d2e6"
branch_labels = None
depends_on = None

_JSONB = postgresql.JSONB(astext_type=sa.Text())


def upgrade() -> None:
    op.add_column("daily_surge_stocks", sa.Column("reason_keywords", _JSONB, nullable=False,
                                                  server_default=sa.text("'[]'::jsonb")))
    op.add_column("daily_surge_stocks", sa.Column("reason_summary", sa.String(300), nullable=True))
    op.add_column("daily_surge_stocks", sa.Column("reason_us_linked", sa.Boolean(), nullable=False,
                                                  server_default=sa.false()))
    op.add_column("daily_surge_stocks", sa.Column("reason_meta", _JSONB, nullable=True))
    op.create_table(
        "daily_surge_keyword_overrides",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("trade_date", sa.Date(), nullable=False),
        sa.Column("ticker", sa.String(20), nullable=False),
        sa.Column("keywords", _JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("summary", sa.String(300), nullable=True),
        sa.Column("us_linked", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("author_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("trade_date", "ticker", name="uq_daily_surge_keyword_overrides_date_ticker"),
    )
    op.create_index("ix_daily_surge_keyword_overrides_trade_date", "daily_surge_keyword_overrides", ["trade_date"])


def downgrade() -> None:
    op.drop_index("ix_daily_surge_keyword_overrides_trade_date", table_name="daily_surge_keyword_overrides")
    op.drop_table("daily_surge_keyword_overrides")
    op.drop_column("daily_surge_stocks", "reason_meta")
    op.drop_column("daily_surge_stocks", "reason_us_linked")
    op.drop_column("daily_surge_stocks", "reason_summary")
    op.drop_column("daily_surge_stocks", "reason_keywords")
