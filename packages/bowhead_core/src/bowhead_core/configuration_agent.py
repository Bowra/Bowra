"""Independent system settings execution with caller-bound domain Tools."""

from __future__ import annotations

import copy
import json
import logging
import re
import traceback
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final, Literal

import anyio
from bowhead_router.types import ToolSchema

from bowhead_core.config_copilot import POLICY_GENERATED, FormRegistration, LiteApplyError, get_form
from bowhead_core.configuration_contracts import DOMAINS
from bowhead_core.configuration_settings_target import AdmittedWorkspaceSettingsTarget, validate_settings_target
from bowhead_core.effective_language import effective_output_language
from bowhead_core.events import make_event
from bowhead_core.language_context import allowed_answer_language_preferences
from bowhead_core.membership_import_intent import membership_cleanup_intent, membership_receipt_requested, membership_roster_cleanup_requested
from bowhead_core.space_instructions import MAX_CONTENT_CHARS
from bowhead_core.terminal_effect_contract import TOOL_EFFECT_NONE, TOOL_EFFECT_READ_ONLY
from bowhead_core.tool_registry import ToolExecutionContext, ToolRegistry, ToolSpec

logger = logging.getLogger(__name__)

AGENT_NAME = "configuration-agent"
TOOL_SUBMIT = "configuration_submit"
MAX_SUBMISSION_CHARS = 2000
FORM_SKILLS = {name: domain.skill for name, domain in DOMAINS.items()}
SUPPORTED_FORMS: Final = frozenset(FORM_SKILLS)
# Forms bound to the current Space: they need a Space in the target and their proposals stay on it.
SPACE_FORMS: Final = frozenset({"workspace_i18n", "workspace_metadata", "space_instructions"})
# Reversible personal choices that a server-grounded explicit request saves without a confirmation card.
DIRECT_SAVE_FORMS: Final = frozenset({"user_language", "personal_appearance"})
_EVENT_CANVAS_OPEN: Final = "configuration.canvas_open"
_BINDING_ATTR = "_configuration_agent_binding"
_IMPORT_SOURCE = re.compile(r"excel|xlsx|csv|表格|工作表|对照表|附件|spreadsheet|workbook", re.I)
_IMPORT_PEOPLE = re.compile(r"用户|成员|人员|员工|账号|帐号|邮箱|\b(?:users?|members?|people|employees?|accounts?|emails?)\b", re.I)
_IMPORT_ACTION = re.compile(
    r"导入|分配|同步|授权|加入空间|(?:调整|更新).*(?:空间|归属)|\b(?:import|assign(?:ments?|ing)?|sync|synchroni[sz]e|grant)\b",
    re.I,
)
_IMPORT_NON_ACTION = re.compile(r"不要|先别|暂不|无需|不用|不需要|取消|如何|怎么|\b(?:do not|don't|no need to|how to|how do)\b", re.I)
_IMPORT_FILE_COMMAND = re.compile(
    r"(?:请\s*)?(?:按(?:照)?|根据|依据|用)\s*(?:已上传的\s*)?(?:这个|这份|该)?\s*"
    r"(?:excel\s*(?:文件|表格)?|文件|表格|表|附件)\s*(?:进行\s*|来\s*)?同步[。！.!]?"
    r"|(?:please\s+)?(?:sync|synchroni[sz]e)\s+(?:using|from|with)\s+(?:this|the)\s+"
    r"(?:uploaded\s+|attached\s+)?(?:file|spreadsheet|workbook)[.!]?",
    re.I,
)
_IMPORT_RETRY = re.compile(
    r"(?:[再重]试(?:试|一次)?|重新(?:再)?试(?:试|一次)?|继续(?:执行|处理|任务)?|仅添加|同步|try again|retry|continue)"
    r"[\s。.!！?？,，]*(?:还是(?:使用|用)配置智能体[\s。.!！?？]*)?",
    re.I,
)
_LIST_UNAVAILABLE_MESSAGE: Final = (
    "Some settings could not be checked because of a service problem; they are not denied. "
    "Ask the user to try again shortly and to give the diagnostic reference to an administrator if it keeps failing."
)
_SPACE_CREATION_MESSAGES: Final = {
    "en-US": ("See the Space creation cards for the current results.", "Space creation is complete. See the cards for details."),
    "zh-CN": ("请查看空间创建卡片上的最新结果。", "空间已创建，详情见卡片。"),
    "de-DE": ("Die Karten zur Raumerstellung zeigen den aktuellen Stand.", "Die Raumerstellung ist abgeschlossen. Details stehen auf den Karten."),
    "fr-FR": ("Les cartes de création d’espace affichent les résultats actuels.", "La création est terminée. Consultez les cartes pour les détails."),
    "es-ES": (
        "Consulta las tarjetas de creación para ver el estado actual.",
        "La creación ha finalizado. Consulta las tarjetas para ver los detalles.",
    ),
}
_MEMBERSHIP_NO_CHANGES_MESSAGES: Final = {
    "en-US": "There are no membership changes to apply. The preview card shows the details.",
    "zh-CN": "本次没有可应用的成员变更，详情见预览卡片。",
    "de-DE": "Es gibt keine Änderungen an Mitgliedschaften. Details stehen auf der Vorschaukarte.",
    "fr-FR": "Aucune modification des membres à appliquer. Consultez la carte d’aperçu pour les détails.",
    "es-ES": "No hay cambios de miembros que aplicar. Consulta los detalles en la tarjeta de vista previa.",
}
_MEMBERSHIP_IMPORT_MESSAGES: Final = {
    "en-US": (
        "Preview: {team_enrollments} Team enrollments, {space_grants} Space grants, {space_removals} removals and {space_retained} retained grants. "
        "{issue_count} issues, with {seat_blocked} people excluded by the seat limit and {missing_space_count} unresolved Spaces. {planned_space_count} Spaces to create on approval.",
        "See the import card for the current status.",
    ),
    "zh-CN": (
        "预览计划：新增团队成员 {team_enrollments} 人，新增空间授权 {space_grants} 项，移出空间 {space_removals} 项，保留授权 {space_retained} 项。"
        "共 {issue_count} 个问题，其中 {seat_blocked} 人因席位不足不纳入本次导入，另有 {missing_space_count} 个空间未匹配，确认后将创建 {planned_space_count} 个空间。",
        "请查看导入卡片上的最新状态。",
    ),
    "de-DE": (
        "Vorschau: {team_enrollments} Teamaufnahmen, {space_grants} neue Bereichszugriffe, {space_removals} Entfernungen und "
        "{space_retained} beibehaltene Zugriffe. {issue_count} Probleme, {seat_blocked} Personen ohne freien Platz und {missing_space_count} ungeklärte Bereiche. Nach Bestätigung werden {planned_space_count} Bereiche erstellt.",
        "Die Importkarte zeigt den aktuellen Stand.",
    ),
    "fr-FR": (
        "Aperçu : {team_enrollments} ajouts à l’équipe, {space_grants} nouveaux accès, {space_removals} retraits et {space_retained} accès conservés. "
        "{issue_count} problèmes, {seat_blocked} personnes sans place disponible et {missing_space_count} espaces non résolus. {planned_space_count} espaces seront créés après confirmation.",
        "Consultez la carte d’importation pour voir l’état actuel.",
    ),
    "es-ES": (
        "Vista previa: {team_enrollments} incorporaciones al equipo, {space_grants} accesos nuevos, {space_removals} retiradas y "
        "{space_retained} accesos conservados. {issue_count} incidencias, {seat_blocked} personas sin plaza y {missing_space_count} espacios sin resolver. Se crearán {planned_space_count} espacios tras la confirmación.",
        "Consulta el estado actual en la tarjeta de importación.",
    ),
}
_MEMBERSHIP_REMOVAL_MESSAGES: Final = {
    "en-US": "Preview: {space_archives} Spaces to archive, {team_removals} Team members to remove, {space_removals} Space grants to revoke, and {issue_count} issues.",
    "zh-CN": "预览计划：归档 {space_archives} 个空间，移出团队 {team_removals} 人，撤销空间授权 {space_removals} 项，待处理问题 {issue_count} 项。",
    "de-DE": "Vorschau: {space_archives} Bereiche archivieren, {team_removals} Teammitglieder entfernen, {space_removals} Zugriffe entziehen, {issue_count} Probleme.",
    "fr-FR": "Aperçu : {space_archives} espaces à archiver, {team_removals} membres à retirer de l’équipe, {space_removals} accès à retirer et {issue_count} problèmes.",
    "es-ES": "Vista previa: {space_archives} espacios por archivar, {team_removals} miembros por quitar, {space_removals} accesos por revocar y {issue_count} incidencias.",
}
_SPACE_ARCHIVE_MESSAGES: Final = {
    "en-US": (
        "Archiving removes a Space from the active list. Its data is kept and the Space can be restored. See the archive card for the current status.",
        "The requested Spaces are already archived. Their data is kept and they can be restored.",
        "There are no Spaces to archive. See the archive card for details.",
    ),
    "zh-CN": (
        "归档后，空间会从启用列表中移除，数据会保留，空间可以恢复。请查看归档卡片上的最新状态。",
        "请求中的空间已归档，数据仍保留，空间可以恢复。",
        "这次没有可归档的空间。详情请查看归档卡片。",
    ),
    "de-DE": (
        "Archivierte Bereiche verschwinden aus der Liste aktiver Bereiche. Ihre Daten bleiben erhalten, und die Bereiche können wiederhergestellt werden.",
        "Die angeforderten Bereiche sind bereits archiviert. Ihre Daten bleiben erhalten, und die Bereiche können wiederhergestellt werden.",
        "Es gibt keine Bereiche zum Archivieren. Details stehen auf der Archivierungskarte.",
    ),
    "fr-FR": (
        "L’archivage retire un espace de la liste active. Ses données sont conservées et l’espace peut être restauré. Consultez la carte d’archivage pour suivre son état.",
        "Les espaces demandés sont déjà archivés. Leurs données sont conservées et ils peuvent être restaurés.",
        "Aucun espace à archiver. Consultez la carte d’archivage pour en savoir plus.",
    ),
    "es-ES": (
        "Archivar un espacio lo quita de la lista de activos. Sus datos se conservan y el espacio se puede restaurar. Consulta el estado en la tarjeta.",
        "Los espacios solicitados ya están archivados. Sus datos se conservan y se pueden restaurar.",
        "No hay espacios que archivar. Consulta los detalles en la tarjeta.",
    ),
}
_SPACE_MEMBER_ADD_MESSAGES: Final = {
    "en-US": ("See the membership card for the current results.", "All active Team members are already in the Space."),
    "zh-CN": ("请查看成员变更卡片上的最新结果。", "所有有效团队成员都已在该空间中。"),
    "de-DE": ("Die Karte zur Mitgliedschaft zeigt den aktuellen Stand.", "Alle aktiven Teammitglieder sind bereits im Bereich."),
    "fr-FR": ("Consultez la carte des membres pour voir les résultats actuels.", "Tous les membres actifs de l’équipe sont déjà dans l’espace."),
    "es-ES": ("Consulta el resultado actual en la tarjeta de miembros.", "Todos los miembros activos del equipo ya están en el espacio."),
}
AccessResolver = Callable[[ToolExecutionContext, str, bool], Awaitable[dict[str, Any]]]


