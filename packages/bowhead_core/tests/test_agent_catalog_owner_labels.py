"""Catalog cards name a creator the way the rest of the product does, never by the whole email address."""

from __future__ import annotations

import sqlite3

import pytest
from bowhead_core.agent_catalog_store import AgentCatalogStore


@pytest.mark.anyio
async def test_owner_labels_use_the_display_name_else_the_email_local_part(tmp_path) -> None:
    db_path = tmp_path / "bowhead.db"
    with sqlite3.connect(db_path) as db:
        db.execute("CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, email TEXT)")
        db.executemany(
            "INSERT INTO users (id, display_name, email) VALUES (?, ?, ?)",
            [
                ("usr_named", "王敏", "wang.min@example.com"),
                ("usr_blank", "  ", "zhang.wei@example.com"),
                ("usr_none", None, "li.na@example.com"),
                ("usr_no_email", "", None),
            ],
        )

    labels = await AgentCatalogStore(db_path).owner_labels({"usr_named", "usr_blank", "usr_none", "usr_no_email", "usr_missing"})

    assert labels == {
        "usr_named": "王敏",
        "usr_blank": "zhang.wei",
        "usr_none": "li.na",
        "usr_no_email": "usr_no_email",
    }
    assert not any("@" in label for label in labels.values())
