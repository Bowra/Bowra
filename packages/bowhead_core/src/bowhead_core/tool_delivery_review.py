"""Bounded delivery review shared by terminal Tools and ordinary closeout.

The model assesses semantic coverage; code verifies call identities and actual
outcomes. This never authorizes redispatch or changes effect settlement.
"""

from __future__ import annotations

import json
import os
from collections.abc import Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from bowhead_core.office_comments import OUTCOME_STATUSES, normalized_outcomes
from bowhead_core.tool_outcome import classify_tool_outcome, invocation_result

if TYPE_CHECKING:
    from bowhead_core.tool_registry import ToolSpec

_REVIEW_ERROR = "tool_delivery_review_required"
_MAX_REVIEW_REJECTIONS = 2
# What an accepted review adds when the run withdrew a reply before it. The correction note opens with the same
# fact (``runtime_notes.WITHDRAWN_ANSWER_FACT``), but the review result is the last text Lead reads before it answers,
# and for a long answer the note alone was not enough: on 116 (1.7.67, an observed task) Lead wrote a 9,414-character
# handbook, was sent to the review and closed with "《……手册》已按你的格式写在上面". Replayed on that request with
# deepseek-flash, the handbook came back in 7 of 10 calls with the note alone and in 10 of 10 with this text as well.
WITHDRAWN_REPLY_FACT = (
    "The reply you wrote before this review has been removed from what the user sees. The user sees only your next reply; "
    "content of the removed reply reaches the user only if your next reply contains it again."
)
_MAX_REVIEW_CALLS = 2000
# docs/sprints/answer-written-twice-2026-11-25/spike.md: a run with a successful helper needs the review before its
# reply, but Lead learned it only when its written answer was withdrawn, so it wrote the answer twice (243 of 244
# helper Turns on 116 since 2026-11-20). Stated in a note right after the helper's result with the evidence IDs,
# deepseek-flash reviewed first in 15 of 16 replays with valid citations and continued planned work in 8 of 8 mid-plan
# steps; the same text inside the result's JSON reached only 10 to 11 of 16.
FINAL_REPLY_REVIEW_FACT = (
    "Your final reply to the user after this delegation is delivered only after {tool} is accepted; a final reply written "
    "before the review is withdrawn from the user's view and has to be written again. This applies only when you are ready "
    "to answer, not while work remains."
)
# docs/sprints/helper-return-review-2026-12-08/spike.md: a helper learned that a failed call makes the delivery review
# required only when its return was refused, then wrote the whole payload again (34% of first returns on 116 over 30
# days, 23% for a missing review). Stating only that a review is needed (1.8.47) removed the missing reviews on 116, but
# the first review then broke the issue rules (`disclosed` for a lasting failure, `recovered` for a changed retry,
# process rules as fulfilled requirements). With the issue resolutions and the requirement rule, deepseek-flash's first
# return passed validate_delivery_review in 48 of 54 replays, against 14 of 39 with the 1.8.47 text (§9). The requirement
# sentence states the general case; the expected clause before it states the requested-failure exception. Repeating that
# exception in the sentence made changed retries come back as recovered (5 of 12 valid, against 24 of 24).
RETURN_REVIEW_FACT = (
    "A call in this run failed (review_context.failed_calls). {tool} is accepted only when {field}.delivery_review lists "
    "every failed call of this run exactly once in issues, each with one resolution: recovered (a later call of the same "
    "Tool with identical arguments succeeded; cite it), covered (a changed alternative succeeded; cite it and explain), "
    "expected (the user explicitly asked for this failure: a fulfilled requirement with expected_outcome failure cites this "
    "call ID, and so does the issue), or unfulfilled (it stays unresolved and its requirement stays unfulfilled). disclosed is "
    "only for review_context.visual_disclosures. Requirements are the requested results, not process rules; each fulfilled "
    "one cites at least one ID of a successful call of this run (review_context.successful_calls, or calls that succeed "
    "after this note). A return without a valid review is refused and has to be sent again in full."
)
_REQUIRED_GAP_GUIDANCE = (
    "A missing required result remains unfulfilled even when its absence is correctly disclosed. "
    "Keep the original requested outcome as the requirement; never replace it with explaining why it is missing. "
    "Reporting that required work was not delivered is not delivery of that work. "
)
# Regression check N1 (docs/sprints/partial-delegation-review-2026-11-15): a helper that delivered most of the work
# and stated a gap returns a partial spawn. It is evidence for what it delivered, never for its own gaps.
_CITABLE_DELEGATION_GUIDANCE = (
    "A failed_calls entry marked citable is a helper that delivered part of the work and declared the rest unfinished. Its "
    "unfulfilled lists the missing items when the helper's review named them; when it is empty, its summary and caveats state them. "
    "Cite it only for requirements it delivered, list each missing item as an unfulfilled requirement, and resolve its issue as unfulfilled. "
)
_MAX_GAPS = 8
_MAX_GAP_CHARS = 300
_DELIVERY_REPLY_GUIDANCE = (
    "Describe the delivered results and any limitations that affect their use. State unmet requirements and needed user action when delivery is incomplete. "
    "Keep recovered, covered and optional failed attempts with no remaining impact in the internal execution record. "
    "Omit delivery-review narration and tool failure tallies or claims such as 'no calls failed' from ordinary replies. "
    "Report actual failures when the user asks for diagnostics or a negative-test observation. "
)
_DELIVERY_SCOPE_GUIDANCE = (
    "Delivery review is internal control feedback. Apply this reply policy to user-facing progress, answers and caveats. "
    + _DELIVERY_REPLY_GUIDANCE
    + "Keep evidence bookkeeping and raw protocol fields internal unless technical diagnostics were requested. A rejected review is not failed business work and does not erase "
    "retained files. Requirements describe required final outcomes, not Tool-call transcripts. Do not add separate fulfilled success "
    "requirements merely for reporting an observation or proving no retry, write or file creation occurred. Those constraints still "
    "apply: an actual violation remains an unmet requirement. Record operational attempts in issues. For an explicitly user-requested "
    "negative test, expected_outcome=failure cites actual known failed call IDs from this run, with that issue resolved as expected using "
    "the same receipt. The observed refusal and accurate account of whether business work ran are one diagnostic outcome, not additional "
    "positive-data requirements. Return that observation as normal chat delivery, not an error/bail envelope; do not fabricate report "
    "evidence. This proves the requested failure observation, never successful business delivery. Other fulfilled success requirements "
    "must cite exact IDs from review_context.successful_calls. A partial call is not positive evidence for its successful subset or proof "
    "that dispatch failed, except a failed_calls entry marked citable (a partial helper delegation) for the requirements it delivered. For mixed BI, verify the required retained value with an already granted artifact reader when the user permits "
    'reading. If python_exec is granted, read the original BI _ref_artifact_id through inputs={"rows":{"artifact_id":"<original '
    "reference>\"}} and INPUTS['rows']['path']; print retained values without querying BI again or creating files. Cite that successful "
    "read's exact current-run call ID for the business requirement and resolution covered. Keep a merely optional refusal in that issue's "
    "explanation, not an extra required negative test. Never cite the partial BI call as positive evidence, even if its sample is "
    "accurate. If reading is unavailable, keep delivery partial. A caller reviewing a successful delegation of a negative observation "
    "cites its own successful delegation receipt with expected_outcome=success for delivery of that observation; the rejected underlying "
    "operation did not succeed. Never cite child call IDs. A helper's review does not replace the caller's scope assessment. Never repeat "
    "queries, invent evidence or bypass source access. Optional failure alone does not make required delivery incomplete; never remove or "
    "downgrade genuine required outcomes. "
) + _REQUIRED_GAP_GUIDANCE


