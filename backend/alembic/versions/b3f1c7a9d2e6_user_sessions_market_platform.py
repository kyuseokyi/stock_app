"""user_sessions 플랫폼에 market 추가 — 시장 데이터 독립 웹(market_web) 동시 로그인

- CHECK 제약만 넓힌다(기존 web/app/admin 행은 그대로). 무중단 배포 중 옛 컨테이너와 함께 떠도 안전.
- 되돌릴 때는 market 세션을 지운 뒤 제약을 원래대로 좁힌다.
설계: docs/superpowers/specs/2026-12-01-market-web-separation-design.md 3절

Revision ID: b3f1c7a9d2e6
Revises: 5ee4ded7e917
Create Date: 2026-12-01
"""
from __future__ import annotations

from alembic import op

revision = "b3f1c7a9d2e6"
down_revision = "5ee4ded7e917"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_user_sessions_platform", "user_sessions", type_="check")
    op.create_check_constraint(
        "ck_user_sessions_platform", "user_sessions", "platform IN ('web', 'app', 'admin', 'market')"
    )


def downgrade() -> None:
    op.execute("DELETE FROM user_sessions WHERE platform = 'market'")
    op.drop_constraint("ck_user_sessions_platform", "user_sessions", type_="check")
    op.create_check_constraint(
        "ck_user_sessions_platform", "user_sessions", "platform IN ('web', 'app', 'admin')"
    )
