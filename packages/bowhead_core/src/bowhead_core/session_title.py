"""Session title generator: an LLM names the conversation after its first Turn.

The Turn runner calls it asynchronously after the first successful Turn. It never
blocks the Turn; on failure the session keeps its placeholder title (the start of
the user's question, written by ``session_store.touch_session``).

Contract:
- Input: the first user question, the start of the final answer and the title
  language. The title language is the Turn's effective answer language, the
  language the user reads the answer in; the request names it explicitly so the
  title never depends on the language of the prompt itself.
- Output: one short title, cut to a length that fits the language at a word boundary.
- Writes back via ``session_store.set_title``, which never overwrites an owner-renamed title.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Final

from bowhead_router import LLMRequest, Message

if TYPE_CHECKING:
    from bowhead_core.session_store import SessionStore
    from bowhead_router import Router

logger = logging.getLogger(__name__)


# Language-neutral and identical for every request, so the system prompt stays one
# cacheable block; the title language travels in the request.
SYSTEM_PROMPT = """You write a short title for a data-analysis conversation, the way a document gets a name.

The request gives the title language, the user's first question and the start of the answer. The title is shown in the conversation list and in notifications, so it is written in the title language, whatever language the question or the data uses. Names copied from the data, such as store, brand or product names, keep their original spelling.

A good title:
- says what was asked: the measure, the period and the breakdown;
- is short: about 2 to 8 words, or 5 to 16 characters in a language written without spaces, such as Chinese;
- has no quotation marks and no closing punctuation;
- starts with the subject, not with a filler such as "About" or "How to".

Examples:
  Title language: American English. Question: 今年 GMV 是多少？ → 2026 GMV overview
  Title language: Simplified Chinese. Question: Why did sales drop on Singles' Day? → 双11销售下滑归因
  Title language: German. Question: How has business been lately? → Geschäftsrückblick der letzten 30 Tage
  Title language: American English. Question: Daily orders for the last 7 days → Daily orders, last 7 days

Output only the title, on one line, with no explanation."""

#: Title length cap, in characters, for languages that separate words with spaces.
_TITLE_MAX_CHARS: Final = 60
#: Shorter caps for answer languages written without spaces between words.
_TITLE_MAX_CHARS_BY_LANGUAGE: Final[dict[str, int]] = {"zh-CN": 32}
#: Separators left dangling at the end after a title is cut at a word boundary.
_TRAILING_SEPARATORS: Final = " ,;:·-–—/&|"


def _title_language_line(output_language: str | None) -> str:
    """Name the title language for the request; without a resolved language, follow the question."""

    if not output_language:
        return "Title language: the language of the user's question (English when the question has no clear language)"
    from bowhead_core.language_directive import language_name_in_english

    return f"Title language: {language_name_in_english(output_language)} ({output_language})"


def clip_title(title: str, *, output_language: str | None = None) -> str:
    """Cut an over-long title to its language's cap, at the last word boundary when there is one.

    Text without spaces (for example Chinese), or whose last boundary would drop more
    than half of the cap, is cut at the cap itself.
    """

    limit = _TITLE_MAX_CHARS_BY_LANGUAGE.get(output_language or "", _TITLE_MAX_CHARS)
    if len(title) <= limit:
        return title
    head = title[:limit]
    if not title[limit].isspace():
        words = head.rsplit(maxsplit=1)
        if len(words) == 2 and len(words[0]) >= limit // 2:
            head = words[0]
    return head.rstrip(_TRAILING_SEPARATORS) or title[:limit]


async def generate_title(
    router: Router,
    *,
    user_text: str,
    final_answer: str,
    agent_type: str = "echo",  # Tiered: title generation is a small internal task → fast tier (echo)
    trace_id: str = "",
    output_language: str | None = None,
) -> str | None:
    """Ask the LLM for a title in ``output_language``; return None on failure (the caller keeps the current title)."""
    prompt = f"{_title_language_line(output_language)}\nUser's first question: {user_text[:300]}\nStart of the answer: {final_answer[:300]}\n\nTitle:"
    try:
        resp = await router.invoke(
            agent_type,
            LLMRequest(
                model="",
                messages=[Message(role="user", content=prompt)],
                system=SYSTEM_PROMPT,
                temperature=0.5,
                max_output_tokens=40,
                trace_id=f"title:{trace_id}",
            ),
        )
    except Exception as e:
        logger.warning("title_gen.llm_failed trace=%s err=%s", trace_id, e)
        return None

    title = (resp.content or "").strip().replace("\n", " ")
    # Remove common prefixes and wrappers
    title = title.strip("\"'“”‘’`·:- ").strip()
    title = clip_title(title, output_language=output_language)
    if len(title) < 2:
        return None
    return title


async def generate_and_store_title(
    *,
    router: Router,
    session_store: SessionStore,
    session_id: str,
    user_text: str,
    final_answer: str,
    agent_type: str = "echo",  # Tiered: title generation is a small internal task → fast tier (echo)
    trace_id: str = "",
    output_language: str | None = None,
) -> str | None:
    """Generate a title and write it back to the session store; return the new title when written."""
    new_title = await generate_title(
        router,
        user_text=user_text,
        final_answer=final_answer,
        agent_type=agent_type,
        trace_id=trace_id,
        output_language=output_language,
    )
    if new_title:
        try:
            written = await session_store.set_title(session_id=session_id, title=new_title)
            if written is False:
                # The owner renamed the session meanwhile; a user-set title always wins.
                logger.info(
                    "title_gen.skipped_user_title session=%s trace=%s",
                    session_id,
                    trace_id,
                )
                return None
            logger.info(
                "title_gen.ok session=%s title=%r trace=%s",
                session_id,
                new_title,
                trace_id,
            )
        except Exception as e:
            logger.warning(
                "title_gen.store_failed session=%s err=%s",
                session_id,
                e,
            )
            return None
    return new_title
