"""Move stored built-in Plugin switches onto their Tools and drop personal Plugin switches.

Revision ID: 0249_tool_switch_only
Revises: 0248_artifact_datarc_source

docs/sprints/agent-resource-ia-2026-11-30/p1-tech-design.md §2.4. A general built-in Plugin no longer has a
Team switch: each name in a Team's ``builtin_plugins_disabled`` becomes ``{"enabled": false}`` for each of
the Plugin's Tools in ``builtin_tool_states``. Members no longer have a personal switch on general or team
Plugins: general names leave personal ``builtin_plugins_disabled`` and ``team_plugins_disabled`` rows are
deleted. The settings assistant's Plugins keep both lists. The personal Plugin keys are fenced (``0231``) and
the migration connection has no fence function, so the three ``user_settings`` fences are dropped for the
rewrite and reinstalled without ``team_plugins_disabled``; fresh installs, whose ``0221`` uses
``_FENCED_KEYS``, end byte-identical. Only the core target changes, inside one savepoint; repeating it is a
no-op.
"""

import json
from datetime import UTC, datetime

from alembic import context

from bowhead_core.sqlite_domain_runtime import _AUTHORITY

revision = "0249_tool_switch_only"
down_revision = "0248_artifact_datarc_source"
branch_labels = None
depends_on = None

TABLE = "user_settings"
# The keys whose rows stay fenced, frozen at this revision.
FENCED_KEYS = ("builtin_plugins_disabled", "memory_dreaming_paused")
# Each general built-in Plugin's Tools (latest version), frozen at this revision.
GENERAL_PLUGIN_TOOLS: dict[str, tuple[str, ...]] = {
    "code-computation": ("python_sandbox",),
    "data-analysis": ("bi_concept_resolve", "bi_query", "bi_schema", "tool_list_workspaces"),
    "designs": ("canvas_create_design", "canvas_flatten_design", "canvas_update_design_text"),
    "document-authoring": ("template_document_submit",),
    "email": ("send_email",),
    "google-delivery": ("google_doc_write", "google_sheet_write", "google_slides_write"),
    "image-generation": ("image_generate",),
    "knowledge-base": ("attachment_read", "kb_get_record", "kb_list_sources", "kb_list_tables", "kb_query_records", "kb_search"),
    "knowledge-management": ("kb_add_file", "kb_operation_status", "kb_remove_file"),
    "reports-canvas": (
        "add_chart",
        "add_image",
        "canvas_add_external_iframe",
        "canvas_add_html_artifact",
        "canvas_add_insight",
        "canvas_add_spec_block",
        "edit_chart",
        "present_artifacts",
        "read_chart",
        "read_report",
        "remove_chart",
        "remove_report_section",
        "write_report",
    ),
    "web-research": ("web_crawl", "web_deep_research", "web_extract", "web_fetch", "web_map", "web_search"),
}


def _key_in(row: str) -> str:
    listed = ",".join("'" + key + "'" for key in FENCED_KEYS)
    return f'{row}."key" IN ({listed})'


def trigger(suffix: str) -> str:
    """One fence of ``user_settings``: ``delete``, ``insert`` or ``update``."""
    columns = _AUTHORITY["core"][TABLE]
    names = ",".join(f'"{column}"' for column in columns)
    changed = " OR ".join(f'OLD."{column}" IS NOT NEW."{column}"' for column in columns)
    operation, condition = {
        "delete": ("DELETE", _key_in("OLD")),
        "insert": ("INSERT", _key_in("NEW")),
        "update": (f"UPDATE OF {names}", f"({_key_in('OLD')} OR {_key_in('NEW')}) AND ({changed})"),
    }[suffix]
    return (
        f'CREATE TRIGGER "trg_domain_mutation_{TABLE}_{suffix}" BEFORE {operation} ON "{TABLE}" WHEN {condition} '
        f"BEGIN SELECT bowhead_domain_mutation_v2('{TABLE}','{suffix}'); END"
    )


def _names(raw: object) -> list[str]:
    try:
        value = json.loads(raw) if isinstance(raw, str) else None
    except ValueError:
        return []
    return [item for item in value if isinstance(item, str) and item] if isinstance(value, list) else []


def _list(names: list[str]) -> str:
    return json.dumps(sorted(set(names)), ensure_ascii=False, separators=(",", ":"))


def _team_settings(db, now: str) -> None:
    rows = db.exec_driver_sql("SELECT team_id, value FROM team_settings WHERE key='builtin_plugins_disabled'").fetchall()
    for team_id, raw in rows:
        names = _names(raw)
        off = sorted({tool for name in names for tool in GENERAL_PLUGIN_TOOLS.get(name, ())})
        if off:
            current = db.exec_driver_sql("SELECT value FROM team_settings WHERE team_id=? AND key='builtin_tool_states'", (team_id,)).fetchone()
            try:
                states = json.loads(current[0]) if current else {}
            except ValueError:
                states = {}
            states = states if isinstance(states, dict) else {}
            for tool in off:
                states[tool] = {"enabled": False}
            db.exec_driver_sql(
                "INSERT INTO team_settings(team_id,key,value,updated_at) VALUES (?,'builtin_tool_states',?,?) "
                "ON CONFLICT(team_id,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                (team_id, json.dumps(states, ensure_ascii=False, separators=(",", ":"), sort_keys=True), now),
            )
        kept = [name for name in names if name not in GENERAL_PLUGIN_TOOLS]
        if kept:
            db.exec_driver_sql("UPDATE team_settings SET value=? WHERE team_id=? AND key='builtin_plugins_disabled'", (_list(kept), team_id))
        else:
            db.exec_driver_sql("DELETE FROM team_settings WHERE team_id=? AND key='builtin_plugins_disabled'", (team_id,))


def _user_settings(db) -> None:
    db.exec_driver_sql("DELETE FROM user_settings WHERE key='team_plugins_disabled'")
    rows = db.exec_driver_sql("SELECT user_id, value FROM user_settings WHERE key='builtin_plugins_disabled'").fetchall()
    for user_id, raw in rows:
        kept = [name for name in _names(raw) if name not in GENERAL_PLUGIN_TOOLS]
        if kept:
            db.exec_driver_sql("UPDATE user_settings SET value=? WHERE user_id=? AND key='builtin_plugins_disabled'", (_list(kept), user_id))
        else:
            db.exec_driver_sql("DELETE FROM user_settings WHERE user_id=? AND key='builtin_plugins_disabled'", (user_id,))


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    now = datetime.now(UTC).isoformat(timespec="seconds")
    db.exec_driver_sql("SAVEPOINT tool_switch_only")
    try:
        _team_settings(db, now)
        for suffix in ("delete", "insert", "update"):
            db.exec_driver_sql(f'DROP TRIGGER "trg_domain_mutation_{TABLE}_{suffix}"')
        _user_settings(db)
        for suffix in ("delete", "insert", "update"):
            db.exec_driver_sql(trigger(suffix))
        db.exec_driver_sql("RELEASE tool_switch_only")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO tool_switch_only")
        db.exec_driver_sql("RELEASE tool_switch_only")
        raise


def downgrade() -> None:
    raise NotImplementedError("Bowhead does not support schema downgrade")
