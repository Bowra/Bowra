"""Store each person's Home timeline item state and the model text written for each item.

Revision ID: 0257_home_timeline
Revises: 0256_feishu_login

docs/sprints/home-feed-2026-12-11/tech-design.md §4.4 and §9.1. Core gets two per-person tables:
``home_timeline_item`` records when an item was first shown, clicked, done (with the Turn that did it)
or dismissed; ``home_timeline_text`` keeps the button label and message the model wrote for an item,
keyed by locale and tied to a digest of the model input. Account erasure deletes a person's rows.
Execution gets an index on ``turn_agent_binding(user_id, created_at)``: the timeline reads a person's
Agent uses by time, and the table had no index on ``user_id``.
"""

from alembic import context

revision = "0257_home_timeline"
down_revision = "0256_feishu_login"
branch_labels = None
depends_on = None

CORE_STATEMENTS = (
    """CREATE TABLE home_timeline_item (
    user_id          TEXT NOT NULL,
    item_key         TEXT NOT NULL,
    item_type        TEXT NOT NULL,
    first_shown_at   TEXT,
    clicked_at       TEXT,
    done_at          TEXT,
    done_session_id  TEXT,
    done_turn_id     TEXT,
    dismissed_at     TEXT,
    dismiss_key      TEXT,
    updated_at       TEXT NOT NULL,
    PRIMARY KEY (user_id, item_key)
)""",
    "CREATE INDEX idx_home_timeline_item_dismiss ON home_timeline_item(user_id, dismiss_key) "
    "WHERE dismissed_at IS NOT NULL",
    """CREATE TABLE home_timeline_text (
    user_id           TEXT NOT NULL,
    item_key          TEXT NOT NULL,
    locale            TEXT NOT NULL,
    candidate_digest  TEXT NOT NULL,
    status            TEXT NOT NULL CHECK(status IN ('written', 'declined', 'failed')),
    label             TEXT,
    prompt            TEXT,
    model_ref         TEXT,
    created_at        TEXT NOT NULL,
    PRIMARY KEY (user_id, item_key, locale)
)""",
)

EXECUTION_STATEMENTS = (
    "CREATE INDEX idx_turn_agent_binding_user_created ON turn_agent_binding(user_id, created_at)",
)


def upgrade() -> None:
    target = context.config.attributes["bowhead_target"]
    statements = {"core": CORE_STATEMENTS, "execution": EXECUTION_STATEMENTS}.get(target)
    if not statements:
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT home_timeline")
    try:
        for statement in statements:
            db.exec_driver_sql(statement)
        db.exec_driver_sql("RELEASE home_timeline")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO home_timeline")
        db.exec_driver_sql("RELEASE home_timeline")
        raise


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
