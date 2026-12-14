"""Seeded Knowledge templates and extraction tables carry display keys for the interface language.

Seeded rows keep the seed's own (Chinese) text; ``to_dict()["seed_copy"]`` names the elements that still hold it, so
the interface words them from the ``kb_seed`` frontend messages. Edited elements, renamed rows and user rows are
shown as stored.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from bowhead_core.kb.catalog_seed import seed_catalog_for_ws
from bowhead_core.kb.doc_type_catalog import CATALOG
from bowhead_core.kb.doc_type_store import ExtractField, KbDocTypeStore
from bowhead_core.kb.graduation import build_graduation_fields
from bowhead_core.kb.lifespan_marker_store import KbLifespanMarkerStore
from bowhead_core.kb.template_seed import TEMPLATE_SEEDS, seed_templates_for_ws

_MESSAGES = Path(__file__).resolve().parents[3] / "packages" / "bowhead_frontend" / "edition" / "shared-messages"
_LOCALES = ("en-US", "zh-CN", "de-DE", "fr-FR", "es-ES")
WS = "ws_seed_copy"


async def _seeded_store(tmp_path: Path) -> KbDocTypeStore:
    store = KbDocTypeStore(tmp_path / "dt.db")
    await store.initialize()
    markers = KbLifespanMarkerStore(db_path=tmp_path / "dt.db")
    await markers.initialize()
    await seed_templates_for_ws(WS, store, markers)
    await seed_catalog_for_ws(WS, store, markers)
    return store


async def _by_name(store: KbDocTypeStore) -> dict:
    return {d.name: d for d in await store.list_for_ws(WS)}


@pytest.mark.anyio
async def test_unedited_seeded_rows_list_every_element_with_its_key(tmp_path: Path) -> None:
    store = await _seeded_store(tmp_path)
    rows = await _by_name(store)

    contract = rows["合同审阅"].to_dict()["seed_copy"]
    assert contract["group"] == "template" and contract["key"] == "contract_review"
    assert contract["description"] is True
    assert contract["fields"]["供应商名称"] == {"key": "supplier_name", "description": True, "extraction_hint": False}
    # A question column stores its question as the hint, which the interface words like the description.
    assert contract["fields"]["是否含竞业限制条款"] == {"key": "non_compete_clause", "description": True, "extraction_hint": True}

    income = rows["利润表"].to_dict()["seed_copy"]
    assert income["group"] == "doc_type" and income["key"] == "income_statement"
    assert income["fields"]["报告期"] == {"key": "reporting_period", "description": True, "extraction_hint": False}
    # A seeded field without a description has nothing to word.
    assert income["fields"]["净利润"] == {"key": "net_profit", "description": False, "extraction_hint": False}

    for dto in rows.values():
        copy = dto.to_dict()["seed_copy"]
        assert copy is not None
        assert set(copy["fields"]) == {f.name for f in dto.fields}


@pytest.mark.anyio
async def test_edited_elements_keep_what_the_user_wrote(tmp_path: Path) -> None:
    store = await _seeded_store(tmp_path)
    income = (await _by_name(store))["利润表"]
    assert [f.name for f in income.fields[:2]] == ["报告期", "营业收入"]
    fields = [
        ExtractField(name="报告期", type="string", description="Fiscal month", required=True),
        ExtractField(name="Revenue", type="currency"),  # The user renamed 营业收入.
        *income.fields[2:],
    ]
    await store.update(income.doc_type_id, description="Our P&L", fields=fields)

    copy = (await store.get(income.doc_type_id)).to_dict()["seed_copy"]
    assert copy["key"] == "income_statement"
    assert copy["description"] is False
    assert copy["fields"]["报告期"] == {"key": "reporting_period", "description": False, "extraction_hint": False}
    assert "Revenue" not in copy["fields"] and "营业收入" not in copy["fields"]
    assert copy["fields"]["净利润"]["key"] == "net_profit"


@pytest.mark.anyio
async def test_renamed_and_user_rows_are_not_seeds(tmp_path: Path) -> None:
    store = await _seeded_store(tmp_path)
    contract = (await _by_name(store))["合同审阅"]
    await store.update(contract.doc_type_id, name="Supplier contracts")
    assert (await store.get(contract.doc_type_id)).to_dict()["seed_copy"] is None

    # A user's own table that happens to use a seed name is the user's text.
    other = KbDocTypeStore(tmp_path / "other.db")
    await other.initialize()
    dt_id = await other.create(
        workspace_id=WS, name="利润表", created_by="u_alice", description="损益表 / 利润表, 单表呈现期间内总收入/成本/利润数据."
    )
    assert (await other.get(dt_id)).to_dict()["seed_copy"] is None


def _seed_text() -> dict[str, dict]:
    """The seed's own text by display key, shaped like the ``kb_seed`` messages."""
    templates = {}
    for tpl in TEMPLATE_SEEDS:
        stored = build_graduation_fields(list(tpl["columns"]))
        templates[tpl["key"]] = {
            "name": tpl["name"],
            "description": tpl["description"],
            "fields": {
                col["key"]: {"label": f.name, **({"description": f.description} if f.description else {})}
                for col, f in zip(tpl["columns"], stored, strict=True)
            },
        }
    doc_types = {
        cdt.key: {
            "name": cdt.name,
            "description": cdt.description,
            "fields": {cdt.field_keys[f.name]: {"label": f.name, **({"description": f.description} if f.description else {})} for f in cdt.fields},
        }
        for cdt in CATALOG
    }
    return {"template": templates, "doc_type": doc_types}


def test_seed_keys_are_complete_and_unique() -> None:
    for tpl in TEMPLATE_SEEDS:
        keys = [col["key"] for col in tpl["columns"]]
        assert all(keys) and len(set(keys)) == len(keys), tpl["key"]
    for cdt in CATALOG:
        assert cdt.key
        assert set(cdt.field_keys) == {f.name for f in cdt.fields}, cdt.key
        assert len(set(cdt.field_keys.values())) == len(cdt.field_keys), cdt.key
    assert len({tpl["key"] for tpl in TEMPLATE_SEEDS}) == len(TEMPLATE_SEEDS)
    assert len({cdt.key for cdt in CATALOG}) == len(CATALOG)


@pytest.mark.parametrize("locale", _LOCALES)
def test_every_locale_words_every_seeded_element(locale: str) -> None:
    messages = json.loads((_MESSAGES / f"{locale}.json").read_text(encoding="utf-8"))["kb_seed"]
    expected = _seed_text()
    for group, seeds in expected.items():
        assert set(messages[group]) == set(seeds), (locale, group)
        for key, seed in seeds.items():
            entry = messages[group][key]
            assert entry["name"] and entry["description"], (locale, group, key)
            assert set(entry["fields"]) == set(seed["fields"]), (locale, group, key)
            for field_key, field in seed["fields"].items():
                assert set(entry["fields"][field_key]) == set(field), (locale, group, key, field_key)


def test_chinese_messages_equal_the_seed_text_and_english_is_translated() -> None:
    zh = json.loads((_MESSAGES / "zh-CN.json").read_text(encoding="utf-8"))["kb_seed"]
    en = json.loads((_MESSAGES / "en-US.json").read_text(encoding="utf-8"))["kb_seed"]
    expected = _seed_text()
    assert zh == expected
    for group, seeds in expected.items():
        for key, seed in seeds.items():
            assert en[group][key]["name"] != seed["name"], (group, key)
            for field_key, field in seed["fields"].items():
                assert en[group][key]["fields"][field_key]["label"] != field["label"], (group, key, field_key)