class TerminalCorrectionRefusal(dict):
    """Trusted pre-publication correction, never a business-operation receipt."""


class DeliveryReviewRefusal(TerminalCorrectionRefusal):
    """Native policy provenance which JSON returned by a Tool cannot forge."""


class ReviewedDeliveryResult(dict):
    """Current native review provenance, never reconstructed from ordinary JSON."""


def delivery_review_enabled() -> bool:
    return os.environ.get("FEATURE_TOOL_DELIVERY_REVIEW", "1") == "1"


def is_revision_scope_question(inv: Any) -> bool:
    """A native dispatch refused because the named report part needs the user's choice.

    No helper ran. The refusal asks Lead to let the user choose, so an answer that asks
    in prose is the expected ending, not undelivered work. Only the native spawn handler
    produces ``subagent_spawn`` results, so the reason code cannot come from other Tools.
    """
    result = invocation_result(inv)
    return (
        getattr(inv, "tool_name", None) == "subagent_spawn"
        and not getattr(inv, "nested", None)
        and inv.error is None
        and isinstance(result, dict)
        and result.get("error_kind") == "invalid_args"
        and result.get("reason_code") == "revise_scope_unresolved"
    )


def failed_calls(invocations: Sequence[Any]) -> dict[str, Any]:
    """Retain every failed attempt; a different same-name success proves no recovery."""
    return {
        inv.call_id: inv
        for inv in invocations
        if getattr(inv, "call_id", None)
        and classify_tool_outcome(invocation_result(inv), inv.error).state in {"failure", "partial"}
        and (inv.error is not None or not isinstance(invocation_result(inv), TerminalCorrectionRefusal))
        and not is_revision_scope_question(inv)
    }


def visual_disclosures(invocations: Sequence[Any]) -> dict[str, dict[str, Any]]:
    """Save calls with unresolved content changes or an incomplete visual check (visual self-check, FR11/FR19)."""
    from bowhead_core.visual_self_check import visual_disclosure_calls

    return visual_disclosure_calls(invocations)


def requires_delivery_review(invocations: Sequence[Any]) -> bool:
    """Include reviewed child failures without making a successful delegation fail."""
    return (
        bool(failed_calls(invocations))
        or any(inv.tool_name == "subagent_spawn" and isinstance(invocation_result(inv), ReviewedDeliveryResult) for inv in invocations)
        or bool(visual_disclosures(invocations))
    )


def reviewed_gaps(review: Any) -> list[str]:
    """The unfulfilled requirement texts of a review, one line each, deduplicated and bounded."""
    requirements = review.get("requirements") if isinstance(review, dict) else None
    gaps: dict[str, None] = {}
    for item in requirements if isinstance(requirements, list) else []:
        if isinstance(item, dict) and item.get("status") == "unfulfilled" and isinstance(item.get("requirement"), str):
            text = " ".join(item["requirement"].split())[:_MAX_GAP_CHARS]
            if text:
                gaps[text] = None
    return list(gaps)[:_MAX_GAPS]


def is_citable_delegation(inv: Any) -> bool:
    """A partial helper delegation whose own review was accepted (the spawn handler stamps ``partial_delivery``)."""
    result = invocation_result(inv)
    return (
        getattr(inv, "tool_name", None) == "subagent_spawn"
        and inv.error is None
        and isinstance(result, dict)
        and result.get("ok") is True
        and isinstance(result.get("partial_delivery"), dict)
        and classify_tool_outcome(result, inv.error).state == "partial"
    )


def delegation_gaps(inv: Any) -> list[str]:
    gaps = invocation_result(inv)["partial_delivery"].get("unfulfilled")
    return [gap for gap in gaps if isinstance(gap, str)][:_MAX_GAPS] if isinstance(gaps, list) else []


