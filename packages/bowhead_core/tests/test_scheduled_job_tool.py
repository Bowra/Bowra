"""scheduled_job_create tool (routines ⑥ — flag-gated conversational create)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

from bowhead_core.scheduled_job_tool import (
    ScheduledJobCreateRefused,
    _handler,
    _human_schedule,
    register_scheduled_job_tool,
    scheduled_job_tool_enabled,
)


def _run(coro):
    return asyncio.run(coro)


class _Creator:
    """Stands in for the Gateway's shared creation path (tested in test_scheduled_job_creator.py)."""

    def __init__(self, *, next_run_at="2027-01-01T01:00:00+00:00", refuse=None, recipe_ref=None) -> None:
        self.calls: list[dict] = []
        self._next_run_at = next_run_at
        self._refuse = refuse
        self._recipe_ref = recipe_ref

    async def __call__(self, **fields):
        self.calls.append(fields)
        if self._refuse is not None:
            raise self._refuse
        return SimpleNamespace(id="sj_test", next_run_at=self._next_run_at, recipe_ref=self._recipe_ref)


def _ctx(creator, uid="u1", ws="w1"):
    return SimpleNamespace(scheduled_job_creator=creator, user_id=uid, workspace_id=ws)


def test_human_schedule():
    assert _human_schedule("0 9 * * *", "Asia/Shanghai") == "每天 09:00"
    assert _human_schedule("30 8 * * 1-5", "Asia/Shanghai") == "工作日 08:30"
    assert _human_schedule("0 9 * * 1", "Asia/Shanghai") == "每周一 09:00"
    assert _human_schedule("0 * * * *", "Asia/Shanghai") == "每小时"
    assert _human_schedule("@manual", "Asia/Shanghai").startswith("手动")


def test_human_schedule_reads_day_of_month_and_month():
    """116 (2026-12-07): `0 9 1 * *` was read back as 每天 09:00, so the model asked the user to check."""
    assert _human_schedule("0 9 1 * *", "Asia/Shanghai") == "每月 1 日 09:00"
    assert _human_schedule("0 9 L * *", "Asia/Shanghai") == "每月最后一天 09:00"
    assert _human_schedule("0 9 1 1,4,7,10 *", "Asia/Shanghai") == "每季度（1/4/7/10 月）1 日 09:00"
    assert _human_schedule("30 8 L 3,6,9,12 *", "Asia/Shanghai") == "每季度（3/6/9/12 月）最后一天 08:30"
    assert _human_schedule("0 9 1 1 *", "Asia/Shanghai") == "每年 1 月 1 日 09:00"
    assert _human_schedule("0 9 15 1,7 *", "Asia/Shanghai") == "每年 1、7 月 15 日 09:00"


def test_human_schedule_returns_unrecognised_forms_as_written():
    # A day together with a weekday means either one in cron; an hourly cron limited to a day is not hourly.
    for cron in ("0 9 1 * 1", "0 * 1 * *", "0 9 1-7 * *", "0 9 * 1 *"):
        assert _human_schedule(cron, "Asia/Shanghai") == cron


def test_create_ok():
    creator = _Creator()
    r = _run(_handler({"name": "每日GMV", "query": "昨日GMV", "cron": "0 9 * * *", "notify_emails": ["a@x.com"]}, _ctx(creator)))
    assert r["ok"] is True and r["job_id"] == "sj_test"
    assert r["human_schedule"] == "每天 09:00" and r["next_run_at"] == "2027-01-01T01:00:00+00:00"
    assert "「定时任务」页" in r["message"]  # the model names the real place instead of guessing one
    (call,) = creator.calls
    assert call["user_id"] == "u1" and call["workspace_id"] == "w1" and call["name"] == "每日GMV"
    assert call["notify_channels"] == {"email": ["a@x.com"], "deliver_on_success": True}  # dict, not array
    assert call["recipe_ref"] is None


def test_subhourly_rejected():
    creator = _Creator()
    r = _run(_handler({"name": "x", "query": "q", "cron": "* * * * *"}, _ctx(creator)))
    assert r["ok"] is False and "sub-hourly" in r["error"]
    assert creator.calls == []  # not created


def test_manual_no_next_run():
    r = _run(_handler({"name": "x", "query": "q", "cron": "@manual"}, _ctx(_Creator(next_run_at=None))))
    assert r["ok"] is True and r["next_run_at"] is None and "手动" in r["human_schedule"]


def test_missing_creator_and_fields():
    bad = _run(_handler({"name": "x", "query": "q", "cron": "0 9 * * *"}, _ctx(None)))
    assert bad["ok"] is False and "not configured" in bad["error"]
    creator = _Creator()
    no_name = _run(_handler({"name": "", "query": "q", "cron": "0 9 * * *"}, _ctx(creator)))
    assert no_name["ok"] is False and creator.calls == []


def test_refusal_keeps_the_page_code_and_adds_a_hint():
    refused = ScheduledJobCreateRefused("scheduled_job_limit_reached", "The active routine limit has been reached.")
    r = _run(_handler({"name": "x", "query": "q", "cron": "0 9 * * *"}, _ctx(_Creator(refuse=refused))))
    assert r == {"ok": False, "error_code": "scheduled_job_limit_reached", "error": "The active routine limit has been reached."}


