"""Finding results of the user's earlier conversations (docs/sprints/cross-conversation-results-2026-12-03/tech-design.md).

The lookup lists files of the same user's other live conversations in the run's Space, and ``revise_files``
accepts such a file as a target that is revised as a new file here, so the conversation it came from is never
changed.
"""

from types import SimpleNamespace

import aiosqlite
import pytest
from bowhead_core.artifact_presentation import PresentationUnavailable
from bowhead_core.artifact_store import ArtifactStore
from bowhead_core.delivered_files import FileTarget, file_target_context_line, resolve_revise_files
from bowhead_core.result_lookup import find_results
from bowhead_core.subagent import _prettify_output_preview
from test_artifact_store_find_results import _put, store  # noqa: F401 — the fixture is used by name

from bowhead_core import result_lookup

pytestmark = pytest.mark.asyncio

SESSIONS = [
    # id, user, Space, title, deleted
    ("s1", "u", "w1", "Current", None),
    ("s2", "u", "w1", "门店销售汇报", None),
    ("s3", "u", "w1", "Deleted one", "2026-12-01T00:00:00+00:00"),
    ("s4", "u", "w2", "Other Space", None),
    ("s5", "v", "w1", "Someone else's", None),
]
OTHER_TURNS = [("t21", "s2", 1, None), ("t22", "s2", 2, None), ("t31", "s3", 1, None), ("t41", "s4", 1, None), ("t51", "s5", 1, None)]


async def _conversations(store: ArtifactStore) -> None:  # noqa: F811
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT, workspace_id TEXT, title TEXT, deleted_at TEXT)")
        await db.executemany("INSERT INTO sessions(id, user_id, workspace_id, title, deleted_at) VALUES (?, ?, ?, ?, ?)", SESSIONS)
        await db.executemany("INSERT INTO turns(id, session_id, seq, operation_kind) VALUES (?, ?, ?, ?)", OTHER_TURNS)
        await db.commit()


async def _listed(store: ArtifactStore, **filters) -> tuple[list[tuple[str, str]], bool]:  # noqa: F811
    found, more = await store.find_other_conversation_results(user_id="u", workspace_id="w1", exclude_session_id="s1", **filters)
    return [(item.artifact.filename, item.session_id) for item in found], more


async def test_only_the_users_other_live_conversations_in_this_space_are_listed(store) -> None:  # noqa: F811
    await _conversations(store)
    deck = await _put(store, "q3-deck.pptx", turn="t21")
    upload = await _put(store, "budget.xlsx", turn=None, kind="user_upload", source="upload")
    await _put(store, "here.html", turn="t1")
    await _put(store, "deleted-conversation.html", turn="t31")
    await _put(store, "other-space.html", turn="t41", workspace_id="w2")
    await _put(store, "moved-file.html", turn="t21", workspace_id="w2")
    await _put(store, "theirs.html", turn="t51", user="v")
    await _put(store, "stdout.txt", turn="t21", kind="sandbox_output", producer_kind="python_sandbox_stdout_v1")
    await _put(store, "internal.docx", turn="t21", producer_kind="template_document_internal_v1")
    claimed = await _put(store, "claimed.html", turn="t21")
    removed = await _put(store, "removed.html", turn="t21")
    first = await _put(store, "plan.html", turn="t21")
    second = await _put(store, "plan.html", turn="t22", target=first.id, session_id="s2")
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("INSERT INTO turn_attachments(turn_id, artifact_id, seq) VALUES ('t22', ?, 0)", (upload.id,))
        # The same upload attached again here: it is still listed once, under the earlier conversation.
        await db.execute("INSERT INTO turn_attachments(turn_id, artifact_id, seq) VALUES ('t1', ?, 0)", (upload.id,))
        await db.execute("INSERT INTO artifact_purge_claims(artifact_id) VALUES (?)", (claimed.id,))
        await db.commit()
    await store.soft_delete(removed.id, user_id="u")

    listed, more = await _listed(store, kinds=("deliverable", "user_upload", "sandbox_output"))
    assert sorted(listed) == [("budget.xlsx", "s2"), ("plan.html", "s2"), ("q3-deck.pptx", "s2")] and more is False
    assert [name for name, _ in listed if name == "plan.html"] == ["plan.html"]
    # The newest version is the one listed.
    found, _ = await store.find_other_conversation_results(user_id="u", workspace_id="w1", exclude_session_id="s1", name="plan")
    assert [item.artifact.id for item in found] == [second.id]
    # A name matches the file name or the conversation title, literally.
    assert (await _listed(store, name="Q3-DECK"))[0] == [("q3-deck.pptx", "s2")]
    assert sorted((await _listed(store, name="门店"))[0]) == [("budget.xlsx", "s2"), ("plan.html", "s2"), ("q3-deck.pptx", "s2")]
    assert (await _listed(store, name="%"))[0] == []
    # Membership for one file, without the file filters.
    assert await store.other_conversation_of(user_id="u", workspace_id="w1", exclude_session_id="s1", artifact_id=deck.id) == ("s2", "门店销售汇报")
    assert await store.other_conversation_of(user_id="u", workspace_id="w1", exclude_session_id="s2", artifact_id=deck.id) is None
    assert await store.other_conversation_of(user_id="v", workspace_id="w1", exclude_session_id="s1", artifact_id=deck.id) is None


