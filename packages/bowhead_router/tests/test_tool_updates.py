"""Deferred Tool declarations and load markers, projected per route.

Design: docs/sprints/on-demand-team-tools-2026-12-07/tech-design.md §3.5–3.6.
"""

from __future__ import annotations

import json

import pytest
import respx
from bowhead_router.adapters.anthropic_compat import AnthropicCompatError, AnthropicCompatibleAdapter
from bowhead_router.adapters.openai_compat import OpenAICompatibleAdapter
from bowhead_router.output_budget import estimate_body_input
from bowhead_router.tool_updates import TOOL_CHANGES_BETA, TOOLS_LOADED_NOTE_NAME
from bowhead_router.types import LLMRequest, Message, ToolCall, ToolSchema

from bowhead_router import tool_updates

pytestmark = pytest.mark.unit

DEEPSEEK = "https://api.deepseek.com/anthropic"


@pytest.fixture(autouse=True)
def _fresh_routes():
    tool_updates.reset_for_test()
    yield
    tool_updates.reset_for_test()


def _tool(name: str, *, deferred: bool = False) -> ToolSchema:
    return ToolSchema(name=name, description=f"{name} description", input_schema={"type": "object", "properties": {}}, defer_loading=deferred)


def _request(model: str, *, loaded: list[str] | None = None, extended_thinking: bool = False) -> LLMRequest:
    messages = [
        Message(role="user", content="Find the launch page in Notion."),
        Message(
            role="assistant", content="", tool_calls=[ToolCall(id="call_1", name="load_team_tools", arguments={"names": ["teammcp.notion.search"]})]
        ),
        Message(role="tool", content='{"ok": true}', tool_call_id="call_1", name="load_team_tools"),
    ]
    if loaded is not None:
        messages.append(Message(role="user", name=TOOLS_LOADED_NOTE_NAME, content=json.dumps(loaded)))
    return LLMRequest(
        model=model,
        messages=messages,
        tools=[
            _tool("python_exec"),
            _tool("load_team_tools"),
            _tool("teammcp.notion.search", deferred=True),
            _tool("teammcp.notion.fetch", deferred=True),
        ],
        extended_thinking=extended_thinking,
    )


def test_plain_projection_declares_only_loaded_tools_and_drops_markers():
    req = _request("m", loaded=["teammcp.notion.search"])

    tools, messages = tool_updates.project_tool_updates(req.tools, req.messages, native=False)

    assert [(tool.name, tool.defer_loading) for tool in tools or ()] == [
        ("python_exec", False),
        ("load_team_tools", False),
        ("teammcp.notion.search", False),
    ]
    assert all(message.name != TOOLS_LOADED_NOTE_NAME for message in messages)
    assert len(messages) == 3


def test_request_without_deferred_tools_is_unchanged():
    tools = [_tool("python_exec")]
    messages = [Message(role="user", content="hi")]

    assert tool_updates.project_tool_updates(tools, messages, native=False) == (tools, messages)


def test_loaded_set_comes_from_markers_and_ignores_unreadable_ones():
    messages = [
        Message(role="user", name=TOOLS_LOADED_NOTE_NAME, content='["a", "b"]'),
        Message(role="user", name=TOOLS_LOADED_NOTE_NAME, content="not json"),
        Message(role="user", name=TOOLS_LOADED_NOTE_NAME, content='["b", "c", 3]'),
        Message(role="user", content='["d"]'),
    ]

    assert tool_updates.loaded_tool_names(messages) == ["a", "b", "c"]


def test_native_route_keeps_deferred_declarations_and_adds_loaded_tools_in_history():
    adapter = AnthropicCompatibleAdapter(base_url=DEEPSEEK, api_key="sk-test")

    body = adapter._build_body(_request("deepseek-flash", loaded=["teammcp.notion.search"]), stream=False)

    declared = {tool["name"]: tool.get("defer_loading", False) for tool in body["tools"]}
    assert declared == {"python_exec": False, "load_team_tools": False, "teammcp__notion__search": True, "teammcp__notion__fetch": True}
    assert [entry["role"] for entry in body["messages"]] == ["user", "assistant", "user", "system"]
    assert body["messages"][-1]["content"] == [{"type": "tool_addition", "tool": {"type": "tool_reference", "name": "teammcp__notion__search"}}]
    assert adapter._tool_changes_headers(body) == {"anthropic-beta": TOOL_CHANGES_BETA}
    # Not yet added declarations stay out of the local estimate, as they stay out of the provider's context.
    without_deferred = dict(body, tools=[tool for tool in body["tools"] if not tool.get("defer_loading")])
    assert estimate_body_input(body)[0] < estimate_body_input(dict(body, tools=[dict(tool, defer_loading=False) for tool in body["tools"]]))[0]
    assert estimate_body_input(body)[0] > estimate_body_input(without_deferred)[0]