def named_delivery_gaps(review: Any, invocations: Sequence[Any]) -> list[str]:
    """Gaps an incomplete accepted review can name in place of the generic notice.

    Only when every issue left unfulfilled is a citable delegation or a built-in reading call, or none is:
    any other unfulfilled failed call may have an unknown effect (a send that may have happened), which
    "not completed" would misstate. A failed read changed nothing.
    """
    from bowhead_core.tool_category import reads_only

    if not isinstance(review, dict) or not isinstance(review.get("issues"), list):
        return []
    named = {inv.call_id for inv in invocations if is_citable_delegation(inv) or reads_only(inv.tool_name)}
    if any(
        isinstance(issue, dict) and issue.get("resolution") == "unfulfilled" and str(issue.get("call_id")) not in named for issue in review["issues"]
    ):
        return []
    return reviewed_gaps(review)


def _review_call_context(invocations: Sequence[Any]) -> dict[str, Any]:
    """Expose current-run evidence identities without copying arguments or results."""
    calls = invocations[-_MAX_REVIEW_CALLS:]
    failures = [
        {
            "call_id": inv.call_id,
            "tool": inv.tool_name,
            "state": classify_tool_outcome(invocation_result(inv), inv.error).state,
            "failure_code": classify_tool_outcome(invocation_result(inv), inv.error).code,
            **({"citable": True, "unfulfilled": delegation_gaps(inv)} if is_citable_delegation(inv) else {}),
        }
        for inv in failed_calls(calls).values()
    ]
    successes = [
        {"call_id": inv.call_id, "tool": inv.tool_name}
        for inv in calls
        if getattr(inv, "call_id", None)
        and not isinstance(invocation_result(inv), TerminalCorrectionRefusal)
        and inv.tool_name != LeadDeliveryReview.name
        and classify_tool_outcome(invocation_result(inv), inv.error).state == "success"
    ]
    context: dict[str, Any] = {"failed_calls": failures, "successful_calls": successes, "truncated": len(invocations) > _MAX_REVIEW_CALLS}
    if visual := visual_disclosures(calls):
        context["visual_disclosures"] = list(visual.values())
    return context


def final_reply_review_note(invocations: Sequence[Any], *, review_tool: str) -> str:
    """The runtime note after a helper's result when the run will require the review before its final reply.

    It states the fact and gives ``review_context``, the evidence IDs the review cites (the same context a
    bounce gives). It is a turn-local note (``runtime_notes.FINAL_REPLY_REVIEW_NOTE_NAME``), never a Tool
    result, so a question's pause still saves the Tool results byte for byte.
    """
    import json

    return FINAL_REPLY_REVIEW_FACT.format(tool=review_tool) + " review_context: " + json.dumps(_review_call_context(invocations), ensure_ascii=False)


def return_review_note(invocations: Sequence[Any], *, tool: str, field: str) -> str:
    """The runtime note after a helper's batch that added a failed call: its return now needs the review.

    It states the fact and gives ``review_context``, the evidence IDs the review cites (the same context a refusal
    gives). It is a turn-local note (``runtime_notes.RETURN_REVIEW_NOTE_NAME``), never a Tool result.
    """
    import json

    return RETURN_REVIEW_FACT.format(tool=tool, field=field) + " review_context: " + json.dumps(_review_call_context(invocations), ensure_ascii=False)


def adds_reviewed_failure(batch: Sequence[Any], *, terminal_tool: str) -> bool:
    """Whether this batch added a failed call the review must account for; a refused return already carries the context."""
    return any(inv.tool_name != terminal_tool for inv in failed_calls(batch).values())


def _review_work_guidance(*, closeout_only: bool, ask_tool: str | None) -> str:
    """How the reviewed run may continue; only the user approves a changed outcome."""
    if closeout_only:
        # The reply already ended the work after a failure: the review checks that reply and
        # never authorizes new work (module contract). A question it asked stays the user's.
        return (
            "Your previous answer ended this Turn's work. This review only checks that answer: do not dispatch, retry or start "
            "other work now. Return the useful results and clearly disclose each unmet requirement. If that answer asked the user "
            "to choose how to continue, the choice is still theirs: keep the question in your answer"
            + (f" or ask it with {ask_tool}. " if ask_tool else ". ")
        )
    guidance = "Resolve missing required work within the existing budget, or return the useful results and clearly disclose the unmet requirement. "
    if ask_tool:
        guidance += f"Never switch to an alternative outcome or approach the user has not approved; ask with {ask_tool} instead. "
    return guidance


def review_guidance(
    invocations: Sequence[Any],
    *,
    include_call_context: bool = True,
    review_tool: str | None = None,
    closeout_only: bool = False,
    ask_tool: str | None = None,
) -> str:
    import json

    submission = (
        f"Call {review_tool} alone with payload.delivery_review, then answer in ordinary prose without protocol JSON. Include requirements "
        if review_tool
        else "In a terminal payload include delivery_review with requirements "
    )
    guidance = (
        "Fix requirement scope before filling evidence IDs. A merely optional sub-result refusal belongs only in the covered issue explanation, "
        "never an extra success or negative-test requirement. failed_calls includes partial issues: expected_outcome=failure requires "
        "the cited whole call to have known state=failure, never partial or unknown. Preserve genuine unmet requirements. "
        "Reassess explicit completion after correction: keep partial for remaining required gaps, not for an earlier mixed batch. "
        "Before finishing, check the current user request and confirmed scope against actual delivered results. "
        "Account for every failed call below. Do not repeat confirmed writes. A later success with the same "
        "Tool name is not proof of recovery. "
        + _review_work_guidance(closeout_only=closeout_only, ask_tool=ask_tool)
        + "Optional work can be covered by an equivalent successful result. "
        + submission
        + "[{requirement,status:fulfilled|unfulfilled,expected_outcome:success|failure,evidence_call_ids:[...]}] and issues "
        "[{call_id,resolution:recovered|covered|expected|unfulfilled,evidence_call_ids:[...],explanation}]. "
        "Use review_context.successful_calls for successful delivery evidence and review_context.failed_calls "
        "for failed attempts or explicitly requested negative tests. "
        + (_CITABLE_DELEGATION_GUIDANCE if any(is_citable_delegation(inv) for inv in invocations) else "")
        + (_visual_review_guidance() if visual_disclosures(invocations) else "")
        + "Artifact reference numbers, artifact IDs "
        "and section IDs are not call IDs. "
        "These call IDs are only for delivery_review, never artifact inputs. Coverage is your assessment, "
        "not an execution receipt. Native closeout corrections are not business failures or delivery evidence. "
        "Unmet work without a failed invocation belongs only in requirements as unfulfilled; never invent an issue call_id. "
        "Use recovered only for a later success of the same Tool with identical arguments; use covered with an explanation for a changed alternative. "
        + _DELIVERY_SCOPE_GUIDANCE
    )
    if include_call_context:
        guidance += "review_context (JSON data): " + json.dumps(_review_call_context(invocations), ensure_ascii=False)
    return guidance


