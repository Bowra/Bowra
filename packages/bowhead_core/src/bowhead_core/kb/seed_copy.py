"""Display keys for seeded Knowledge templates and extraction tables.

Every Space is seeded with built-in matrix templates (``template_seed.TEMPLATE_SEEDS``) and
accounting extraction tables (``doc_type_catalog.CATALOG``). The rows store the seed's own text:
it identifies rows seeded earlier, extraction keys records by field name, and the model reads the
stored names. The interface words a seeded element from its locale catalog (the ``kb_seed``
frontend messages, five locales) only while the stored text still equals the seed's own text, so
whatever a user changed is shown as written.

A row is recognized as a seed by its seeding creator together with its seeded name, which is
unique in a Space. A renamed row is no longer recognized and shows its stored text throughout.
The comparison is an exact match against the seed's own constants; nothing here judges the
language of a text.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from bowhead_core.kb.doc_type_store import KbDocTypeDTO

SEED_GROUP_TEMPLATE = "template"
SEED_GROUP_DOC_TYPE = "doc_type"


@dataclass(frozen=True)
class _SeedField:
    key: str
    description: str
    extraction_hint: str


@dataclass(frozen=True)
class _Seed:
    group: str
    key: str
    description: str
    fields: dict[str, _SeedField]


@lru_cache(maxsize=1)
def _seed_index() -> dict[tuple[str, str], _Seed]:
    """(seeding creator, seeded name) -> the seed's display keys and stored text."""
    # Lazy imports: the seed catalogs import doc_type_store, whose to_dict calls seed_copy_for.
    from bowhead_core.kb.catalog_seed import SYSTEM_CATALOG_SEED_USER
    from bowhead_core.kb.doc_type_catalog import CATALOG
    from bowhead_core.kb.doc_type_store import SYSTEM_TEMPLATE_SEED_USER
    from bowhead_core.kb.graduation import build_graduation_fields
    from bowhead_core.kb.template_seed import TEMPLATE_SEEDS

    index: dict[tuple[str, str], _Seed] = {}
    for tpl in TEMPLATE_SEEDS:
        columns = list(tpl["columns"])
        # The same conversion seed_templates_for_ws stores, so the comparison sees the stored text.
        stored = build_graduation_fields(columns)
        fields = {
            f.name: _SeedField(key=str(col["key"]), description=f.description, extraction_hint=f.extraction_hint)
            for col, f in zip(columns, stored, strict=True)
        }
        index[(SYSTEM_TEMPLATE_SEED_USER, str(tpl["name"]))] = _Seed(
            group=SEED_GROUP_TEMPLATE,
            key=str(tpl["key"]),
            description=str(tpl["description"]),
            fields=fields,
        )
    for cdt in CATALOG:
        fields = {f.name: _SeedField(key=cdt.field_keys[f.name], description=f.description, extraction_hint=f.extraction_hint) for f in cdt.fields}
        index[(SYSTEM_CATALOG_SEED_USER, cdt.name)] = _Seed(
            group=SEED_GROUP_DOC_TYPE,
            key=cdt.key,
            description=cdt.description,
            fields=fields,
        )
    return index


def seed_copy_for(dto: KbDocTypeDTO) -> dict[str, Any] | None:
    """Which displayed elements of a seeded row still hold the seed's own text, with their keys.

    ``None`` for a row that is not a recognized seed. Otherwise the name is the seed's (that is
    how the row was recognized); ``description`` says whether the stored description is unchanged;
    ``fields`` maps each stored field name that is a seeded field to its key and to whether its
    description and extraction hint are unchanged. A template column's hint is its question, so
    the interface words an unchanged hint with the field's description message.
    """
    seed = _seed_index().get((getattr(dto, "created_by", None), getattr(dto, "name", None)))
    if seed is None:
        return None
    fields: dict[str, dict[str, Any]] = {}
    for f in getattr(dto, "fields", None) or []:
        seeded = seed.fields.get(f.name)
        if seeded is None:
            continue
        fields[f.name] = {
            "key": seeded.key,
            "description": bool(seeded.description) and f.description == seeded.description,
            "extraction_hint": bool(seeded.extraction_hint)
            and seeded.extraction_hint == seeded.description
            and f.extraction_hint == seeded.extraction_hint,
        }
    return {
        "group": seed.group,
        "key": seed.key,
        "description": bool(seed.description) and (getattr(dto, "description", "") or "") == seed.description,
        "fields": fields,
    }
