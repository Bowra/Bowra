"""scheduled_job_create — conversational routine creation (Lead tool, flag-gated, default OFF).

The Lead calls this when the user clearly expresses a recurring schedule ("每天早上跑…"). It shapes the
arguments and hands them to ``ctx.scheduled_job_creator``: the Gateway's creation path that the
Scheduled tasks page's create route also uses, so both store the same job (Space write access, licence,
Datarc workspace and public entry snapshots, workflow binding). It returns a human-readable schedule the
Lead MUST echo back for the user to confirm. Create-only; managing tasks is the Scheduled tasks page.
Contract: docs/scheduled-task-design.md.
"""

from __future__ import annotations

import json
import logging
import os
from typing import Any

from bowhead_router.types import ToolSchema

from bowhead_core.scheduler_loop import MANUAL_CRON, cron_validation_error
from bowhead_core.tool_registry import ToolRegistry, ToolSpec

logger = logging.getLogger(__name__)

_FLAG = "BOWHEAD_SCHEDULED_JOB_TOOL"
_MAX_EMAILS = 5
_MAX_QUERY_CHARS = 2000

# python weekday order (Mon..Sun) — cron dow W maps to (W-1)%7
_WEEKDAYS_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
# Used when the user names no zone and the turn has no viewer zone (IM, scheduled, older clients).
_FALLBACK_TZ = "Asia/Shanghai"
_CRON_HINT = "改用这些写法之一：每小时/每天/工作日/每周/每月/每季度/每年，或 @manual（最短间隔 1 小时）"


class ScheduledJobCreateRefused(Exception):
    """The shared creation path refused the job.

    ``code`` is the stable scheduled error code the Scheduled tasks page shows for the same refusal;
    ``message`` is its catalog text. Neither carries raw values.
    """

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(code)
        self.code = code
        self.message = message or code


def scheduled_job_tool_enabled() -> bool:
    return os.environ.get(_FLAG, "").strip().lower() in {"1", "true", "yes", "on"}


def _cron_day_cn(dom: str) -> str | None:
    if dom == "L":
        return "最后一天"
    if dom.isdigit() and 1 <= int(dom) <= 31:
        return f"{int(dom)} 日"
    return None


def _human_schedule(cron: str, tz: str) -> str:
    """Read a cron back in Chinese for the confirmation (aligned with the frontend cronToHuman).

    A form it does not recognise comes back as written; it never guesses.
    """
    c = cron.strip()
    if c == MANUAL_CRON:
        return "手动（仅手动触发）"
    parts = c.split()
    if len(parts) != 5:
        return c
    minute, hour, dom, mon, dow = parts
    every_day = dom == "*" and mon == "*"
    if hour == "*" or minute == "*" or minute.startswith("*/"):
        if not (every_day and dow == "*"):
            return c
        if minute == "*" and hour == "*":
            return "每分钟"
        if minute.startswith("*/") and hour == "*":
            return f"每 {minute[2:]} 分钟"
        if minute.isdigit() and hour == "*":
            return "每小时" if int(minute) == 0 else f"每小时第 {int(minute)} 分"
        return c
    if not (hour.isdigit() and minute.isdigit()):
        return c
    hhmm = f"{int(hour):02d}:{int(minute):02d}"
    if every_day:
        if dow == "*":
            return f"每天 {hhmm}"
        if dow == "1-5":
            return f"工作日 {hhmm}"
        if dow.isdigit():
            return f"每{_WEEKDAYS_CN[(int(dow) - 1) % 7]} {hhmm}"
        return c
    # A day of month together with a weekday means either one in cron, so read it back as written.
    day = _cron_day_cn(dom)
    if dow != "*" or day is None:
        return c
    sep = " " if dom != "L" else ""
    if mon == "*":
        return f"每月{sep}{day} {hhmm}"
    months_raw = mon.split(",")
    if not all(m.isdigit() and 1 <= int(m) <= 12 for m in months_raw):
        return c
    months = sorted({int(m) for m in months_raw})
    if len(months) == 1:
        return f"每年 {months[0]} 月{sep}{day} {hhmm}"
    if len(months) == 4 and all(b - a == 3 for a, b in zip(months, months[1:], strict=False)):
        return f"每季度（{'/'.join(str(m) for m in months)} 月）{day} {hhmm}"
    return f"每年 {'、'.join(str(m) for m in months)} 月{sep}{day} {hhmm}"