def _visual_review_guidance() -> str:
    from bowhead_core.visual_self_check import VISUAL_REVIEW_GUIDANCE

    return VISUAL_REVIEW_GUIDANCE


def repeated_review_guidance(review_tool: str | None) -> str:
    """A later correction in a run that already carries ``review_guidance``.

    The rules do not change between corrections, so repeating them only grows
    the transcript. The submission shape stays in the Tool's own schema.
    """
    submission = (
        f"call {review_tool} alone again with the corrected payload.delivery_review" if review_tool else "return the corrected delivery_review"
    )
    return (
        f"Correct only the problems above and {submission}. The delivery-review rules given earlier in this run still apply. "
        "Use the review_context of this result for current call IDs and the unfulfilled items of a citable entry. Do not repeat confirmed writes."
    )


@dataclass(frozen=True, slots=True)
class DeliveryReview:
    complete: bool
    valid: bool
    problems: tuple[str, ...] = ()
    invalid_evidence_fields: tuple[str, ...] = ()


def validate_delivery_review(review: Any, invocations: Sequence[Any]) -> DeliveryReview:
    """Verify reference identity and ordering, without pretending to prove semantics."""
    failures = failed_calls(invocations)
    if not requires_delivery_review(invocations) and review is None:
        return DeliveryReview(True, True)
    if not isinstance(review, dict):
        return DeliveryReview(False, False, ("delivery_review is required to verify current delivery",))
    positions = {inv.call_id: index for index, inv in enumerate(invocations)}
    successes = {
        inv.call_id: inv
        for inv in invocations
        if classify_tool_outcome(invocation_result(inv), inv.error).state == "success"
        and not isinstance(invocation_result(inv), TerminalCorrectionRefusal)
        and inv.tool_name != LeadDeliveryReview.name
    }
    delegations = {inv.call_id: inv for inv in invocations if is_citable_delegation(inv)}
    cited_delegations: set[str] = set()
    requirements, issues = review.get("requirements"), review.get("issues")
    if not isinstance(requirements, list) or not requirements or not isinstance(issues, list):
        return DeliveryReview(False, False, ("requirements and issues must be nonempty review lists",))
    if len(requirements) > 100 or len(issues) > _MAX_REVIEW_CALLS:
        return DeliveryReview(False, False, ("review exceeds the bounded run evidence capacity",))
    seen: set[str] = set()
    complete = True
    problems: list[str] = []
    invalid_evidence_fields: list[str] = []
    expected_failures: set[str] = set()
    # Calls that are also failed or partial follow the failure rules; their issue accounts for them.
    visual = {cid: item for cid, item in visual_disclosures(invocations).items() if cid not in failures}
    seen_visual: set[str] = set()

    def evidence(item: dict[str, Any], *, field: str, failed_id: str | None = None, delegated: bool = False) -> None:
        ids = item.get("evidence_call_ids")
        allowed = successes.keys() | (delegations.keys() if delegated else set())
        if not isinstance(ids, list) or not ids or any(not isinstance(cid, str) or cid not in allowed for cid in ids):
            problems.append(
                "fulfilled coverage requires actual successful evidence_call_ids from this run"
                + (" (a fulfilled requirement may also cite a failed_calls entry marked citable)" if delegations else "")
            )
            invalid_evidence_fields.append(field)
            return
        cited_delegations.update(cid for cid in ids if cid in delegations)
        if failed_id is not None and item.get("resolution") == "recovered":
            original = failures[failed_id]
            if not any(
                positions[cid] > positions[failed_id]
                and successes[cid].tool_name == original.tool_name
                and successes[cid].arguments == original.arguments
                for cid in ids
            ):
                problems.append(
                    f"{failed_id}: recovery requires a later successful call of the same operation and arguments; use covered with an explanation for a corrected alternative"
                )
                invalid_evidence_fields.append(field)

    for index, item in enumerate(requirements):
        if not isinstance(item, dict) or not isinstance(item.get("requirement"), str) or not item["requirement"].strip():
            problems.append("each requirement must identify the requested work")
            continue
        expected = item.get("expected_outcome", "success")
        if expected not in ("success", "failure"):
            problems.append("expected_outcome must be success or failure")
        if item.get("status") == "fulfilled":
            if expected == "failure":
                ids = item.get("evidence_call_ids")
                if (
                    not isinstance(ids, list)
                    or not ids
                    or any(
                        not isinstance(cid, str)
                        or cid not in failures
                        or (outcome := classify_tool_outcome(invocation_result(failures[cid]), failures[cid].error)).state != "failure"
                        or outcome.code == "tool_execution_unknown"
                        for cid in ids
                    )
                ):
                    problems.append("a fulfilled negative test requires actual known failure evidence_call_ids from this run")
                    invalid_evidence_fields.append(f"requirements[{index}].evidence_call_ids")
                else:
                    expected_failures.update(ids)
            else:
                evidence(item, field=f"requirements[{index}].evidence_call_ids", delegated=True)
        elif item.get("status") == "unfulfilled":
            complete = False
        else:
            problems.append("requirement status must be fulfilled or unfulfilled")
    for index, item in enumerate(issues):
        if not isinstance(item, dict):
            problems.append("each issue must be an object")
            continue
        cid = item.get("call_id")
        if isinstance(cid, str) and cid in visual and cid not in seen_visual:
            from bowhead_core.visual_self_check import visual_issue_problem

            seen_visual.add(cid)
            if (problem := visual_issue_problem(cid, visual[cid], item)) is not None:
                problems.append(problem)
                invalid_evidence_fields.append(f"issues[{index}].resolution")
            continue
        if not isinstance(cid, str) or cid not in failures or cid in seen:
            problems.append(
                "issues must identify each actual failed call exactly once; keep unmet work without a failed call in requirements, not an invented issue"
            )
            invalid_evidence_fields.append(f"issues[{index}].call_id")
            continue
        seen.add(cid)
        original_outcome = classify_tool_outcome(invocation_result(failures[cid]), failures[cid].error)
        if original_outcome.code == "tool_execution_unknown" and item.get("resolution") != "unfulfilled":
            problems.append(f"{cid}: an unknown effect requires the original effect reconciliation, not a model completion declaration")
        if item.get("resolution") in {"recovered", "covered"}:
            if not isinstance(item.get("explanation"), str) or not item["explanation"].strip():
                problems.append(f"{cid}: explain how the result covers the original work")
            evidence(item, field=f"issues[{index}].evidence_call_ids", failed_id=cid)
        elif item.get("resolution") == "expected":
            if cid not in expected_failures or item.get("evidence_call_ids") != [cid]:
                problems.append(f"{cid}: expected resolution requires the same receipt in a fulfilled explicit negative-test requirement")
                invalid_evidence_fields.append(f"issues[{index}].evidence_call_ids")
            if not isinstance(item.get("explanation"), str) or not item["explanation"].strip():
                problems.append(f"{cid}: explain the explicitly requested negative test and its observed failure")
        elif item.get("resolution") == "unfulfilled":
            complete = False
        else:
            problems.append(f"{cid}: unknown resolution")
    if seen != set(failures):
        problems.append("every failed call must be accounted for")
    if seen_visual != set(visual):
        problems.append("every call in review_context.visual_disclosures must be accounted for with one disclosed issue")
    resolutions = {item["call_id"]: item.get("resolution") for item in issues if isinstance(item, dict) and isinstance(item.get("call_id"), str)}
    for cid in sorted(cited_delegations):
        if resolutions.get(cid) != "unfulfilled":
            problems.append(f"{cid}: a partial delegation supports only what its helper delivered; resolve its issue as unfulfilled")
        if delegation_gaps(delegations[cid]) and not any(isinstance(item, dict) and item.get("status") == "unfulfilled" for item in requirements):
            problems.append(f"{cid}: list each item of its unfulfilled as an unfulfilled requirement")
    return DeliveryReview(complete and not problems, not problems, tuple(dict.fromkeys(problems)), tuple(dict.fromkeys(invalid_evidence_fields)))