async def test_one_row_more_than_shown_says_that_more_match(store) -> None:  # noqa: F811
    await _conversations(store)
    for number in range(4):
        await _put(store, f"store-{number}.html", turn="t21")
    assert (await _listed(store, limit=3))[1] is True
    assert (await _listed(store, limit=4))[1] is False


def _ctx(artifact_store, **more):
    fields = {"session_id": "s1", "user_id": "u", "workspace_id": "w1", "team_id": "team", "turn_id": "t3", "canvas_store": None}
    return SimpleNamespace(artifact_store=artifact_store, **{**fields, **more})


@pytest.fixture
def member(monkeypatch: pytest.MonkeyPatch) -> list[object]:
    """The run's membership check; each call records the scope it was asked about."""
    seen: list[object] = []

    async def require(db, scope, *, allow_archived=False):
        seen.append(scope)
        return 0

    monkeypatch.setattr("bowhead_core.chat_reference_scope.require_reference_request_scope", require)
    return seen


async def test_scope_my_conversations_names_each_files_conversation_and_what_to_do(store, member) -> None:  # noqa: F811
    await _conversations(store)
    deck = await _put(store, "q3-deck.pptx", turn="t21")
    await _put(store, "rows.csv", turn="t21", kind="sandbox_output")
    await _put(store, "here.html", turn="t1")

    answer = await find_results({"scope": "my_conversations"}, _ctx(store))

    assert (answer["ok"], answer["scope"], answer["shown"], "total" not in answer, "more" not in answer) == (True, "my_conversations", 1, True, True)
    (row,) = answer["results"]
    assert (row["id"], row["kind"], row["conversation"]) == (deck.id, "delivered_file", {"id": "s2", "title": "门店销售汇报"})
    assert "turn" not in row
    assert "new file in this conversation" in answer["use"]["delivered_file"] and "present_artifacts" in answer["use"]["delivered_file"]
    assert [(scope.team_id, scope.workspace_id, scope.session_id) for scope in member] == [("team", "w1", "s1")]
    # A kind or a name searches data files too, as in this conversation.
    assert [row["name"] for row in (await find_results({"scope": "my_conversations", "name": "rows"}, _ctx(store)))["results"]] == ["rows.csv"]


async def test_cut_answers_say_more_match_without_a_total(store, member, monkeypatch) -> None:  # noqa: F811
    monkeypatch.setattr(result_lookup, "OTHER_CONVERSATION_LIMIT", 2)
    await _conversations(store)
    for number in range(3):
        await _put(store, f"store-{number}.html", turn="t21")
    answer = await find_results({"scope": "my_conversations"}, _ctx(store))
    assert (answer["shown"], answer["more"]) == (2, "More files match. Add name, or kind, to narrow.")


async def test_an_empty_answer_says_what_was_searched(store, member) -> None:  # noqa: F811
    await _conversations(store)
    named = await find_results({"scope": "my_conversations", "name": "missing"}, _ctx(store))
    assert (named["ok"], named["shown"], named["scope"]) == (True, 0, "my_conversations")
    assert named["none"].startswith("Nothing in your other conversations in this Space matches")
    unfiltered = await find_results({"scope": "my_conversations"}, _ctx(store))
    assert "Data files, images and designs are listed" in unfiltered["none"]


async def test_a_run_whose_membership_is_not_confirmed_lists_nothing(store, monkeypatch) -> None:  # noqa: F811
    await _conversations(store)
    await _put(store, "q3-deck.pptx", turn="t21")

    async def refuse(db, scope, *, allow_archived=False):
        raise ValueError("reference_scope_unavailable")

    monkeypatch.setattr("bowhead_core.chat_reference_scope.require_reference_request_scope", refuse)
    for ctx in (_ctx(store), _ctx(store, team_id=""), _ctx(store, workspace_id="")):
        answer = await find_results({"scope": "my_conversations"}, ctx)
        assert (answer["ok"], answer["results"]) == (True, []) and "could not be confirmed" in answer["none"]


