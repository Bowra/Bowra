"""Session titles follow the answer language (english-run-audit 2026-12-11, finding 1).

On 116, five of six English first Turns got Chinese titles: the title prompt asked for a
Chinese title and the appended Lead directive was not addressed to the title model. The
request now names the title language, and long titles are cut at a word boundary.
"""

from __future__ import annotations

import pytest
from bowhead_core.session_title import SYSTEM_PROMPT, clip_title, generate_title
from bowhead_router.types import LLMRequest, LLMResponse


class _Router:
    def __init__(self, content: str) -> None:
        self.content = content
        self.requests: list[LLMRequest] = []

    async def invoke(self, agent_type: str, request: LLMRequest) -> LLMResponse:
        self.requests.append(request)
        return LLMResponse(content=self.content)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("output_language", "expected_line", "answer"),
    [
        ("en-US", "Title language: American English (en-US)", "Top 5 store brands by 2025 sales"),
        ("zh-CN", "Title language: Simplified Chinese (zh-CN)", "2025年销售额前五门店品牌"),
    ],
)
async def test_title_request_names_the_answer_language(output_language: str, expected_line: str, answer: str) -> None:
    router = _Router(answer)

    title = await generate_title(
        router,  # type: ignore[arg-type]
        user_text="Which five store brands sold the most in 2025?",
        final_answer="The top five brands were …",
        output_language=output_language,
    )

    assert title == answer
    (request,) = router.requests
    assert request.messages[0].content.splitlines()[0] == expected_line
    # One language-neutral system prompt for every language keeps it cacheable and
    # carries no instruction addressed to the Lead.
    assert request.system == SYSTEM_PROMPT
    assert "Agent dispatch" not in request.system


@pytest.mark.asyncio
async def test_without_a_resolved_language_the_title_follows_the_question() -> None:
    router = _Router("近7天订单趋势")

    title = await generate_title(router, user_text="近7天每日订单量", final_answer="……")  # type: ignore[arg-type]

    assert title == "近7天订单趋势"
    assert router.requests[0].messages[0].content.startswith("Title language: the language of the user's question")


@pytest.mark.asyncio
async def test_long_english_title_is_cut_at_a_word_boundary() -> None:
    long_title = "Top five store brands by 2025 sales, with concentration of the top five and adjacent gaps"
    router = _Router(long_title)

    title = await generate_title(router, user_text="q", final_answer="a", output_language="en-US")  # type: ignore[arg-type]

    assert title is not None
    assert len(title) <= 60
    assert long_title.startswith(title)
    # The cut falls between words and leaves no dangling separator.
    assert long_title[len(title)] in " ,"
    assert title == "Top five store brands by 2025 sales, with concentration of"


def test_title_without_spaces_is_cut_at_the_language_cap() -> None:
    chinese = "二零二五年各品牌门店销售额排名前五与集中度及相邻差距分析报告附带月度趋势与同比环比拆解"

    assert clip_title(chinese, output_language="zh-CN") == chinese[:32]


def test_short_titles_are_kept_whole() -> None:
    assert clip_title("Weekly sync, three key points", output_language="en-US") == "Weekly sync, three key points"
    assert clip_title("高效周会三要点", output_language="zh-CN") == "高效周会三要点"


def test_a_cut_that_would_drop_most_of_the_title_falls_back_to_the_cap() -> None:
    title = "A " + "x" * 80

    assert clip_title(title, output_language="en-US") == title[:60]