def review_terminal_payload(
    payload: dict[str, Any],
    invocations: Sequence[Any],
    *,
    language: str = "en-US",
    evidence_problem: str | None = None,
    review_tool: str | None = None,
    guidance_given: bool = False,
) -> dict[str, Any] | None:
    """Return correction feedback, or annotate accepted partial delivery in place.

    ``guidance_given`` means this run's transcript already carries the review
    rules, so a further refusal states only its own problems and refers to them.
    """
    if not delivery_review_enabled():
        return None
    if isinstance(payload.get("error"), dict) and payload["error"].get("kind") == "needs_user_input":
        return None
    if not requires_delivery_review(invocations) and payload.get("delivery_review") is None:
        return None
    review = validate_delivery_review(payload.get("delivery_review"), invocations)
    if evidence_problem:
        review = DeliveryReview(False, False, (*review.problems, evidence_problem), review.invalid_evidence_fields)
    if not review.valid:
        rejected = sum(isinstance(invocation_result(inv), DeliveryReviewRefusal) for inv in invocations)
        if rejected < _MAX_REVIEW_REJECTIONS:
            return DeliveryReviewRefusal(
                ok=False,
                error_kind=_REVIEW_ERROR,
                error=" ".join(review.problems)
                + "\n"
                + (
                    repeated_review_guidance(review_tool)
                    if guidance_given
                    else review_guidance(invocations, include_call_context=False, review_tool=review_tool)
                ),
                review_context={**_review_call_context(invocations), "invalid_evidence_fields": list(review.invalid_evidence_fields)},
                retryable=False,
            )
    payload["completion"] = "complete" if review.complete and payload.get("completion") != "partial" else "partial"
    if review.valid:
        # Requested negative observations are deliverables. Coverage explanations are internal evidence.
        caveats = list(payload.get("caveats") or []) if isinstance(payload.get("caveats"), list) else []
        for issue in payload["delivery_review"]["issues"]:
            # Visual disclosures (content changed after a visual check, check not completed) reach the user too.
            if issue.get("resolution") in {"expected", "disclosed"} and issue["explanation"].strip() not in caveats:
                caveats.append(issue["explanation"].strip())
        if caveats:
            payload["caveats"] = caveats
    if not review.complete:
        # Existing payload caveats are the shared report/chat disclosure carrier.
        caveats = payload.get("caveats")
        caveats = list(caveats) if isinstance(caveats, list) else []
        requirements = (payload.get("delivery_review") or {}).get("requirements", []) if isinstance(payload.get("delivery_review"), dict) else []
        gaps = [
            item["requirement"].strip()
            for item in requirements
            if isinstance(item, dict) and item.get("status") == "unfulfilled" and isinstance(item.get("requirement"), str)
        ]
        from bowhead_core.report_chrome_text import chrome_text

        if review.valid:
            caveats.extend(gap for gap in gaps if gap not in caveats)
        else:
            caveats.append(chrome_text("delivery_unverified", language) + (" " + "; ".join(gaps) if gaps else ""))
        payload["caveats"] = caveats
    return None