@pytest.mark.parametrize(
    ("arguments", "said"),
    [
        ({"scope": "everything"}, "scope is this_conversation or my_conversations."),
        ({"scope": 1}, "are strings"),
        ({"scope": "my_conversations", "versions_of": "art_1"}, "Send it without scope."),
    ],
)
async def test_a_malformed_scope_is_refused_with_what_to_send(store, arguments, said) -> None:  # noqa: F811
    answer = await find_results(arguments, _ctx(store))
    assert (answer["ok"], answer["error_kind"]) == (False, "find_results_input_invalid") and said in answer["error"]


@pytest.mark.parametrize("scope", [None, "", "  ", "this_conversation"])
async def test_an_omitted_or_empty_scope_is_this_conversation(store, scope) -> None:  # noqa: F811
    await _conversations(store)
    here = await _put(store, "here.html", turn="t1")
    await _put(store, "q3-deck.pptx", turn="t21")
    answer = await find_results({} if scope is None else {"scope": scope}, _ctx(store))
    assert [row["id"] for row in answer["results"]] == [here.id] and "scope" not in answer and answer["total"] == 1


async def test_an_unreachable_store_does_not_read_as_nothing_elsewhere(member) -> None:
    class Broken:
        db_path = ":memory:"

        async def find_other_conversation_results(self, **_filters):
            raise OSError("store offline")

    answer = await find_results({"scope": "my_conversations"}, _ctx(Broken()))
    assert (answer["ok"], answer["error_kind"]) == (False, "find_results_unavailable")
    assert answer["error"].startswith("The files of the user's other conversations could not be listed right now.")


@pytest.mark.parametrize(
    ("result", "zh", "en"),
    [
        ({"ok": True, "scope": "my_conversations", "shown": 3}, "在其他会话中找到 3 个结果", "Found 3 results in other conversations"),
        (
            {"ok": True, "scope": "my_conversations", "shown": 1, "more": "..."},
            "在其他会话中找到 1+ 个结果",
            "Found 1+ results in other conversations",
        ),
        ({"ok": True, "scope": "my_conversations", "shown": 0, "total": 0}, "其他会话中没有匹配的结果", "No matching results in other conversations"),
        ({"ok": True, "shown": 2, "total": 2}, "找到 2 个结果", "Found 2 results"),
    ],
)
def test_the_step_summary_says_where_it_looked(result, zh, en) -> None:
    assert _prettify_output_preview("find_results", result, None, ui_language="zh-CN") == zh
    assert _prettify_output_preview("find_results", result, None, ui_language="en-US") == en


class _Files:
    """The conversation's members, the user's other conversations, and the newest version of each lineage."""

    def __init__(self, members, elsewhere, newest=None) -> None:
        self.members, self.elsewhere, self.newest = members, elsewhere, newest or {}

    async def list_for_session(self, *, session_id, user_id, artifact_id=None, limit=100, **_):
        found = self.members.get(artifact_id)
        return [found] if found else []

    async def other_conversation_of(self, *, user_id, workspace_id, exclude_session_id, artifact_id):
        return ("s2", "earlier") if artifact_id in self.elsewhere and workspace_id == "w1" else None

    async def latest_live_version_id(self, artifact):
        return self.newest.get(artifact.id, artifact.id)


def _artifact(artifact_id: str, name: str, **more):
    return SimpleNamespace(
        id=artifact_id, filename=name, mime="application/pdf", lineage_id=None, version_no=1, producer_kind=None, kind="deliverable", **more
    )