def configuration_form_fields(form_id: str) -> frozenset[str]:
    """Use the admitted domain's registered field policy, never the whole settings store."""
    reg = get_form(form_id) if form_id in SUPPORTED_FORMS else None
    if reg is None:
        return frozenset()
    return frozenset(name for name, policy in reg.field_policy.items() if policy == POLICY_GENERATED and name not in reg.secret_value_fields)


def _read_schema(reg: FormRegistration, fields: dict[str, Any], choices: dict[str, list[Any]]) -> dict[str, Any]:
    """Project trusted field documentation onto this authorized read, including only reachable definitions."""
    from bowhead_core.configuration_field_guidance import field_contract, project_schema

    schema = project_schema(reg.schema.model_json_schema(), set(fields), choices)
    return field_contract(reg.form_id, schema)["schema"]


def _field_constraints(schema: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Keep the existing compact constraint receipt sourced from the same JSON Schema."""
    keys = {"minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "pattern", "minItems", "maxItems"}
    constraints = {}
    for name, prop in schema["properties"].items():
        limits = {key: value for branch in [prop, *prop.get("anyOf", [])] for key, value in branch.items() if key in keys}
        if limits:
            constraints[name] = limits
    return constraints


def configuration_agent_in_roster(ctx: object) -> bool:
    """Whether Lead may name and delegate to the specialist in this Turn.

    The actor-scoped roster frozen on the Turn context is the only source of
    Agent names (WP M3-12). An unknown roster counts as absent, so copy and
    refusals never advertise an Agent that cannot be spawned.
    """
    peers = getattr(ctx, "_actor_scoped_prompt_peers", None)
    return isinstance(peers, tuple) and any(getattr(peer, "name", None) == AGENT_NAME for peer in peers)


@dataclass
class ConfigurationAgentBinding:
    form_id: str
    target: tuple[str, ...]
    intent_quote: str
    baselines: dict[str, dict[str, Any]] = field(default_factory=dict)
    proposals: set[str] = field(default_factory=set)
    receipts: list[dict[str, Any]] = field(default_factory=list)
    finished: bool = False
    message: str = ""
    read_skills: set[str] = field(default_factory=set)
    space_creation_proposals: set[str] = field(default_factory=set)
    membership_import_summary: dict[str, int] | None = None
    membership_roster_cleanup_review: dict[str, Any] | None = None
    membership_roster_cleanup_lock: anyio.Lock = field(default_factory=anyio.Lock)
    space_archive_status: Literal["awaiting_confirmation", "already_archived", "no_changes"] | None = None
    space_member_add_status: Literal["awaiting_confirmation", "no_changes"] | None = None
    membership_import: bool = False
    ignored_form: bool = False


def _saves_directly(binding: ConfigurationAgentBinding, form_id: str) -> bool:
    """An explicit request quoted from this turn saves these forms; every other change waits for confirmation."""
    return form_id in DIRECT_SAVE_FORMS and bool(binding.intent_quote)


def _actions(form_id: str, reg: Any, binding: ConfigurationAgentBinding, editable: bool) -> list[str]:
    actions = ["read"]
    if editable:
        actions += ["propose", "apply" if _saves_directly(binding, form_id) else "review" if reg.review_page else "confirm"]
        if form_id in {"workspace_i18n", "workspace_metadata"}:
            actions.append("open")
    return actions


def _save_policy(form_id: str, binding: ConfigurationAgentBinding) -> str:
    if form_id == "user_language":
        return "explicit_persistent_language_request"
    return "explicit_appearance_request" if _saves_directly(binding, form_id) else "user_confirmation"


def form_plugin_disabled(ctx: object, form_id: str) -> bool:
    """Whether the settings Plugin behind ``form_id`` is turned off for the caller's Team (there is no personal switch).

    The turn's disable state is already on the context; without it (runs outside a Turn) nothing is disabled. Like any disabled resource, the form is simply unavailable.
    """
    state = getattr(ctx, "resource_disable_state", None)
    plugin = FORM_SKILLS.get(form_id)
    if state is None or plugin is None:
        return False
    disabled = plugin in state.team_builtin_plugins
    if disabled:
        logger.info("resource_disable.settings_form_unavailable form=%s plugin=%s", form_id, plugin)
    return disabled


def _target(ctx: ToolExecutionContext) -> tuple[str, ...]:
    return tuple(str(getattr(ctx, name, "") or "") for name in ("user_id", "team_id", "workspace_id", "session_id", "turn_id"))


def _bound_run_recovery(bound_form: str, requested_form: str) -> dict[str, str]:
    """Why a run Lead started to change one form refuses to change another: the binding, not the caller's permission."""
    return {
        "bound_form_id": bound_form,
        "requested_form_id": requested_form,
        "message": (
            f"This Configuration Agent run was started to change {bound_form}, so {requested_form} can be read here but not "
            "opened or changed. This is not a permission decision. A new request can change that form."
        ),
    }


def _canvas_bound(ctx: ToolExecutionContext, binding: ConfigurationAgentBinding) -> bool:
    """True when the run's form comes from a selected settings Canvas, which keeps the whole run on that form."""
    admitted = getattr(ctx, "configuration_settings_target", None)
    return admitted is not None and admitted.target.form_id == binding.form_id


def _selected_canvas_recovery(selected_form: str, requested_form: str) -> dict[str, str]:
    return {
        "selected_form_id": selected_form,
        "requested_form_id": requested_form,
        "selected_page": DOMAINS[selected_form].page,
        "requested_page": DOMAINS[requested_form].page,
        "message": (
            "This send is restricted to the selected settings Canvas. Close that Canvas, then send a new request "
            "to read or open the requested settings form. Do not retry another form within this turn. "
            "Forms can share a settings page while using separate Canvas selections; do not invent a separate page."
        ),
    }


async def _membership_import_requested(ctx: ToolExecutionContext, *, cleanup_only: bool = False) -> bool:
    text = (getattr(ctx, "user_text", "") or "").strip()
    sessions = getattr(ctx, "session_store", None)
    try:
        if _IMPORT_RETRY.fullmatch(text) and sessions is not None:
            if cleanup_only:
                return False
            session = await sessions.get_session(ctx.session_id)
            turn = await sessions.get_turn(ctx.turn_id)
            if (
                session is None
                or session.deleted_at is not None
                or session.user_id != ctx.user_id
                or session.workspace_id != ctx.workspace_id
                or turn is None
                or turn.session_id != ctx.session_id
                or turn.seq <= 1
            ):
                return False
            turns = await sessions.list_context_history_page(
                session_id=ctx.session_id,
                after_seq=max(0, turn.seq - 9),
                before_seq=turn.seq,
                limit=8,
            )
            text = next(
                (message for prior in reversed(turns) if (message := prior.user_text.strip()) and not _IMPORT_RETRY.fullmatch(message)),
                "",
            )
        if membership_cleanup_intent(text) or membership_receipt_requested(text):
            return True
        roster_cleanup = membership_roster_cleanup_requested(text, has_attachment=True)
        if cleanup_only and not roster_cleanup:
            return False
        explicit_assignment = any(
            _IMPORT_PEOPLE.search(clause) and _IMPORT_ACTION.search(clause) and not _IMPORT_NON_ACTION.search(clause)
            for clause in re.split(r"[,，。；;\n]", text)
        )
        if not roster_cleanup and not explicit_assignment and not _IMPORT_FILE_COMMAND.fullmatch(text):
            return False
        if explicit_assignment and _IMPORT_SOURCE.search(text):
            return True
        artifacts = getattr(ctx, "artifact_store", None)
        if sessions is None or artifacts is None or not ctx.workspace_id:
            return False
        attachments = await sessions.list_conversation_input_attachments(
            session_id=ctx.session_id,
            user_id=ctx.user_id,
            workspace_id=ctx.workspace_id,
            through_turn_id=ctx.turn_id,
        )
        for turn_id, artifact_id in attachments:
            if roster_cleanup and turn_id != ctx.turn_id and artifact_id not in text and not membership_roster_cleanup_requested(text):
                continue
            artifact = await artifacts.get(artifact_id, check_created_by=ctx.user_id, reject_null_owner=True)
            if (
                artifact
                and artifact.workspace_id == ctx.workspace_id
                and artifact.status == "ready"
                and artifact.filename.lower().endswith((".xlsx", ".csv"))
            ):
                return True
    except Exception:
        logger.warning("configuration_agent.membership_intent_lookup_failed", exc_info=True)
    return False


async def prepare_configuration_agent(
    ctx: ToolExecutionContext, *, form_id: str = "", intent_quote: str = ""
) -> tuple[ToolExecutionContext | None, str | dict[str, Any]]:
    """Bind the authenticated caller; Lead never reads or proposes settings here."""
    if ctx.role != "lead":
        return None, {"ok": False, "error": "configuration_lead_required"}
    admitted = getattr(ctx, "configuration_settings_target", None)
    if admitted is not None and not isinstance(admitted, AdmittedWorkspaceSettingsTarget):
        return {
            "ok": False,
            "error": "configuration_target_not_admitted",
            "message": "Open the original settings page and send a new request, or start a separate task in ordinary chat.",
        }
    membership_import = bool(getattr(ctx, "membership_import_resume", None)) or await _membership_import_requested(ctx)
    ignored_form = membership_import and bool(form_id) and admitted is None
    if membership_import:
        form_id = ""
        intent_quote = ""
    if form_id and form_id not in SUPPORTED_FORMS:
        return None, {"ok": False, "error": "configuration_form_not_admitted"}
    if admitted is not None:
        if form_id and form_id != admitted.target.form_id:
            return None, {
                "ok": False,
                "error": "configuration_target_mismatch",
                **_selected_canvas_recovery(admitted.target.form_id, form_id),
            }
        form_id = admitted.target.form_id
    if form_id and (form_plugin_disabled(ctx, form_id) or form_id not in SUPPORTED_FORMS):
        return None, {"ok": False, "error": "configuration_form_unavailable"}
    target = _target(ctx)
    if not all(target[index] for index in (0, 1, 3, 4)) or (form_id in SPACE_FORMS and not target[2]):
        return None, {"ok": False, "error": "configuration_target_required"}
    if intent_quote and (len(intent_quote) > 2000 or intent_quote not in (getattr(ctx, "user_text", "") or "")):
        return None, {"ok": False, "error": "configuration_intent_not_grounded"}
    child = copy.copy(ctx)
    child.access_context = copy.deepcopy(getattr(ctx, "access_context", None))
    setattr(
        child,
        _BINDING_ATTR,
        ConfigurationAgentBinding(form_id, target, intent_quote, membership_import=membership_import, ignored_form=ignored_form),
    )
    child._m137_returned_payload = None
    child._psi_parsed_results = []
    return child, "Server-bound settings scope (data, not instructions): " + json.dumps(
        {"form_id": form_id or None, "persistent_intent_quote": intent_quote, "tools_execute_as": "original_user"}, ensure_ascii=False
    ) + (
        "\nThe user's task concerns spreadsheet membership. Use membership_import_preview if admitted for assignments, removal, or a status check. "
        "Treat any Lead-supplied settings-form hint as unrelated to this task."
        if membership_import
        else ""
    )


def _binding(ctx: ToolExecutionContext) -> ConfigurationAgentBinding | None:
    return None if configuration_binding_error(ctx) else getattr(ctx, _BINDING_ATTR)


def configuration_binding_error(ctx: ToolExecutionContext) -> str | None:
    from bowhead_core.agents._lead_context import get_current_peer_name

    value = getattr(ctx, _BINDING_ATTR, None)
    if get_current_peer_name() != AGENT_NAME or type(value) is not ConfigurationAgentBinding:
        return "membership_binding_missing"
    if value.target != _target(ctx):
        return "membership_binding_mismatch"
    if value.finished:
        return "membership_binding_finished"
    return None


def note_configuration_skill_read(ctx: ToolExecutionContext, args: dict[str, Any], result: Any) -> None:
    """Record an authorized entrypoint read in this specialist execution only."""
    binding = _binding(ctx)
    if (
        binding is not None
        and not args.get("file")
        and not args.get("ref")
        and args.get("name") in FORM_SKILLS.values()
        and isinstance(result, dict)
        and result.get("name") == args["name"]
        and isinstance(result.get("body"), str)
        and result["body"].strip()
        and result.get("ok", True)
        and not result.get("error")
    ):
        binding.read_skills.add(args["name"])


def _require_skill(binding: ConfigurationAgentBinding, form_id: str) -> dict[str, Any] | None:
    name = FORM_SKILLS[form_id]
    if name not in binding.read_skills:
        return {
            "ok": False,
            "error": "configuration_skill_required",
            "required_tool": {"name": "skill_read", "arguments": {"name": name}},
            "message": "Read this domain Skill, then continue from the existing receipts. Do not repeat successful reads, opening or proposals.",
        }
    return None


async def _read(args: dict[str, Any], ctx: ToolExecutionContext) -> dict[str, Any]:
    from bowhead_core.config_copilot_chat_tools import _allowed_values, _proposable, _read_handler

    binding = _binding(ctx)
    form_id = args["form_id"]
    result = await _read_handler(args, ctx)
    if not result.get("ok"):
        return result
    binding.baselines[form_id] = copy.deepcopy(result["data"])
    reg = get_form(form_id)
    editable = bool(ctx.config_lite_supported and _proposable(reg, ctx.access_context) and not ctx.access_context.get("configuration_readonly"))
    if form_id == "user_language" and not binding.intent_quote:
        editable = False
    if form_id == "space_instructions" and not ctx.access_context.get("space_instructions_editable"):
        # Members read the instructions; only Space admins and Team managers of an active Space change them.
        editable = False
    admitted_fields = configuration_form_fields(form_id)
    fields = {key: copy.deepcopy(value) for key, value in result["data"].get("fields", {}).items() if key in admitted_fields}
    if form_id == "space_instructions" and "content" in fields:
        # The sanitized read caps text at 2000 characters and escapes phrases; a full-text rewrite built on that would
        # cut or corrupt the instructions. The exact text is already in this agent's prompt as Space instructions, so
        # the specialist gets it unchanged. The baseline stays the sanitized read, compared like every other form.
        from bowhead_core.config_copilot_chat_tools import _form_context

        raw = await reg.read_accessor(_form_context(ctx))
        fields["content"] = {**fields["content"], "value": raw["fields"]["content"]["value"]}
    for value in fields.values():
        if type(value.get("unset")) is bool:
            value["value_source"] = "default" if value["unset"] else "saved"
    choices = {key: value for key, value in _allowed_values(reg).items() if key in fields}
    if form_id == "user_language" and "output_language" in choices:
        admitted = allowed_answer_language_preferences()
        choices["output_language"] = [value for value in choices["output_language"] if value in admitted]
    schema = _read_schema(reg, fields, choices)
    actions = _actions(form_id, reg, binding, editable)
    return {
        "ok": True,
        "form_id": form_id,
        "fields": fields,
        "schema": schema,
        "guidance": reg.guidance,
        "patch_semantics": (
            "Omit unchanged fields. Explicit null is a typed value and must satisfy the schema. Objects and arrays replace the supplied field; preserve unrequested nested values."
            if reg.typed_patch
            else "Omit unchanged fields. Null is ignored, not a reset. Empty text clears only fields whose guidance permits it."
        ),
        "reset": {
            "fields": sorted(reg.reset_fields),
            "all": reg.reset_all,
            "semantics": "Use reset or reset_all explicitly; never use null to request reset.",
        },
        "page": DOMAINS[form_id].page,
        "review_page": reg.review_page,
        **({"revision": result["data"][reg.lite_revision_field]} if reg.lite_revision_field else {}),
        **({"parameter_profiles": result["data"]["parameter_profiles"]} if "parameter_profiles" in result["data"] else {}),
        **({"runtime_controls": result["data"]["runtime_controls"]} if form_id == "team_run_limits" and "runtime_controls" in result["data"] else {}),
        "field_constraints": _field_constraints(schema),
        "allowed_values": choices,
        "editable_fields": sorted(fields) if editable else [],
        "save_policy": _save_policy(form_id, binding),
        "actions": actions,
        "required_skill": FORM_SKILLS[form_id],
        "target": {
            "user_id": ctx.user_id,
            "team_id": ctx.team_id,
            **({"workspace_id": ctx.workspace_id, "workspace_name": result["data"].get("workspace_name")} if form_id in SPACE_FORMS else {}),
        },
        **(
            {
                "revision": result["data"]["revision"],
            }
            if form_id == "workspace_metadata"
            else {
                "revision": result["data"]["revision"],
                "patch_contract": "content is the complete new text; keep every line the user did not ask to change exactly as read.",
                # An archived Space keeps its instructions read-only for everyone until it is restored.
                "space_archived": bool(ctx.access_context.get("space_archived")),
            }
            if form_id == "space_instructions"
            else {}
        ),
    }


async def _open(args: dict[str, Any], ctx: ToolExecutionContext) -> dict[str, Any]:
    pages = {"workspace_i18n": "workspace_i18n", "workspace_metadata": "space_general"}
    if not ctx.config_lite_supported or args["form_id"] not in pages:
        return {"ok": False, "error": "configuration_editor_unavailable"}
    pointer = {"page": pages[args["form_id"]], "user_id": ctx.user_id, "team_id": ctx.team_id, "workspace_id": ctx.workspace_id}
    bus = getattr(ctx, "parent_bus", None)
    if bus is None or await bus.emit(make_event(_EVENT_CANVAS_OPEN, ctx.turn_id, {"turn_id": ctx.turn_id, "target": pointer})) is False:
        return {"ok": False, "error": "not_delivered"}
    return {
        "ok": True,
        "status": "open_requested",
        "target": pointer,
        "ui_status": "unacknowledged",
        "saved": False,
        "message": "The authorized Canvas open event was emitted. Browser rendering and review readiness are not acknowledged.",
    }


async def _propose(args: dict[str, Any], ctx: ToolExecutionContext) -> dict[str, Any]:
    from bowhead_core.config_copilot_chat_tools import _allowed_values, _propose_handler

    binding = _binding(ctx)
    form_id, patch = args["form_id"], args.get("patch", {})
    if form_id not in binding.baselines:
        return {"ok": False, "error": "configuration_read_required"}
    readable_fields = set(binding.baselines[form_id].get("fields", {})) & configuration_form_fields(form_id)
    resets = args.get("reset", [])
    if not isinstance(resets, list) or any(not isinstance(key, str) for key in resets):
        return {"ok": False, "error": "invalid_configuration_reset"}
    if not isinstance(patch, dict) or (not patch and not resets and not args.get("reset_all")) or (set(patch) | set(resets)) - readable_fields:
        return {"ok": False, "error": "invalid_configuration_fields"}
    if form_id == "user_language" and not binding.intent_quote:
        return {"ok": False, "error": "persistent_intent_required"}
    choices = _allowed_values(get_form(form_id))
    if form_id == "user_language":
        admitted = allowed_answer_language_preferences()
        choices["output_language"] = [value for value in choices.get("output_language", []) if value in admitted]
    if any(key in choices and value not in choices[key] for key, value in patch.items()):
        return {"ok": False, "error": "invalid_patch"}
    if form_id == "space_instructions":
        from bowhead_core.config_copilot_chat_tools import _echoes_sanitizer_marker

        if _echoes_sanitizer_marker(patch):
            return {"ok": False, "error": "invalid_patch", "message": "The text contains a display placeholder. Read again and copy the exact text."}
        if len(str(patch.get("content", "")).strip()) > MAX_CONTENT_CHARS:
            return {"ok": False, "error": "content_too_long", "max_chars": MAX_CONTENT_CHARS}
    if requirement := _require_skill(binding, form_id):
        return requirement
    receipt = await _propose_handler(
        args, ctx, expected_data=binding.baselines[form_id], prepare_only=True, emit_confirmation=not _saves_directly(binding, form_id)
    )
    receipt = {**receipt, "form_id": form_id, "saved": False}
    if receipt.get("ok"):
        binding.proposals.add(receipt["proposal_id"])
        receipt["status"] = "proposed"
    return receipt


async def _result(args: dict[str, Any], ctx: ToolExecutionContext, *, apply: bool = False) -> dict[str, Any]:
    from bowhead_core.config_copilot_chat_tools import _form_context, _proposal_writer_provider, emit_saved_card
    from bowhead_core.config_draft_store import KIND_LITE_PROPOSAL

    binding = _binding(ctx)
    store = _proposal_writer_provider() if _proposal_writer_provider else None
    if store is None:
        return {"ok": False, "error": "configuration_store_unavailable"}
    draft = await store.get_draft(args.get("proposal_id", ""), team_id=ctx.team_id, owner_user_id=ctx.user_id)
    if draft is None or draft.kind != KIND_LITE_PROPOSAL or draft.form_id != args["form_id"]:
        return {"ok": False, "error": "configuration_proposal_not_found"}
    if draft.form_id in SPACE_FORMS and draft.workspace_id != ctx.workspace_id:
        return {"ok": False, "error": "configuration_target_mismatch"}
    card_delivered: bool | None = None
    if apply:
        if draft.form_id != "user_language" and not _saves_directly(binding, draft.form_id):
            return {"ok": False, "error": "user_confirmation_required", "proposal_id": draft.id, "status": draft.status}
        if not binding.intent_quote or draft.id not in binding.proposals:
            return {"ok": False, "error": "persistent_intent_required"}
        if requirement := _require_skill(binding, draft.form_id):
            return requirement
        if draft.status == "proposed":
            reg = get_form(draft.form_id)
            if reg is None or reg.lite_applier is None:
                return {"ok": False, "error": "configuration_adapter_unavailable"}
            try:
                await reg.lite_applier(_form_context(ctx), draft.payload["rows"], "apply")
            except LiteApplyError as exc:
                return {"ok": False, "error": exc.code, "saved": False}
            transition = await store.transition(
                draft.id, team_id=ctx.team_id, owner_user_id=ctx.user_id, to_status="applied", from_statuses=("proposed",)
            )
            if transition.outcome not in {"ok", "replay"}:
                return {"ok": False, "error": "configuration_receipt_conflict", "status": "unknown"}
            draft = await store.get_draft(draft.id, team_id=ctx.team_id, owner_user_id=ctx.user_id)
            if draft.form_id == "personal_appearance" and draft.status == "applied":
                # The saved card is the user's Undo; its own receipt read stays authoritative.
                card_delivered = await emit_saved_card(ctx, draft)
    receipt = {"ok": True, "proposal_id": draft.id, "form_id": draft.form_id, "status": draft.status, "saved": draft.status == "applied"}
    if card_delivered is not None:
        receipt["undo_card_emitted"] = card_delivered
    return receipt


async def _space_creation_message(ctx: ToolExecutionContext, proposal_ids: set[str]) -> str:
    from bowhead_core.config_copilot_chat_tools import _proposal_writer_provider

    language = effective_output_language(bus=getattr(ctx, "parent_bus", None), language_context=getattr(ctx, "language_context", None))
    card_message, created_message = _SPACE_CREATION_MESSAGES[language]
    try:
        store = _proposal_writer_provider() if _proposal_writer_provider else None
        if store is None:
            return card_message
        for proposal_id in proposal_ids:
            draft = await store.get_draft(proposal_id, team_id=ctx.team_id, owner_user_id=ctx.user_id)
            if draft is None or draft.status != "applied":
                return card_message
            rows = draft.payload.get("result", {}).get("rows", [])
            if not rows or any(row.get("status") != "space_created" for row in rows):
                return card_message
    except Exception as exc:
        _log_failure("configuration_agent.space_creation_receipt_read_failed", "team_membership", TOOL_SUBMIT, exc)
        return card_message
    return created_message


async def _submit_handler(args: dict[str, Any], ctx: ToolExecutionContext) -> dict[str, Any]:
    from bowhead_core.subagent_return_tool import CTX_PAYLOAD_ATTR, TERMINAL_FLAG

    binding = _binding(ctx)
    if binding is None:
        return {"ok": False, "error": "configuration_execution_not_admitted"}
    message = args.get("message")
    if set(args) != {"message"} or not isinstance(message, str) or not message.strip():
        return {
            "ok": False,
            "error": "invalid_configuration_submission",
            "expected_arguments": {"message": "A non-empty receipt-based explanation of at most 2000 characters."},
            "message": "Call configuration_submit with only message. Do not pass form_id, proposal_id, status, saved or receipts.",
        }
    if len(message) > MAX_SUBMISSION_CHARS:
        return {
            "ok": False,
            "error": "invalid_configuration_submission",
            "reason": "message_too_long",
            "actual_chars": len(message),
            "max_chars": MAX_SUBMISSION_CHARS,
            "message": (
                f"Shorten message to at most {MAX_SUBMISSION_CHARS} characters, then call configuration_submit again. "
                "Briefly state the result and next review step; do not repeat field schemas or JSON. "
                "Existing receipts and the pending suggestion are preserved. Do not repeat reads or proposals."
            ),
        }
    forms = set(binding.baselines)
    for receipt in binding.receipts:
        if not receipt.get("ok"):
            continue
        if receipt.get("form_id") in FORM_SKILLS:
            forms.add(receipt["form_id"])
        page = receipt.get("target", {}).get("page")
        if page in {"workspace_i18n", "space_general"}:
            forms.add("workspace_metadata" if page == "space_general" else "workspace_i18n")
    for form_id in sorted(forms):
        if requirement := _require_skill(binding, form_id):
            return requirement
    if binding.space_creation_proposals:
        # Human confirmation can finish while the model is composing its reply.
        # For any result still in flight, only the card can safely give live status.
        message = await _space_creation_message(ctx, binding.space_creation_proposals)
    if summary := binding.membership_import_summary:
        language = effective_output_language(bus=getattr(ctx, "parent_bus", None), language_context=getattr(ctx, "language_context", None))
        template, card_message = _MEMBERSHIP_IMPORT_MESSAGES[language]
        if summary.get("is_removal"):
            template = _MEMBERSHIP_REMOVAL_MESSAGES[language]
        has_changes = any(summary.get(key) for key in ("team_enrollments", "space_grants", "space_removals", "team_removals", "space_archives"))
        next_step = card_message if has_changes else _MEMBERSHIP_NO_CHANGES_MESSAGES[language]
        preview_message = f"{template.format_map({'planned_space_count': 0, **summary})} {next_step}"
        message = f"{message}\n\n{preview_message}" if binding.space_creation_proposals else preview_message
    if binding.space_archive_status:
        language = effective_output_language(bus=getattr(ctx, "parent_bus", None), language_context=getattr(ctx, "language_context", None))
        pending, archived, no_changes = _SPACE_ARCHIVE_MESSAGES[language]
        archive_message = {"awaiting_confirmation": pending, "already_archived": archived, "no_changes": no_changes}[binding.space_archive_status]
        message = f"{message}\n\n{archive_message}" if binding.space_creation_proposals or binding.membership_import_summary else archive_message
    if binding.space_member_add_status:
        language = effective_output_language(bus=getattr(ctx, "parent_bus", None), language_context=getattr(ctx, "language_context", None))
        card_message, no_changes_message = _SPACE_MEMBER_ADD_MESSAGES[language]
        add_message = no_changes_message if binding.space_member_add_status == "no_changes" else card_message
        if binding.space_creation_proposals or binding.space_archive_status or binding.membership_import_summary:
            message = f"{message}\n\n{add_message}"
        else:
            message = add_message
    binding.finished = True
    binding.message = message
    setattr(ctx, CTX_PAYLOAD_ATTR, {"delivery_surface": "chat", "exec_summary": message})
    return {"ok": True, TERMINAL_FLAG: True, "message": message, "receipts": binding.receipts}


def configuration_agent_result(child: ToolExecutionContext) -> dict[str, Any]:
    """Collect specialist receipts without a Lead settings operation."""
    binding = getattr(child, _BINDING_ATTR, None)
    if type(binding) is not ConfigurationAgentBinding:
        return {"ok": False, "error": "configuration_submission_missing"}
    receipts = copy.deepcopy(binding.receipts)
    if not binding.finished:
        return {"ok": False, "error": "configuration_submission_missing", "receipts": receipts}
    return {"ok": True, "message": binding.message, "receipts": receipts}


def _compact_receipt(receipt: dict[str, Any], form_id: str | None) -> dict[str, Any]:
    """Receipts reach Lead; long Space instructions text is replaced by its length (the specialist kept the text)."""
    if form_id != "space_instructions":
        return receipt
    content = receipt.get("fields", {}).get("content") if isinstance(receipt.get("fields"), dict) else None
    if isinstance(content, dict) and isinstance(content.get("value"), str):
        content["value"] = f"<{len(content['value'])} characters>"
    for row in receipt.get("rows") or []:
        for key in ("from", "to"):
            if isinstance(row, dict) and isinstance(row.get(key), str):
                row[key] = f"<{len(row[key])} characters>"
    return receipt


def _is_access_denial(exc: BaseException) -> bool:
    """Denials from the access resolver: permission, entitlement or a 4xx domain refusal. Anything else is a service fault."""
    from bowhead_core.entitlements import EntitlementDenied

    status = getattr(exc, "status_code", None)
    return isinstance(exc, (PermissionError, EntitlementDenied)) or (isinstance(status, int) and 400 <= status < 500)


def _log_failure(event: str, form_id: str, tool: str, exc: BaseException) -> str:
    """Log a safe failure record and return its diagnostic reference.

    Only the exception type and innermost call site are logged, never the message, which may carry stored values.
    A SQLite failure keeps the reference its own diagnostic log already used.
    """
    diagnostic_id = getattr(exc, "bowhead_diagnostic_id", None) or uuid.uuid4().hex
    frames = traceback.extract_tb(exc.__traceback__)
    callsite = f"{Path(frames[-1].filename).name}:{frames[-1].lineno}" if frames else "unknown"
    logger.error(
        "%s tool=%s form=%s exception_type=%s callsite=%s diagnostic_id=%s", event, tool, form_id, type(exc).__name__, callsite, diagnostic_id
    )
    return diagnostic_id


def register_configuration_agent_tools(registry: ToolRegistry, *, access_resolver: AccessResolver | None = None) -> None:

    def guarded(handler, *, write=False, record=False, tool="", reads_any_form=False):
        # `reads_any_form`: a read that a Lead binding does not limit; a selected settings Canvas still does.
        async def execute(args, ctx):
            binding = _binding(ctx)
            form_id = args.get("form_id")
            if binding is None:
                return {"ok": False, "error": "configuration_execution_not_admitted"}
            if form_id not in SUPPORTED_FORMS:
                return {"ok": False, "error": "configuration_form_not_admitted"}
            if binding.form_id and binding.form_id != form_id and (_canvas_bound(ctx, binding) or not reads_any_form):
                recovery = (
                    _selected_canvas_recovery(binding.form_id, form_id)
                    if _canvas_bound(ctx, binding)
                    else _bound_run_recovery(binding.form_id, form_id)
                )
                return {"ok": False, "error": "configuration_form_not_admitted", **recovery}
            if form_plugin_disabled(ctx, form_id):
                return {"ok": False, "error": "configuration_form_unavailable"}
            rejection = await validate_settings_target(ctx, form_id)
            if rejection is not None:
                return rejection
            if access_resolver is None:
                return {"ok": False, "error": "configuration_access_unavailable"}
            try:
                ctx.access_context = await access_resolver(ctx, form_id, write)
            except Exception as exc:
                detail = getattr(exc, "detail", None)
                if getattr(exc, "status_code", None) == 409 and isinstance(detail, dict) and detail.get("code") == "workspace_archived":
                    return {
                        "ok": False,
                        "error": "workspace_archived",
                        "message": "Restore the Space before editing its settings, then request a fresh preview.",
                    }
                if _is_access_denial(exc):
                    return {"ok": False, "error": "configuration_access_denied"}
                return {
                    "ok": False,
                    "error": "configuration_access_unavailable",
                    "diagnostic_id": _log_failure("configuration_agent.access_check_failed", form_id, tool, exc),
                    "message": (
                        "Settings permissions could not be checked because of a service problem; this is not a permission denial. "
                        "No setting changed. Ask the user to try again shortly and to give the diagnostic reference to an "
                        "administrator if it keeps failing."
                    ),
                }
            if write and ctx.access_context.get("configuration_readonly"):
                return {"ok": False, "error": "permission_denied"}
            try:
                return await handler(args, ctx)
            except Exception as exc:
                return {
                    "ok": False,
                    "error": "configuration_operation_failed",
                    "status": "unknown",
                    "diagnostic_id": _log_failure("configuration_agent.operation_failed", form_id, tool, exc),
                    "message": (
                        "This operation stopped with an internal error, so its effect is unknown. Ask the user to check the "
                        "setting before trying again and to give the diagnostic reference to an administrator if it keeps failing."
                    ),
                }

        async def with_receipt(args, ctx):
            receipt = await execute(args, ctx)
            binding = _binding(ctx)
            if record and binding is not None:
                binding.receipts.append(_compact_receipt(copy.deepcopy(receipt), args.get("form_id")))
            return receipt

        return with_receipt

    async def discover(args, ctx):
        binding = _binding(ctx)
        if binding is None:
            return {"ok": False, "error": "configuration_execution_not_admitted"}
        entries = []
        unavailable = []
        # A Lead binding lists every form, the bound one first; a selected settings Canvas lists only its own.
        ordered = sorted(DOMAINS.items(), key=lambda entry: entry[0] != binding.form_id)
        for form_id, domain in ordered:
            if (binding.form_id and binding.form_id != form_id and _canvas_bound(ctx, binding)) or form_plugin_disabled(ctx, form_id):
                continue
            if get_form(form_id) is None:
                continue

            # Reuse the exact read admission without changing execution baselines or requiring a method read.
            async def describe(_args, scoped, form_id=form_id, domain=domain):
                from bowhead_core.config_copilot_chat_tools import _proposable, _readable

                reg = get_form(form_id)
                if not _readable(reg, scoped.access_context)[0]:
                    return {"ok": False}
                editable = (
                    _proposable(reg, scoped.access_context)
                    and not scoped.access_context.get("configuration_readonly")
                    and scoped.config_lite_supported
                )
                if form_id == "user_language" and not binding.intent_quote:
                    editable = False
                if form_id == "space_instructions" and not scoped.access_context.get("space_instructions_editable"):
                    editable = False
                actions = _actions(form_id, reg, binding, editable)
                return {
                    "ok": True,
                    "form_id": form_id,
                    "scope": domain.scope,
                    "page": domain.page,
                    "description": domain.description,
                    "required_skill": domain.skill,
                    # Field names only: the JSON Schema with descriptions and limits comes from configuration_read.
                    "fields": sorted(configuration_form_fields(form_id)),
                    "guidance": reg.guidance,
                    "review_page": reg.review_page,
                    "reset": {"fields": sorted(reg.reset_fields), "all": reg.reset_all},
                    "actions": actions,
                }

            result = await guarded(describe, tool="configuration_list", reads_any_form=True)({"form_id": form_id}, ctx)
            if result.get("ok"):
                entries.append(result)
            elif result.get("error") == "configuration_access_unavailable" and "diagnostic_id" in result:
                # A service fault is not a denial; report it instead of silently dropping the form.
                unavailable.append({"form_id": form_id, "error": result["error"], "diagnostic_id": result["diagnostic_id"]})
        if unavailable:
            return {"ok": True, "forms": entries, "unavailable": unavailable, "message": _LIST_UNAVAILABLE_MESSAGE}
        return {"ok": True, "forms": entries}

    form = {
        "type": "string",
        "enum": sorted(SUPPORTED_FORMS),
        "description": ("Use configuration_list to discover current caller-authorized domains. A selected original page fixes the form."),
    }
    specs = [
        (
            "configuration_list",
            "Discover available configuration domains, field names, guidance, original pages and permissions for the actual caller. "
            "Read a form for its schema, field descriptions and limits.",
            {},
            [],
            discover,
        ),
        (
            "configuration_read",
            "Read current settings, registered JSON Schema with field descriptions and constraints, guidance, permitted values and caller permissions. "
            "Use this contract for fields and patches; values include default/saved provenance, not storage history. "
            "Do not read unrelated settings to handle an unsupported interface-language request or an unspecified language request.",
            {"form_id": form},
            ["form_id"],
            guarded(_read, record=True, tool="configuration_read", reads_any_form=True),
        ),
        (
            "configuration_open",
            "Request the original authorized settings editor in Canvas. Event delivery does not acknowledge browser rendering or save settings.",
            {"form_id": form},
            ["form_id"],
            guarded(_open, write=True, record=True, tool="configuration_open"),
        ),
        (
            "configuration_propose",
            "Persist a sparse suggestion for review against the previous read. The suggestion is saved; canonical settings remain unchanged until confirmation.",
            {
                "form_id": form,
                "patch": {"type": "object", "additionalProperties": True},
                "reset": {"type": "array", "items": {"type": "string"}, "uniqueItems": True},
                "reset_all": {"type": "boolean"},
            },
            ["form_id"],
            guarded(_propose, write=True, record=True, tool="configuration_propose"),
        ),
        (
            "configuration_apply",
            "Save an explicitly requested persistent language preference. Other domains require the user's confirmation.",
            {"form_id": form, "proposal_id": {"type": "string"}},
            ["form_id", "proposal_id"],
            guarded(lambda args, ctx: _result(args, ctx, apply=True), write=True, record=True, tool="configuration_apply"),
        ),
        (
            "configuration_result",
            "Read the caller-owned proposal's actual status. Proposed does not mean saved.",
            {"form_id": form, "proposal_id": {"type": "string"}},
            ["form_id", "proposal_id"],
            guarded(_result, record=True, tool="configuration_result"),
        ),
        (
            TOOL_SUBMIT,
            "Mandatory final delivery for every outcome, including read-only, errors and suggestions awaiting user confirmation. "
            "Call immediately when the requested work is done; plain assistant text is not delivery. "
            "Pass only a concise message of at most 2000 characters, grounded in actual Tool receipts; do not repeat schemas or full JSON. "
            "Label current values default or saved without inferring past choices. "
            "For a pending suggestion, say it is saved for review and settings have not changed. "
            "For a clear unsupported request, state the limit briefly without offering other settings or follow-up work. "
            "For unspecified language, ask which setting before reading or suggesting. This does not save settings or confirm a suggestion.",
            {"message": {"type": "string", "minLength": 1, "maxLength": MAX_SUBMISSION_CHARS}},
            ["message"],
            _submit_handler,
        ),
    ]
    for name, description, properties, required, handler in specs:
        registry.register(
            ToolSpec(
                schema=ToolSchema(
                    name=name,
                    description=description,
                    input_schema={"type": "object", "properties": properties, "required": required, "additionalProperties": False},
                ),
                handler=handler,
                allowed_for_roles=frozenset({"analyst"}),
                needs_approval=False,
                risk_level="low",
                effect_spec=TOOL_EFFECT_READ_ONLY
                if name in {"configuration_list", "configuration_read", "configuration_result"}
                else TOOL_EFFECT_NONE
                if name in {"configuration_open", TOOL_SUBMIT}
                else None,
            )
        )