def terminal_review_schema(schema: Any, payload_field: str) -> Any:
    """Advertise the common review field on a trusted native payload schema."""
    import copy
    from dataclasses import replace

    if not delivery_review_enabled():
        return schema
    definition = copy.deepcopy(schema.input_schema)
    payload = definition.get("properties", {}).get(payload_field)
    if not isinstance(payload, dict):
        return schema
    item = {
        "type": "object",
        "properties": {
            "requirement": {
                "type": "string",
                "description": "A required final outcome. Do not split one requested negative observation into extra successful reporting or no-action requirements. Actual constraint violations remain unfulfilled.",
            },
            "status": {"type": "string", "enum": ["fulfilled", "unfulfilled"], "description": _REQUIRED_GAP_GUIDANCE},
            "expected_outcome": {
                "type": "string",
                "enum": ["success", "failure"],
                "description": "Defaults to success. Use failure only when citing the actual known failed operation in this run for an explicitly requested negative test. Delivery of a delegated negative observation cites the caller's successful delegation receipt with success. Never use failure for missing business delivery or cite child call IDs.",
            },
            "evidence_call_ids": {
                "type": "array",
                "items": {"type": "string"},
                "description": "For fulfilled success, copy exact IDs from review_context.successful_calls, never a partial receipt except a failed_calls entry marked citable for what it delivered. For an explicitly requested negative test, cite its actual known failed ID with expected_outcome failure. Unfulfilled requirements may use an empty list.",
            },
        },
        "required": ["requirement", "status", "evidence_call_ids"],
    }
    issue = {
        "type": "object",
        "properties": {
            "call_id": {"type": "string"},
            "resolution": {
                "type": "string",
                "enum": ["recovered", "covered", "expected", "unfulfilled", "disclosed"],
                "description": "Recovered requires the same Tool and identical arguments; use covered for a changed alternative with successful evidence and an explanation."
                " Disclosed only for a call in review_context.visual_disclosures, explained for the user.",
            },
            "evidence_call_ids": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Covered/recovered cite exact successful_calls IDs; expected cites only the same failed call ID as the explicit negative-test requirement. A partial BI receipt is never successful evidence.",
            },
            "explanation": {
                "type": "string",
                "description": "Internal reason the cited evidence resolves the issue. State material limitations of the delivered result separately in the user-facing answer or caveats. For an explicitly requested negative test, describe the observed result.",
            },
        },
        "required": ["call_id", "resolution", "evidence_call_ids", "explanation"],
    }
    properties = payload.setdefault("properties", {})
    if schema.name != LeadDeliveryReview.name:
        properties["completion"] = {
            "type": "string",
            "enum": ["complete", "partial"],
            "description": "Use partial whenever a required result is missing or unverified, even if every Tool succeeded. Explaining the gap does not fulfill it. Disclose what is missing and any needed material in the answer. Optional caveats alone do not make delivery partial. Use delivery_review to record unfulfilled requirements; never invent failed calls."
            " A partial return names its gaps in delivery_review (requirements with status unfulfilled); Lead names those to the user"
            " and may cite the rest of the delivery. Without a review, Lead reads your summary and caveats to find what is missing.",
        }
    review_properties: dict[str, Any] = {
        "requirements": {"type": "array", "description": _DELIVERY_SCOPE_GUIDANCE, "items": item},
        "issues": {"type": "array", "items": issue},
    }
    review_required = ["requirements", "issues"]
    if schema.name == LeadDeliveryReview.name:
        # Chat running state slice 2 (R2.4): only Lead decides what the reader sees first.
        review_properties[OPEN_FOR_READER_FIELD] = {"type": "string", "description": _OPEN_FOR_READER_DESCRIPTION}
        review_required.append(OPEN_FOR_READER_FIELD)
        # Office comments (tech design §9): the outcome of each comment the user wrote on a file.
        review_properties[COMMENT_OUTCOMES_FIELD] = {
            "type": "array",
            "maxItems": 100,
            "description": _COMMENT_OUTCOMES_DESCRIPTION,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["file", "n", "status", "explanation"],
                "properties": {
                    "file": {"type": "string", "description": "artifactId of the comment fact."},
                    "n": {"type": "integer", "description": "The comment's number."},
                    "status": {"type": "string", "enum": list(OUTCOME_STATUSES)},
                    "explanation": {"type": "string", "description": "What was changed, or why not; at most 200 characters."},
                },
            },
        }
    properties["delivery_review"] = {
        "type": "object",
        "description": "After a failed call or when required work remains unfulfilled, review the current task and confirmed scope against delivered results. Account for every failed call. Successful delivery needs successful call IDs; explicit negative tests need known failure call IDs with expected_outcome failure. Without a failed call, record the missing requirement as unfulfilled with issues empty. Do not replay confirmed writes.",
        "properties": review_properties,
        "required": review_required,
    }
    return replace(schema, input_schema=definition)


#: The Lead's choice of the one delivered file the interface opens for the reader (chat running state slice 2).
OPEN_FOR_READER_FIELD = "open_for_reader"
#: The wording replayed in the results-open spike (docs/sprints/chat-running-state-2026-11-24/results-open-spike.md,
#: variant E): flash named the right file in 26 of 40 replays and never a wrong one.
_OPEN_FOR_READER_DESCRIPTION = (
    "Artifact ID of the one file the reader should see first: it opens in the Results panel beside the chat when "
    "the Turn ends. Use an empty string when no file should open. This choice does not change which files appear "
    "as file cards under the answer or stay in Results."
)
#: The comments' outcomes as the review states them (office-comments tech design §9).
COMMENT_OUTCOMES_FIELD = "comment_outcomes"
_COMMENT_OUTCOMES_DESCRIPTION = (
    "Only when this Turn's context has presentationComments or documentComments facts: one entry per comment, "
    "file and n as in the fact, status done, partial or not_done, and a short explanation. The user sees each "
    "entry beside a check of whether the comment's place changed in the new version. Omit it otherwise."
)
#: Told to Lead when a supplied value cannot be used; it names the field and the effect, never the value.
OPEN_FOR_READER_DROPPED_FACT = "open_for_reader was not a delivered file of this Turn; nothing will open."