def test_binding_refusal_says_nothing_was_created():
    refused = ScheduledJobCreateRefused("scheduled_recipe_lost", "The workflow bound to this routine was deleted, so the routine was paused.")
    r = _run(
        _handler(
            {"name": "x", "query": "q", "cron": "0 9 * * *", "recipe_ref": {"form": "personal_skill", "id_or_name": "guessed"}},
            _ctx(_Creator(refuse=refused)),
        )
    )
    assert r["ok"] is False and r["error_code"] == "scheduled_recipe_lost"
    assert "no task was created" in r["error"] and "paused" not in r["error"]
    assert "定时任务页" in r["hint"]


def test_unexpected_failure_hides_the_raw_error():
    r = _run(_handler({"name": "x", "query": "q", "cron": "0 9 * * *"}, _ctx(_Creator(refuse=RuntimeError("db path /secret")))))
    assert r["ok"] is False and r["error_code"] == "scheduled_job_create_failed"
    assert "/secret" not in r["error"]


def test_flag_gate(monkeypatch):
    monkeypatch.delenv("BOWHEAD_SCHEDULED_JOB_TOOL", raising=False)
    assert scheduled_job_tool_enabled() is False

    class _Reg:
        def __init__(self) -> None:
            self.n = 0

        def register(self, _spec) -> None:
            self.n += 1

    reg = _Reg()
    assert register_scheduled_job_tool(reg) is False and reg.n == 0  # OFF → not registered
    monkeypatch.setenv("BOWHEAD_SCHEDULED_JOB_TOOL", "1")
    assert scheduled_job_tool_enabled() is True
    assert register_scheduled_job_tool(reg) is True and reg.n == 1  # ON → registered


# ─── scheduled-recipe-runs S1: bind solidified workflows ──────────────────
# Resolution and refusal of the ref live in the shared creation path (test_scheduled_job_creator.py).


def test_recipe_ref_is_passed_on_and_read_back():
    creator = _Creator(recipe_ref='{"form": "personal_skill", "id_or_name": "weekly-report"}')
    ref = {"form": "personal_skill", "id_or_name": "weekly-report"}
    r = _run(_handler({"name": "周报", "query": "出周报", "cron": "0 20 * * 5", "recipe_ref": ref}, _ctx(creator)))
    assert r["ok"] is True and r["bound_workflow"] is True
    assert "固化流程" in r["message"], "a bound workflow is read back for the user to confirm"
    assert creator.calls[0]["recipe_ref"] == ref


def test_result_carries_the_card_facts_without_addresses():
    """The chat card is built from these fields (step_facts `scheduled_job_created`)."""
    r = _run(
        _handler(
            {"name": "月度复盘", "query": "q", "cron": "0 9 1 * *", "tz": "Asia/Shanghai", "notify_emails": ["a@x.com", "b@x.com"]},
            _ctx(_Creator()),
        )
    )
    assert {key: r[key] for key in ("cron", "tz", "session_strategy", "notify_email_count", "bound_form", "bound_name")} == {
        "cron": "0 9 1 * *",
        "tz": "Asia/Shanghai",
        "session_strategy": "fresh",
        "notify_email_count": 2,
        "bound_form": None,
        "bound_name": None,
    }
    assert "a@x.com" not in str(r)


def test_bound_skill_is_named_but_a_team_agent_id_is_not():
    skill = _Creator(recipe_ref='{"form": "team_skill", "id_or_name": "季度复盘"}')
    r = _run(_handler({"name": "季报", "query": "q", "cron": "0 9 1 1,4,7,10 *"}, _ctx(skill)))
    assert (r["bound_form"], r["bound_name"]) == ("team_skill", "季度复盘")
    agent = _Creator(recipe_ref='{"form": "team_subagent", "id_or_name": "tsa_123"}')
    r = _run(_handler({"name": "季报", "query": "q", "cron": "0 9 1 1,4,7,10 *"}, _ctx(agent)))
    assert (r["bound_form"], r["bound_name"]) == ("team_subagent", None)


def test_unbound_create_unchanged():
    r = _run(_handler({"name": "普通", "query": "q", "cron": "0 9 * * *"}, _ctx(_Creator())))
    assert r["ok"] is True and r.get("bound_workflow") is False


# ── default zone: the asking viewer's zone when the user names none ────────────


def _created_tz(args, ctx):
    r = _run(_handler({"name": "每日GMV", "query": "昨日GMV", "cron": "0 9 * * *", **args}, ctx))
    assert r["ok"] is True
    return ctx.scheduled_job_creator.calls[-1]["tz"], r["message"]


def test_unspecified_zone_defaults_to_the_turn_viewer_zone():
    from bowhead_core.language_context import LanguageContext

    ctx = _ctx(_Creator())
    ctx.language_context = LanguageContext().with_time_zone("Europe/Berlin")
    tz, message = _created_tz({}, ctx)
    assert tz == "Europe/Berlin"
    assert "（Europe/Berlin）" in message  # the confirmation read back to the user names it


def test_unspecified_zone_reads_the_bound_turn_clock():
    from bowhead_core.model_clock import viewer_clock_scope

    with viewer_clock_scope("America/Los_Angeles"):
        tz, _ = _created_tz({}, _ctx(_Creator()))
    assert tz == "America/Los_Angeles"


def test_explicit_zone_wins_over_the_viewer_zone():
    from bowhead_core.language_context import LanguageContext

    ctx = _ctx(_Creator())
    ctx.language_context = LanguageContext().with_time_zone("Europe/Berlin")
    assert _created_tz({"tz": "Asia/Tokyo"}, ctx)[0] == "Asia/Tokyo"


def test_without_a_viewer_zone_the_server_default_stays():
    """IM, scheduled and older-client turns admit no zone."""
    assert _created_tz({}, _ctx(_Creator()))[0] == "Asia/Shanghai"