async def test_revise_files_takes_a_file_of_another_conversation_as_a_new_file_here(monkeypatch) -> None:
    files = {"art_old": _artifact("art_old", "q3-deck.pptx"), "art_v1": _artifact("art_v1", "plan.html")}

    async def available(ctx, artifact_id, *, produced=False):
        if artifact_id not in files:
            raise PresentationUnavailable("artifact_presentation_reference_unavailable")
        return files[artifact_id]

    monkeypatch.setattr("bowhead_core.artifact_presentation.available_artifact", available)
    files_store = _Files(members={}, elsewhere={"art_old", "art_v1"}, newest={"art_v1": "art_v2"})
    ctx = _ctx(files_store, language_context=SimpleNamespace(ui_language="zh-CN"))

    targets, refused = await resolve_revise_files(ctx, ["art_old"])
    assert refused is None
    assert [(t.artifact_id, t.versionable, t.copy_name, t.elsewhere) for t in targets] == [("art_old", False, "q3-deck（已修改）.pptx", True)]
    # An older version points at the newest one, as in this conversation.
    _targets, refused = await resolve_revise_files(ctx, ["art_v1"])
    assert (refused["reason_code"], refused["latest_id"]) == ("revise_files_not_latest", "art_v2")
    # A file of another Space or another user is not found, and the refusal names the lookup scope.
    _targets, refused = await resolve_revise_files(_ctx(files_store, workspace_id="w2"), ["art_old"])
    assert refused["reason_code"] == "revise_files_not_found" and "scope my_conversations" in refused["hint"]
    _targets, refused = await resolve_revise_files(ctx, ["art_unknown"])
    assert refused["reason_code"] == "revise_files_not_found"


def test_the_helper_is_told_the_original_stays_in_its_conversation() -> None:
    line = file_target_context_line(
        [FileTarget(artifact_id="art_old", name="deck.pptx", type="pptx", copy_name="deck (edited).pptx", elsewhere=True)]
    )
    assert (
        "《deck.pptx》 comes from another conversation and stays unchanged: a deliverable saved with its filename becomes a new file "
        "named 《deck (edited).pptx》 that records the original as its source." in line
    )


class _Canvases:
    """``CanvasStore.list_for_user`` as the lookup calls it: the user's reports in a Space, newest first."""

    def __init__(self, rows, *, broken: bool = False) -> None:
        self.rows, self.broken, self.calls = rows, broken, []

    async def list_for_user(self, **filters):
        self.calls.append(filters)
        if self.broken:
            raise OSError("canvas store offline")
        q = (filters.get("q") or "").lower()
        rows = [row for row in self.rows if q in (row.get("title") or row.get("first_section_title") or "").lower()]
        return rows[: filters["limit"]]


def _canvas(session_id: str, title: str | None = "Store ranking", **more):
    return {
        "id": f"cv_{session_id}",
        "session_id": session_id,
        "title": title,
        "sections_count": 3,
        "updated_at": "2026-12-01T00:00:00+00:00",
        **more,
    }


async def test_reports_of_other_conversations_are_listed_without_a_kind(store, member) -> None:  # noqa: F811
    await _conversations(store)
    canvases = _Canvases([_canvas("s1"), _canvas("s3"), _canvas("s5"), _canvas("s2", title=None, first_section_title="Top 10 stores")])
    ctx = _ctx(store, canvas_store=canvases)

    answer = await find_results({"scope": "my_conversations", "name": "store"}, ctx)

    # The current conversation's report, a deleted conversation's and another user's are left out.
    assert answer["reports"] == [
        {"conversation": {"id": "s2", "title": "门店销售汇报"}, "title": "Top 10 stores", "sections": 3, "age": answer["reports"][0]["age"]}
    ]
    assert answer["shown"] == 0 and answer["results"] == [] and "read_report with conversation" in answer["use"]["report"]
    assert canvases.calls[0] | {"limit": 0} == {
        "user_id": "u",
        "workspace_id": "w1",
        "q": "store",
        "min_visible_sections": 1,
        "report_surface": True,
        "include_archived": False,
        "limit": 0,
    }
    assert _prettify_output_preview("find_results", answer, None, ui_language="zh-CN") == "在其他会话中找到 1 个结果"
    # A kind names a file class: no reports.
    assert "reports" not in await find_results({"scope": "my_conversations", "kind": "delivered_file"}, ctx)


async def test_more_reports_than_shown_and_an_unavailable_report_list(store, member, monkeypatch) -> None:  # noqa: F811
    monkeypatch.setattr(result_lookup, "OTHER_REPORT_LIMIT", 1)
    await _conversations(store)
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("INSERT INTO sessions(id, user_id, workspace_id, title, deleted_at) VALUES ('s6', 'u', 'w1', 'Later', NULL)")
        await db.commit()
    answer = await find_results({"scope": "my_conversations"}, _ctx(store, canvas_store=_Canvases([_canvas("s2"), _canvas("s6")])))
    assert (len(answer["reports"]), answer["more"]) == (1, "More reports match. Add name, or kind, to narrow.")

    deck = await _put(store, "q3-deck.pptx", turn="t21")
    broken = await find_results({"scope": "my_conversations"}, _ctx(store, canvas_store=_Canvases([], broken=True)))
    assert [row["id"] for row in broken["results"]] == [deck.id] and "could not be listed right now" in broken["reports_unavailable"]