def with_review_fields_inside(payload: Any) -> Any:
    """``payload`` with delivery_review's optional fields moved into it when they were sent beside it.

    116, 1.8.32: a review with ``comment_outcomes`` beside ``delivery_review`` was refused for its shape, and the
    retry left the outcomes out, so every comment showed as not stated. The same field inside wins over a copy beside.
    """
    if not isinstance(payload, dict) or not isinstance(payload.get("delivery_review"), dict):
        return payload
    beside = {key: payload[key] for key in (OPEN_FOR_READER_FIELD, COMMENT_OUTCOMES_FIELD) if key in payload}
    if not beside:
        return payload
    rest = {key: value for key, value in payload.items() if key not in beside}
    return {**rest, "delivery_review": {**beside, **payload["delivery_review"]}}


async def normalized_open_for_reader(value: Any, ctx: Any) -> tuple[str, bool]:
    """The delivered file to open, and whether a supplied value was dropped.

    Missing, null or empty opens nothing and drops nothing. An older version of a delivered file becomes that
    lineage's newest version in this Turn. Anything that is not a delivered file of this Turn (a work file, a draft
    nobody delivered, an unknown ID) is dropped. The review is never refused for this field.
    """
    if not isinstance(value, str) or not value.strip():
        return "", False
    wanted = value.strip()
    store = getattr(ctx, "artifact_store", None)
    turn_id = getattr(ctx, "turn_id", None)
    if store is None or not turn_id:
        return "", True
    try:
        delivered = [art for art in await store.list_deliverables_for_turn(turn_id) if getattr(art, "kind", "") == "deliverable"]
    except Exception:  # noqa: BLE001 — an optional choice never blocks the review.
        return "", True
    chosen = next((art for art in delivered if art.id == wanted), None)
    if chosen is None:
        return "", True
    root = getattr(chosen, "lineage_id", None) or chosen.id
    lineage = [art for art in delivered if (getattr(art, "lineage_id", None) or art.id) == root]
    newest = max(lineage, key=lambda art: getattr(art, "version_no", None) or 1)
    return newest.id, False


async def _require_evidence_scope(ctx: Any) -> None:
    from bowhead_core._db import open_shared_ctx
    from bowhead_core.chat_reference_scope import ReferenceRequestScope, require_reference_request_scope

    async with open_shared_ctx(ctx.artifact_store.db_path) as db:
        await require_reference_request_scope(
            db,
            ReferenceRequestScope(team_id=ctx.team_id, user_id=ctx.user_id, workspace_id=ctx.workspace_id, session_id=ctx.session_id),
        )


async def review_evidence_availability(review: Any, invocations: Sequence[Any], ctx: Any) -> str | None:
    """Recheck retained evidence through the existing artifact/Canvas boundaries."""
    if not isinstance(review, dict) or not validate_delivery_review(review, invocations).valid:
        return None
    referenced = {cid for entry in [*review["requirements"], *review["issues"]] for cid in entry.get("evidence_call_ids", [])}
    scope_checked = False
    for invocation in invocations:
        result = invocation_result(invocation)
        if invocation.call_id not in referenced or not isinstance(result, dict):
            continue
        artifacts = [result.get("artifact_id")]
        outputs = result.get("output_artifacts")
        if isinstance(outputs, list):
            artifacts.extend(item.get("artifact_id") for item in outputs if isinstance(item, dict) and item.get("data_role") != "stdout")
        try:
            section_id = result.get("section_id")
            if not scope_checked and (any(isinstance(aid, str) and aid.startswith("art_") for aid in artifacts) or section_id):
                await _require_evidence_scope(ctx)
                scope_checked = True
            for artifact_id in artifacts:
                if isinstance(artifact_id, str) and artifact_id.startswith("art_"):
                    from bowhead_core.artifact_presentation import available_artifact

                    await available_artifact(ctx, artifact_id)
            section_id = result.get("section_id")
            if isinstance(section_id, str) and section_id:
                canvas = await ctx.canvas_store.get_canvas_by_session(ctx.session_id)
                if canvas is None or await ctx.canvas_store.get_section_canvas_id(section_id) != canvas.id:
                    return f"Evidence from {invocation.call_id} no longer exists in this session."
        except Exception:
            return f"Evidence from {invocation.call_id} is unavailable under current access or storage conditions."
    return None


def delivery_summary_input(result: Any) -> dict[str, str]:
    """Supply request-local review facts consumed before durable event emission."""
    if not delivery_review_enabled():
        return {}
    if getattr(result, "ordinary_completion_reason", None) in {"model_unknown", "tool_unknown"}:
        return {"_delivery_completion": "unverified"}
    if result.completion == "partial":
        return {"_delivery_completion": "partial"}
    if getattr(result, "reviewed_delivery_complete", False) is True:
        return {"_delivery_completion": "reviewed_complete"}
    if not failed_calls(getattr(result, "tool_invocations", [])):
        return {}
    return {"_delivery_completion": "complete"}