def _bound_workflow(recipe_ref: Any) -> tuple[str | None, str | None]:
    """The stored binding's form, and its name when the form stores a skill name (a Team Agent stores an id)."""
    if not isinstance(recipe_ref, str) or not recipe_ref.strip():
        return (None, None)
    try:
        ref = json.loads(recipe_ref)
    except ValueError:
        return (None, None)
    form = ref.get("form") if isinstance(ref, dict) else None
    if not isinstance(form, str) or not form:
        return (None, None)
    name = ref.get("id_or_name")
    if form in {"personal_skill", "team_skill"} and isinstance(name, str) and name.strip():
        return (form, name.strip())
    return (form, None)


def _refusal_result(exc: ScheduledJobCreateRefused) -> dict[str, Any]:
    result: dict[str, Any] = {"ok": False, "error_code": exc.code, "error": exc.message}
    if exc.code == "scheduled_invalid_cron":
        result["hint"] = _CRON_HINT
    elif exc.code.startswith("scheduled_recipe") or exc.code.startswith("agent_"):
        # The catalog text describes a paused task; at creation nothing was saved.
        result["error"] = "The workflow in recipe_ref is not a saved workflow this user can use, so no task was created."
        result["hint"] = "让用户在定时任务页的编辑抽屉里选择流程，或先确认流程名和可见性"
    return result


async def _handler(args: dict[str, Any], ctx: Any) -> Any:
    create = getattr(ctx, "scheduled_job_creator", None)
    if create is None:
        return {"ok": False, "error": "scheduled task creation is not configured on this server"}
    uid = getattr(ctx, "user_id", None) or ""
    ws = getattr(ctx, "workspace_id", None) or ""
    if not uid or not ws:
        return {"ok": False, "error": "no user_id / workspace_id in context"}

    name = str(args.get("name") or "").strip()
    cron = str(args.get("cron") or "").strip()
    query = str(args.get("query") or "").strip()
    if not (name and cron and query):
        return {"ok": False, "error": "name, cron, query are all required"}
    if len(name) > 60:
        return {"ok": False, "error": "name too long (max 60)"}
    if len(query) > _MAX_QUERY_CHARS:
        return {"ok": False, "error": f"query too long (max {_MAX_QUERY_CHARS} chars)"}
    # The creation path rejects the same cron with a bare code; this names the reason the model can fix.
    cron_err = cron_validation_error(cron)
    if cron_err:
        return {"ok": False, "error": cron_err, "hint": _CRON_HINT}

    # Unspecified zone: the zone of the viewer who asked in this turn (admitted with the turn),
    # else the long-standing server default. An explicit zone from the user always wins.
    from bowhead_core.model_clock import request_time_zone_name, turn_time_zone_name

    tz = str(args.get("tz") or request_time_zone_name(ctx) or turn_time_zone_name() or _FALLBACK_TZ)
    strategy = str(args.get("session_strategy") or "fresh")
    # Check the address format here. The scheduled runner checks Team membership at delivery.
    emails = [e for e in (str(x).strip() for x in (args.get("notify_emails") or [])) if "@" in e and "." in e.rsplit("@", 1)[-1]][:_MAX_EMAILS]
    notify = {"email": emails, "deliver_on_success": True} if emails else {}
    # Never accept model-invented names: the creation path resolves the ref to an accessible saved
    # workflow or refuses the whole task, since a wrong workflow would run unattended as the owner.
    raw_ref = args.get("recipe_ref")
    recipe_ref = raw_ref if isinstance(raw_ref, dict) and raw_ref else None

    try:
        job = await create(
            user_id=uid,
            workspace_id=ws,
            name=name,
            cron=cron,
            query=query,
            tz=tz,
            session_strategy=strategy,
            notify_channels=notify,
            recipe_ref=recipe_ref,
        )
    except ScheduledJobCreateRefused as exc:
        logger.info("scheduled_job_create.refused code=%s", exc.code)
        return _refusal_result(exc)
    except Exception as exc:
        logger.warning("scheduled_job_create.failed error_type=%s", type(exc).__name__)
        return {
            "ok": False,
            "error_code": "scheduled_job_create_failed",
            "error": "The task may not have been created. Ask the user to check the Scheduled tasks page before trying again.",
        }

    bound_form, bound_name = _bound_workflow(getattr(job, "recipe_ref", None))
    bound = bound_form is not None
    human = _human_schedule(cron, tz)
    return {
        "ok": True,
        "job_id": job.id,
        "name": name,
        "human_schedule": human,
        "next_run_at": getattr(job, "next_run_at", None),
        "bound_workflow": bound,
        # Structured facts for the chat card (step_facts `scheduled_job_created`); addresses stay out.
        "cron": cron,
        "tz": tz,
        "session_strategy": strategy,
        "notify_email_count": len(emails),
        "bound_form": bound_form,
        "bound_name": bound_name,
        "message": (
            f"已创建定时任务「{name}」，{human}（{tz}）"
            + ("，并绑定了指定的固化流程" if bound else "")
            + "。请把这个时间读给用户确认。用户可以在左侧导航的「定时任务」页查看、修改、暂停或删除它。"
        ),
    }