def test_a_read_of_another_conversations_report_says_so_on_the_step() -> None:
    from bowhead_core.subagent import PUBLIC_STEP_ERROR_CODES, _public_tool_result

    public, _ = _public_tool_result("read_report", {"ok": True, "read_only": True, "conversation": {"id": "s2"}, "outline": [{"title": "x"}]})
    assert public == {"ok": True, "report_read": True, "other_conversation": True}
    assert _prettify_output_preview("read_report", public, None, ui_language="zh-CN") == "已读取另一个会话的报告"
    assert _prettify_output_preview("read_report", public, None, ui_language="en-US") == "Read a report from another conversation"
    refused, _ = _public_tool_result("read_report", {"ok": False, "error": "report_conversation_unavailable", "message": "..."})
    assert refused == {"ok": False, "report_read": True, "error": "report_conversation_unavailable"}
    assert "report_conversation_unavailable" in PUBLIC_STEP_ERROR_CODES


ELSEWHERE_FILES = "Files in the user's other conversations in this Space match: find_results with scope my_conversations lists them."
NOT_MADE = "That does not mean it was never made: check the name, or ask the user."


async def test_an_empty_answer_here_says_whether_the_other_conversations_match(store, member) -> None:  # noqa: F811
    """116 (1.8.27): told only "check the name, or ask the user", a fresh conversation asked for an upload of an earlier file."""
    await _conversations(store)
    await _put(store, "q3-deck.pptx", turn="t21")
    ctx = _ctx(store, canvas_store=_Canvases([_canvas("s2", title="门店周报")]))

    named = await find_results({"name": "q3"}, ctx)
    assert (named["results"], named["none"]) == ([], f"No file in this conversation has a name like that. {ELSEWHERE_FILES}")
    report = await find_results({"name": "周报"}, ctx)
    assert report["none"].startswith("No file in this conversation has a name like that. Reports in the user's other conversations")
    neither = await find_results({"name": "budget"}, ctx)
    assert neither["none"] == (
        f"No file in this conversation has a name like that. Nothing in the user's other conversations in this Space matches either. {NOT_MADE}"
    )
    # A kind names a file class: reports are not asked about.
    by_kind = await find_results({"kind": "data_file"}, ctx)
    assert (
        by_kind["none"] == f"Nothing in this conversation matches. Nothing in the user's other conversations in this Space matches either. {NOT_MADE}"
    )
    listing = await find_results({}, ctx)
    assert listing["none"].endswith(
        "Files and reports in the user's other conversations in this Space match: find_results with scope my_conversations lists them."
    )
    # The same boundary as scope my_conversations.
    assert {scope.session_id for scope in member} == {"s1"}


async def test_the_other_conversations_are_not_mentioned_outside_the_boundary_or_checked_when_here_has_a_match(store, member, monkeypatch) -> None:  # noqa: F811
    await _conversations(store)
    await _put(store, "q3-deck.pptx", turn="t21")
    outside = await find_results({"name": "q3"}, _ctx(store, team_id=""))
    assert outside["none"] == f"No file in this conversation has a name like that. {NOT_MADE}"

    calls = []
    original = store.find_other_conversation_results

    async def counted(**kwargs):
        calls.append(kwargs)
        return await original(**kwargs)

    monkeypatch.setattr(store, "find_other_conversation_results", counted)
    here = await _put(store, "q3-notes.html", turn="t1")
    found = await find_results({"name": "q3"}, _ctx(store))
    assert [row["id"] for row in found["results"]] == [here.id] and calls == []


async def test_an_unfinished_check_of_the_other_conversations_says_only_this_one_was_searched(store, member, monkeypatch) -> None:  # noqa: F811
    await _conversations(store)
    this_only = "This searched only this conversation; scope my_conversations searches the user's other conversations in this Space."
    # No report reader: "nothing there" would be unproven for reports.
    unread = await find_results({"name": "budget"}, _ctx(store))
    assert unread["none"] == f"No file in this conversation has a name like that. {this_only} {NOT_MADE}"
    broken = await find_results({"name": "budget"}, _ctx(store, canvas_store=_Canvases([], broken=True)))
    assert broken["none"] == unread["none"]

    async def offline(**_):
        raise OSError("database offline")

    monkeypatch.setattr(store, "find_other_conversation_results", offline)
    failed = await find_results({"kind": "data_file"}, _ctx(store))
    assert failed["ok"] is True and failed["none"] == f"Nothing in this conversation matches. {this_only} {NOT_MADE}"