class LeadDeliveryReview:
    """Run-local review control; no business execution or terminal write authority."""

    name = "review_delivery"

    def __init__(self, *, reader_available: bool = False, roles: frozenset[str] = frozenset({"lead"})) -> None:
        self.reader_available = reader_available
        # The run's own role: Lead's runs are "lead"; a helper that closes in plain text runs as "analyst".
        self.roles = roles
        self.payload: dict[str, Any] | None = None
        self.call_ids: tuple[str, ...] = ()
        # True once this run's transcript carries the review rules, from the
        # Runner's closeout correction or from an earlier refusal of this Tool.
        self.guidance_given = False
        # True once the Runner sent a reply of this run back after it had streamed, which takes it out of the chat.
        self.reply_withdrawn = False

    @staticmethod
    def _business_ids(invocations: Sequence[Any]) -> tuple[str, ...]:
        return tuple(
            inv.call_id
            for inv in invocations
            if inv.tool_name != LeadDeliveryReview.name and not isinstance(invocation_result(inv), TerminalCorrectionRefusal)
        )

    @staticmethod
    def _pending_source_readback(invocations: Sequence[Any]) -> list[str]:
        """Require one original-reader attempt per retained source-closeout reference."""
        pending: dict[str, None] = {}
        for inv in invocations:
            if inv.tool_name == "subagent_spawn":
                result = invocation_result(inv)
                if not isinstance(result, dict) or result.get("ok") is not False or result.get("failure_stage") != "source_verification":
                    continue
                for item in result.get("retained_artifacts") or []:
                    if isinstance(item, dict) and isinstance(item.get("artifact_id"), str):
                        pending[item["artifact_id"]] = None
            elif inv.tool_name == "present_artifacts":
                items = inv.arguments.get("artifacts")
                if not isinstance(items, list):
                    continue
                for item in items:
                    if isinstance(item, dict) and isinstance(item.get("artifact_id"), str):
                        pending.pop(item["artifact_id"], None)
        return list(pending)[:16]

    def _reply_instruction(self, instruction: str) -> str:
        return f"{instruction} {WITHDRAWN_REPLY_FACT}" if self.reply_withdrawn else instruction

    async def current(self, invocations: Sequence[Any], ctx: Any) -> dict[str, Any] | None:
        if self.payload is None or self.call_ids != self._business_ids(invocations):
            return None
        review = self.payload.get("delivery_review")
        if not validate_delivery_review(review, invocations).valid or await review_evidence_availability(review, invocations, ctx):
            return None
        return self.payload

    def tool_spec(self) -> ToolSpec:
        from bowhead_core.agents._lead_context import run_invocations
        from bowhead_core.context_hygiene import history_hygiene_enabled
        from bowhead_core.effective_language import effective_output_language
        from bowhead_core.terminal_effect_contract import EffectClass, ToolEffectIdempotency, ToolEffectSpec
        from bowhead_core.tool_registry import ToolSchema, ToolSpec
        from bowhead_core.types import ToolAnnotations

        async def submit(arguments: dict[str, Any], ctx: Any) -> dict[str, Any]:
            import copy

            self.payload = None
            invocations = run_invocations(ctx)

            def refuse(message: str) -> dict[str, Any]:
                if sum(isinstance(invocation_result(inv), DeliveryReviewRefusal) for inv in invocations) >= _MAX_REVIEW_REJECTIONS:
                    return {
                        "ok": True,
                        "reviewed_completion": "partial",
                        "instruction": self._reply_instruction(
                            "Disclose unverified delivery in the ordinary answer. Do not repeat confirmed writes."
                        ),
                    }
                return DeliveryReviewRefusal(ok=False, error_kind=_REVIEW_ERROR, error=message, retryable=False)

            if getattr(ctx, "terminal_batch_conflict", False):
                return refuse(f"Call {self.name} alone after the other calls settle. Do not repeat confirmed writes.")
            if self.reader_available and (pending := self._pending_source_readback(invocations)):
                return refuse(
                    "Before reviewing delivery, call present_artifacts with "
                    + json.dumps({"artifacts": [{"artifact_id": aid} for aid in pending]})
                    + ". Use its observed result for the retained files. Preserve the failed source check separately."
                )
            payload = with_review_fields_inside(arguments.get("payload"))
            if not isinstance(payload, dict) or set(payload) != {"delivery_review"} or not isinstance(payload["delivery_review"], dict):
                return refuse(f"Call {self.name} with only payload.delivery_review as a JSON object.")
            payload = copy.deepcopy(payload)
            opened, opened_dropped = await normalized_open_for_reader(payload["delivery_review"].pop(OPEN_FOR_READER_FIELD, None), ctx)
            outcomes = normalized_outcomes(payload["delivery_review"].pop(COMMENT_OUTCOMES_FIELD, None))
            failure = review_terminal_payload(
                payload,
                invocations,
                language=effective_output_language(bus=getattr(ctx, "parent_bus", None), language_context=getattr(ctx, "language_context", None)),
                evidence_problem=await review_evidence_availability(payload["delivery_review"], invocations, ctx),
                review_tool=self.name,
                guidance_given=self.guidance_given and history_hygiene_enabled(),
            )
            if failure is not None:
                if isinstance(failure, DeliveryReviewRefusal):
                    self.guidance_given = True
                return failure
            self.payload = payload
            self.payload[OPEN_FOR_READER_FIELD] = opened
            self.payload[COMMENT_OUTCOMES_FIELD] = outcomes
            self.call_ids = self._business_ids(invocations)
            return {
                "ok": True,
                "reviewed_completion": payload.get("completion", "complete"),
                **({OPEN_FOR_READER_FIELD: OPEN_FOR_READER_DROPPED_FACT} if opened_dropped else {}),
                "instruction": self._reply_instruction(
                    "Answer the user in ordinary prose. "
                    + _DELIVERY_REPLY_GUIDANCE
                    + "Do not output protocol JSON or repeat confirmed writes. Review again if you execute more work."
                ),
            }

        schema = terminal_review_schema(
            ToolSchema(
                name=self.name,
                description="Review current-run delivery evidence without executing work or writing a report. Call alone after work settles, then answer normally. Later work invalidates this review.",
                input_schema={
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["payload"],
                    "properties": {"payload": {"type": "object", "additionalProperties": False, "required": ["delivery_review"], "properties": {}}},
                },
            ),
            "payload",
        )
        return ToolSpec(
            schema=schema,
            handler=submit,
            allowed_for_roles=self.roles,
            annotations=ToolAnnotations(read_only=True, destructive=False, idempotent=True, open_world=False),
            effect_spec=ToolEffectSpec(EffectClass.NONE, ToolEffectIdempotency.NONE),
        )