def test_native_route_without_loads_sends_no_beta_header():
    adapter = AnthropicCompatibleAdapter(base_url=DEEPSEEK, api_key="sk-test")

    body = adapter._build_body(_request("deepseek-flash"), stream=False)

    assert sum(1 for tool in body["tools"] if tool.get("defer_loading")) == 2
    assert all(entry["role"] != "system" for entry in body["messages"])
    assert adapter._tool_changes_headers(body) is None


@pytest.mark.parametrize(("base_url", "model"), [(DEEPSEEK, "deepseek-v4-pro"), ("https://api.anthropic.com", "deepseek-flash")])
def test_other_anthropic_routes_declare_loaded_tools_normally(base_url: str, model: str):
    adapter = AnthropicCompatibleAdapter(base_url=base_url, api_key="sk-test")

    body = adapter._build_body(_request(model, loaded=["teammcp.notion.search"]), stream=False)

    assert [tool["name"] for tool in body["tools"]] == ["python_exec", "load_team_tools", "teammcp__notion__search"]
    assert all("defer_loading" not in tool for tool in body["tools"])
    assert [entry["role"] for entry in body["messages"]] == ["user", "assistant", "user"]


def test_tool_addition_stays_inside_the_current_tool_loop_for_reasoning_continuation():
    adapter = AnthropicCompatibleAdapter(base_url=DEEPSEEK, api_key="sk-test")

    # The assistant tool call has no reasoning blocks to send back, so thinking must be turned off for this request.
    body = adapter._build_body(_request("deepseek-flash", loaded=["teammcp.notion.search"], extended_thinking=True), stream=False)

    assert body["thinking"] == {"type": "disabled"}


def test_openai_route_declares_loaded_tools_and_drops_markers():
    adapter = OpenAICompatibleAdapter(base_url="https://api.example.com/v1", api_key="sk-test", provider_name="example")

    body = adapter._build_body(_request("qwen-plus", loaded=["teammcp.notion.search"]), stream=False)

    assert [tool["function"]["name"] for tool in body["tools"]] == ["python_exec", "load_team_tools", "teammcp__notion__search"]
    assert [entry["role"] for entry in body["messages"]] == ["user", "assistant", "tool"]


@respx.mock
async def test_rejected_native_updates_are_retryable_and_the_route_falls_back_to_plain_declarations():
    route = respx.post(f"{DEEPSEEK}/v1/messages").respond(
        400, json={"error": {"type": "invalid_request_error", "message": "tools.2.defer_loading: Extra inputs are not permitted"}}
    )
    adapter = AnthropicCompatibleAdapter(base_url=DEEPSEEK, api_key="sk-test")
    req = _request("deepseek-flash", loaded=["teammcp.notion.search"])

    with pytest.raises(AnthropicCompatError) as exc:
        await adapter.invoke(req)

    assert exc.value.retryable is True
    assert route.calls[0].request.headers["anthropic-beta"] == TOOL_CHANGES_BETA
    assert not tool_updates.native_tool_updates(base_url=DEEPSEEK, model="deepseek-flash")
    retried = adapter._build_body(req, stream=False)
    assert all("defer_loading" not in tool for tool in retried["tools"])
    assert all(entry["role"] != "system" for entry in retried["messages"])


@respx.mock
async def test_unrelated_bad_request_on_native_route_is_not_treated_as_a_rejection():
    respx.post(f"{DEEPSEEK}/v1/messages").respond(400, json={"error": {"type": "invalid_request_error", "message": "max_tokens is too large"}})
    adapter = AnthropicCompatibleAdapter(base_url=DEEPSEEK, api_key="sk-test")

    with pytest.raises(AnthropicCompatError) as exc:
        await adapter.invoke(_request("deepseek-flash", loaded=["teammcp.notion.search"]))

    assert exc.value.retryable is False
    assert tool_updates.native_tool_updates(base_url=DEEPSEEK, model="deepseek-flash")
