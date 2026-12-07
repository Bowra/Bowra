"""Presentation metadata for built-in Skills.

Titles normally come from SKILL.md frontmatter (``title``/``title_zh``). Reviewed
document-guide titles and reviewed Chinese titles live here; listing descriptions
live in :mod:`bowhead_skill.builtin_listings`. All stay outside the bundles so
display copy does not change package bytes or revisions pinned by released Agents.
A reviewed Chinese title here replaces the frontmatter one; otherwise explicit
Chinese titles remain authoritative. The model reads ``description`` and the
body only.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from bowhead_skill.builtin_listings import BUILTIN_LISTING_DESCRIPTIONS
from bowhead_skill.builtin_listings_es import BUILTIN_SPANISH_DESCRIPTIONS

if TYPE_CHECKING:
    from pathlib import Path

LISTING_LOCALES = ("en-US", "zh-CN", "de-DE", "fr-FR", "es-ES")
# DTO suffixes follow the authoring catalog's Tool translations (`description_en`, ...).
_LOCALE_SUFFIX = {"en-US": "en", "zh-CN": "zh", "de-DE": "de", "fr-FR": "fr", "es-ES": "es"}

_DOCUMENT_TITLES = {
    "docx": "Word editing guide",
    "pdf": "PDF processing guide",
    "pptx": "PowerPoint authoring guide",
    "xlsx": "Excel editing guide",
}
_DOCUMENT_TITLES_ZH = {
    "docx": "Word 编辑参考",
    "pdf": "PDF 处理参考",
    "pptx": "PPT 制作与编辑参考",
    "xlsx": "Excel 编辑参考",
}


# Reviewed Chinese titles for built-ins whose frontmatter has none or mixes languages (Skills pages PRD FR20).
_REVIEWED_TITLES_ZH = {
    "settings-configuration": "修改支持的设置",
    "settings-language-preferences": "修改保存的回答语言",
    "settings-personal-appearance": "设置个人外观",
    "settings-space-instructions": "设置空间的 AI 工作说明",
    "settings-space-metadata": "设置空间名称和描述",
    "settings-space-preferences": "设置空间偏好",
    "settings-team-administration": "配置团队执行与模型",
    "skill-creator": "技能创建向导",
}


def _is_installed_builtin(skill_dir: Path, name: str) -> bool:
    # Import lazily: catalog imports the loader that consumes this adapter.
    from bowhead_skill.catalog import builtin_catalog_dir

    # Do not resolve the final expected child: a symlink to a user bundle must
    # not make that bundle an installed builtin merely because its slug matches.
    return skill_dir.resolve() == builtin_catalog_dir().resolve() / name


def builtin_display_titles(
    skill_dir: Path,
    *,
    name: str,
    title: str,
    title_zh: str,
) -> tuple[str, str]:
    """Adapt only exact installed packages without changing their source metadata."""
    if name not in _DOCUMENT_TITLES and name not in _REVIEWED_TITLES_ZH:
        return title, title_zh
    if not _is_installed_builtin(skill_dir, name):
        return title, title_zh
    if name in _REVIEWED_TITLES_ZH:
        return title, _REVIEWED_TITLES_ZH[name]
    return _DOCUMENT_TITLES[name], title_zh or _DOCUMENT_TITLES_ZH[name]


def builtin_listing_descriptions(skill_dir: Path, *, name: str) -> dict[str, str]:
    """Listing text for an exact installed built-in; same-name user or team bundles get none."""
    descriptions = BUILTIN_LISTING_DESCRIPTIONS.get(name)
    if not descriptions or not _is_installed_builtin(skill_dir, name):
        return {}
    result = {locale: descriptions[locale] for locale in LISTING_LOCALES if descriptions.get(locale)}
    if spanish := BUILTIN_SPANISH_DESCRIPTIONS.get(name):
        result["es-ES"] = spanish
    return result


def listing_description_fields(spec: Any) -> dict[str, str]:
    """Project a Skill's listing descriptions onto ``description_<lang>`` DTO fields.

    Callers pass only shipped built-ins: authored Skill descriptions stay as written.
    """
    descriptions = getattr(spec, "listing_descriptions", None) or {}
    return {f"description_{_LOCALE_SUFFIX[locale]}": descriptions.get(locale, "") for locale in LISTING_LOCALES}
