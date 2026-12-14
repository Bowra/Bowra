"""Team-owned Feishu configuration and durable message admission."""

from __future__ import annotations

import sqlite3
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any
from uuid import uuid4

import aiosqlite
from bowhead_core._db import open_shared_ctx
from bowhead_core.llm_config_crypto import decrypt_llm_config, encrypt_llm_config

from bowhead_gateway.feishu.config import FeishuAppConfig, FeishuEventIngress

if TYPE_CHECKING:
    from collections.abc import AsyncIterator

RESULT_OPEN = "/api/v1/integrations/feishu/result/open"


@dataclass(frozen=True)
class StaticFeishuConfig:
    config: FeishuAppConfig

    def resolve(self, tenant_key: str | None = None) -> FeishuAppConfig:
        return self.config


@dataclass(frozen=True)
class FeishuConnection:
    id: str
    team_id: str
    config: FeishuAppConfig
    revision: int
    event_verified: bool
    card_verified: bool
    api_verified: bool
    public_base: str | None
    login_allowed: bool = False
    login_revision: int = 0

    def resolve(self, tenant_key: str | None = None) -> FeishuAppConfig:
        return self.config


class ConnectionConflict(ValueError):
    """A competing save changed this connection or claimed the same app."""


class FeishuConnections:
    def __init__(self, db_path: str) -> None:
        self.db_path = db_path

    async def get(self, *, team_id: str = "", connection_id: str = "") -> FeishuConnection | None:
        field, value = ("id", connection_id) if connection_id else ("team_id", team_id)
        async with open_shared_ctx(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(f"SELECT * FROM feishu_connections WHERE {field}=?", (value,)) as result:
                row = await result.fetchone()
        return _decode(row) if row else None

    async def login_connection(self, public_base: str, team_id: str | None) -> FeishuConnection | None:
        async with open_shared_ctx(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                """SELECT c.* FROM feishu_connections c JOIN teams t ON t.id=c.team_id
                   WHERE c.public_base=? AND (? IS NULL OR c.team_id=?) AND t.status='active'
                     AND c.enabled=1 AND c.api_verified=1 AND c.login_allowed=1 LIMIT 2""",
                (public_base, team_id, team_id),
            ) as cursor:
                rows = await cursor.fetchall()
        return _decode(rows[0]) if len(rows) == 1 else None

    async def set_login_allowed(self, connection: FeishuConnection, allowed: bool) -> FeishuConnection:
        async with open_shared_ctx(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                """UPDATE feishu_connections SET login_allowed=?, login_revision=login_revision+(login_allowed<>?)
                   WHERE id=? AND revision=? AND login_revision=? AND (?=0 OR (enabled=1 AND api_verified=1))
                   RETURNING *""",
                (allowed, allowed, connection.id, connection.revision, connection.login_revision, allowed),
            ) as cursor:
                row = await cursor.fetchone()
            await db.commit()
        if row is None:
            raise ConnectionConflict("The Feishu login settings changed. Reload the page and apply your changes again.")
        return _decode(row)

    async def legacy_config(self, team_id: str) -> FeishuAppConfig | None:
        async with open_shared_ctx(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                """SELECT * FROM feishu_app_configs WHERE team_id=? AND app_type='internal'
                   AND app_id != '' LIMIT 2""",
                (team_id,),
            ) as result:
                rows = await result.fetchall()
        if len(rows) != 1:
            return None
        row = rows[0]
        ingress: FeishuEventIngress = "long_connection" if row["event_ingress"] == "long_connection" else "webhook"

        def secret(field: str) -> str:
            ref = row[field + "_ref"]
            return str(decrypt_llm_config(ref).get("value") or "") if ref else ""

        return FeishuAppConfig(
            enabled=False,
            app_id=row["app_id"],
            app_secret=secret("app_secret"),
            verification_token=secret("verification_token"),
            encrypt_key=secret("encrypt_key"),
            bot_open_id=row["bot_open_id"],
            event_ingress=ingress,
            group_public_answers_enabled=bool(row["group_public_answers_enabled"]),
        )

    async def enabled(self) -> AsyncIterator[FeishuConnection]:
        async with open_shared_ctx(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute("SELECT * FROM feishu_connections WHERE enabled=1") as result:
                rows = await result.fetchall()
        for row in rows:
            yield _decode(row)

    async def save(
        self,
        team_id: str,
        config: FeishuAppConfig,
        public_base: str | None,
        previous: FeishuConnection | None,
    ) -> FeishuConnection:
        credentials = encrypt_llm_config(
            {
                "app_secret": config.app_secret,
                "verification_token": config.verification_token,
                "encrypt_key": config.encrypt_key,
            }
        )
        try:
            async with open_shared_ctx(self.db_path) as db:
                if previous is None:
                    await db.execute(
                        """INSERT INTO feishu_connections
                           (id,team_id,app_id,enabled,event_ingress,credentials,bot_open_id,group_public_answers_enabled,public_base)
                           VALUES (?,?,?,?,?,?,?,?,?)""",
                        (
                            f"fsc_{uuid4().hex}",
                            team_id,
                            config.app_id,
                            config.enabled,
                            config.event_ingress,
                            credentials,
                            config.bot_open_id,
                            config.group_public_answers_enabled,
                            public_base,
                        ),
                    )
                else:
                    same_api = (config.app_id, config.app_secret) == (previous.config.app_id, previous.config.app_secret)
                    same_callbacks = (
                        same_api
                        and config.event_ingress == previous.config.event_ingress
                        and config.verification_token == previous.config.verification_token
                        and config.encrypt_key == previous.config.encrypt_key
                        and public_base == previous.public_base
                    )
                    result = await db.execute(
                        """UPDATE feishu_connections SET app_id=?, enabled=?, event_ingress=?, credentials=?,
                           bot_open_id=?, group_public_answers_enabled=?, public_base=?, revision=revision+1,
                           api_verified=CASE WHEN ? THEN api_verified ELSE 0 END,
                           event_verified=CASE WHEN ? THEN event_verified ELSE 0 END,
                           card_verified=CASE WHEN ? THEN card_verified ELSE 0 END
                           WHERE team_id=? AND revision=?""",
                        (
                            config.app_id,
                            config.enabled,
                            config.event_ingress,
                            credentials,
                            config.bot_open_id,
                            config.group_public_answers_enabled,
                            public_base,
                            same_api,
                            same_callbacks,
                            same_callbacks,
                            team_id,
                            previous.revision,
                        ),
                    )
                    if not result.rowcount:
                        raise ConnectionConflict("The connection changed. Refresh its settings and apply your changes again.")
                await db.commit()
        except sqlite3.IntegrityError as exc:
            raise ConnectionConflict("This Feishu App ID is already configured. Use an app assigned to this Team.") from exc
        saved = await self.get(team_id=team_id)
        assert saved is not None
        return saved

    async def verify(self, connection: FeishuConnection, field: str, *, bot_open_id: str = "", verified: bool = True) -> None:
        column = {"event": "event_verified", "card": "card_verified", "api": "api_verified"}[field]
        async with open_shared_ctx(self.db_path) as db:
            await db.execute(
                f"""UPDATE feishu_connections SET {column}=?,
                    bot_open_id=CASE WHEN ? != '' THEN ? ELSE bot_open_id END
                    WHERE id=? AND revision=?""",
                (verified, bot_open_id, bot_open_id, connection.id, connection.revision),
            )
            await db.commit()

    async def enqueue(self, connection: FeishuConnection, key: str, body: dict[str, Any], *, user_id: str | None = None, delay: int = 0) -> bool:
        now = int(time.time())
        async with open_shared_ctx(self.db_path) as db:
            result = await db.execute(
                """INSERT OR IGNORE INTO feishu_inbox (connection_id,event_key,app_id,payload,user_id,due_at,created_at)
                   SELECT id,?,app_id,?,?,?,? FROM feishu_connections WHERE id=? AND revision=? AND enabled=1""",
                (key, encrypt_llm_config(body), user_id, now + delay, now, connection.id, connection.revision),
            )
            await db.commit()
            return result.rowcount > 0

    async def bind_email_and_adopt_message(
        self, connection: FeishuConnection, event_key: str, body: dict[str, Any], *, tenant_key: str, open_id: str, emails: tuple[str, ...]
    ) -> tuple[str | None, tuple[str, ...]]:
        """Adopt the inbox receipt for the first matching account if its binding is allowed."""
        if not emails:
            return None, ()
        version = datetime.now(tz=UTC).isoformat(timespec="microseconds")
        payload = encrypt_llm_config({**body, "_binding_version": version})
        async with open_shared_ctx(self.db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            user_id, checked = await _matching_email_account(db, connection.team_id, emails)
            if user_id is None:
                return None, checked
            adopted = await db.execute(
                """UPDATE feishu_inbox SET user_id=?,payload=? WHERE connection_id=? AND event_key=?
                   AND app_id=? AND user_id IS NULL AND payload IS NOT NULL""",
                (user_id, payload, connection.id, event_key, connection.config.app_id),
            )
            if adopted.rowcount != 1 or not await _insert_email_binding(db, connection, tenant_key, open_id, user_id, version):
                await db.rollback()
                return None, checked
            await db.commit()
        return version, checked

    async def bind_login_email(
        self, connection: FeishuConnection, *, tenant_key: str, open_id: str, emails: tuple[str, ...]
    ) -> tuple[str | None, str | None]:
        version = datetime.now(tz=UTC).isoformat(timespec="microseconds")
        async with open_shared_ctx(self.db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            async with db.execute(
                """SELECT 1 FROM feishu_connections
                   WHERE id=? AND revision=? AND login_revision=? AND login_allowed=1 AND enabled=1 AND api_verified=1""",
                (connection.id, connection.revision, connection.login_revision),
            ) as cursor:
                if await cursor.fetchone() is None:
                    return None, "feishu_login_unavailable"
            user_id, _ = await _matching_email_account(db, connection.team_id, emails)
            if user_id is None:
                return None, "feishu_login_email_unmatched"
            if not await _insert_email_binding(db, connection, tenant_key, open_id, user_id, version):
                # A matching link can be created by the bot while the browser reads the directory.
                async with db.execute(
                    "SELECT 1 FROM feishu_user_bindings WHERE tenant_key=? AND open_id=? AND bowhead_user_id=?",
                    (tenant_key, open_id, user_id),
                ) as cursor:
                    if await cursor.fetchone() is None:
                        return None, "feishu_login_binding_conflict"
            await db.commit()
        return user_id, None

    async def next_event(self) -> tuple[str, str, str, dict[str, Any], int] | None:
        now = int(time.time())
        async with open_shared_ctx(self.db_path) as db:
            # The receiver also runs on deployments with no configured Feishu app.
            async with db.execute("SELECT 1 FROM feishu_inbox WHERE payload IS NOT NULL AND due_at<=? LIMIT 1", (now,)) as ready:
                if await ready.fetchone() is None:
                    return None
            async with db.execute(
                """UPDATE feishu_inbox SET attempts=attempts+1,due_at=?
                   WHERE (connection_id,event_key)=(
                       SELECT connection_id,event_key FROM feishu_inbox
                       WHERE payload IS NOT NULL AND due_at<=? ORDER BY due_at LIMIT 1)
                   RETURNING connection_id,event_key,app_id,payload,attempts""",
                (now + 600, now),
            ) as result:
                row = await result.fetchone()
            await db.commit()
        if row is None:
            return None
        connection_id, key, app_id, payload, attempts = row
        return connection_id, key, app_id, decrypt_llm_config(payload), attempts

    async def checkpoint_message(self, connection_id: str, key: str, attempts: int, body: dict[str, Any]) -> None:
        async with open_shared_ctx(self.db_path) as db:
            result = await db.execute(
                "UPDATE feishu_inbox SET payload=? WHERE connection_id=? AND event_key=? AND attempts=? AND payload IS NOT NULL",
                (encrypt_llm_config(body), connection_id, key, attempts),
            )
            await db.commit()
            if result.rowcount != 1:
                raise RuntimeError("Feishu message claim expired")

    async def finish_event(self, connection_id: str, key: str, *, retry: bool = False) -> None:
        async with open_shared_ctx(self.db_path) as db:
            if retry:
                await db.execute(
                    "UPDATE feishu_inbox SET due_at=? WHERE connection_id=? AND event_key=?",
                    (int(time.time()) + 15, connection_id, key),
                )
            else:
                await db.execute("UPDATE feishu_inbox SET payload=NULL WHERE connection_id=? AND event_key=?", (connection_id, key))
            await db.commit()

    async def sweep_events(self) -> None:
        async with open_shared_ctx(self.db_path) as db:
            await db.execute("DELETE FROM feishu_inbox WHERE created_at<?", (int(time.time()) - 7 * 86400,))
            await db.commit()


async def _matching_email_account(db: aiosqlite.Connection, team_id: str, emails: tuple[str, ...]) -> tuple[str | None, tuple[str, ...]]:
    for index, email in enumerate(emails):
        async with db.execute(
            """SELECT u.id FROM users u
               JOIN team_members tm ON tm.user_id=u.id JOIN teams t ON t.id=tm.team_id
               WHERE u.email=? AND u.email_verified=1 AND u.status='active'
                 AND tm.team_id=? AND tm.status='active' AND t.status='active'""",
            (email, team_id),
        ) as cursor:
            if row := await cursor.fetchone():
                return row[0], emails[: index + 1]
    return None, emails


async def _insert_email_binding(
    db: aiosqlite.Connection, connection: FeishuConnection, tenant_key: str, open_id: str, user_id: str, version: str
) -> bool:
    result = await db.execute(
        """INSERT INTO feishu_user_bindings
           (tenant_key,open_id,bowhead_user_id,binding_method,created_at,updated_at,space_intro_pending)
           SELECT ?,?,?,'email_match',?,?,1 FROM feishu_connections c
           WHERE c.id=? AND c.team_id=? AND c.revision=? AND c.enabled=1
             AND NOT EXISTS (SELECT 1 FROM feishu_user_bindings b WHERE b.tenant_key=?
                             AND (b.open_id=? OR b.bowhead_user_id=?))
             AND NOT EXISTS (SELECT 1 FROM feishu_binding_revocations r WHERE r.tenant_key=?
                             AND (r.open_id=? OR r.user_id=?))""",
        (
            tenant_key,
            open_id,
            user_id,
            version,
            version,
            connection.id,
            connection.team_id,
            connection.revision,
            tenant_key,
            open_id,
            user_id,
            tenant_key,
            open_id,
            user_id,
        ),
    )
    return result.rowcount == 1


def _decode(row: aiosqlite.Row) -> FeishuConnection:
    secrets = decrypt_llm_config(row["credentials"])
    ingress: FeishuEventIngress = "long_connection" if row["event_ingress"] == "long_connection" else "webhook"
    return FeishuConnection(
        id=row["id"],
        team_id=row["team_id"],
        config=FeishuAppConfig(
            enabled=bool(row["enabled"]),
            event_ingress=ingress,
            app_id=row["app_id"],
            app_secret=secrets["app_secret"],
            verification_token=secrets["verification_token"],
            encrypt_key=secrets["encrypt_key"],
            bot_open_id=row["bot_open_id"],
            group_public_answers_enabled=bool(row["group_public_answers_enabled"]),
        ),
        revision=row["revision"],
        event_verified=bool(row["event_verified"]),
        card_verified=bool(row["card_verified"]),
        api_verified=bool(row["api_verified"]),
        public_base=row["public_base"],
        login_allowed=bool(row["login_allowed"]),
        login_revision=row["login_revision"],
    )