def register_scheduled_job_tool(tool_registry: ToolRegistry) -> bool:
    """Register scheduled_job_create (flag-gated, default OFF). Returns True if registered."""
    if not scheduled_job_tool_enabled():
        return False
    tool_registry.register(
        ToolSpec(
            schema=ToolSchema(
                name="scheduled_job_create",
                description=(
                    "把用户的分析需求保存为一个【定时任务/routine】，到点在云端自动跑并把结果送达。\n"
                    "仅在用户【明确表达周期 + 时间】时调用（如“每天早上9点跑昨日GMV发我邮箱”）；"
                    "含糊（“以后还要看”）不要调，先 clarification_ask 问清时间/范围/邮箱。\n"
                    "cron 由你从自然语言生成：每小时=`0 * * * *`；每天HH:MM=`MM HH * * *`；"
                    "工作日HH:MM=`MM HH * * 1-5`；每周W HH:MM=`MM HH * * W`(周日=0..周六=6)；"
                    "每月D日HH:MM=`MM HH D * *`，每月最后一天=`MM HH L * *`；"
                    "每季度=`MM HH D 1,4,7,10 *`（季度第二个月=2,5,8,11，第三个月=3,6,9,12）；"
                    "每年M月D日HH:MM=`MM HH D M *`；手动=`@manual`。"
                    "日期写 29–31 时，没有这一天的月份不会运行，月底请用 `L`。"
                    "最短间隔 1 小时（sub-hourly 会被拒）。\n"
                    "返回 {ok, job_id, human_schedule, next_run_at, message, …}；失败 ok=false+error_code+error。"
                    "建成后聊天里会出一张任务卡片（名称、频率、下次运行、去定时任务页的按钮）。\n"
                    "成功后【必须】把 human_schedule + 下次运行时间读给用户确认，不要默默建完。"
                ),
                input_schema={
                    "type": "object",
                    "properties": {
                        "name": {"type": "string", "description": "任务名（≤60 字）"},
                        "query": {"type": "string", "description": "要定时执行的自然语言分析查询"},
                        "cron": {"type": "string", "description": "CRON 表达式或 @manual（见上映射）"},
                        "tz": {
                            "type": "string",
                            "description": "IANA 时区；仅在用户明确指定时填写，省略则使用本轮提问用户的浏览器时区（取不到时 Asia/Shanghai）",
                        },
                        "session_strategy": {
                            "type": "string",
                            "enum": ["fresh", "anchor"],
                            "description": "fresh=每次独立报告(默认)；anchor=续同一会话",
                        },
                        "notify_emails": {"type": "array", "items": {"type": "string"}, "description": "跑完投递摘要+链接的邮箱（可选，≤5）"},
                        "recipe_ref": {
                            "type": "object",
                            "description": (
                                "绑定一份【已固化的流程】，到点按它的步骤执行（可选）。"
                                "只有当用户明确指名要用某个已存在的流程时才填，"
                                "且必须是你在本轮里真实看到过的流程（如 skill_list 的结果）——"
                                "**不要凭印象编名字**；不确定就不填，让用户去定时任务页里选。"
                            ),
                            "properties": {
                                "form": {"type": "string", "enum": ["personal_skill", "team_skill", "team_subagent"]},
                                "id_or_name": {"type": "string"},
                            },
                            "required": ["form", "id_or_name"],
                        },
                    },
                    "required": ["name", "query", "cron"],
                },
            ),
            handler=_handler,
            risk_level="low",
            needs_approval=False,
            allowed_for_roles=frozenset({"lead"}),
        )
    )
    logger.info("scheduled_job_create.registered (flag on)")
    return True
