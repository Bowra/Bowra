"""Authenticated capability negotiation for the Results read model."""

from __future__ import annotations

import logging
import time
from collections.abc import Sequence
from typing import TYPE_CHECKING, Any, Literal

from bowhead_core.space_governance import SpaceOperation
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field

from bowhead_gateway.document_edit_service import DocumentEditsRequestV1, DocumentInventoryRequestV1
from bowhead_gateway.presentation_edit_service import PresentationEditsRequestV1, PresentationInventoryRequestV1
from bowhead_gateway.results_capabilities import resolve_results_capabilities
from bowhead_gateway.results_contracts import (
    ContentSharingCapabilityV1,
    ResultFileVersionV1,
    ResultsCapabilitiesResponseV1,
    ResultsQueryRequestV1,
    ResultsQueryResponseV1,
    ResultVersionsRequestV1,
    ResultVersionsResponseV1,
)
from bowhead_gateway.results_cursor import ResultsCursorCodec, ResultsCursorUnavailable
from bowhead_gateway.results_library import LibraryQuery, query_library
from bowhead_gateway.results_query_http import (
    coded_results_error,
    record_results_query_metrics,
)
from bowhead_gateway.results_query_service import ResultsQueryError, query_owner_results
from bowhead_gateway.routes.auth import _current_user

if TYPE_CHECKING:
    from bowhead_core.user_store import User

router = APIRouter()
owner_router = APIRouter()
logger = logging.getLogger(__name__)


@router.post("/library/query")
async def results_library_query(
    body: LibraryQuery,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    return await query_library(request, user, body)


@router.get("/capabilities", response_model=ResultsCapabilitiesResponseV1)
async def results_capabilities(
    response: Response,
    _user: User = Depends(_current_user),
) -> ResultsCapabilitiesResponseV1:
    from bowhead_core.share_service import content_sharing_enabled

    sharing_enabled = content_sharing_enabled()
    capabilities = resolve_results_capabilities()
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    try:
        from bowhead_core import metrics

        metrics.inc(
            "results_capability_effective_total",
            labels={
                "complete": str(capabilities.complete_list).lower(),
                "scale": str(capabilities.scale_nav).lower(),
            },
        )
    except Exception:  # noqa: S110 - observability must not break negotiation
        pass
    return ResultsCapabilitiesResponseV1(
        interactive_html=capabilities.interactive_html,
        content_sharing=ContentSharingCapabilityV1(enabled=sharing_enabled, reason=None if sharing_enabled else "deployment_disabled"),
        workspace=capabilities.workspace,
        complete_list=capabilities.complete_list,
        scale_nav=capabilities.scale_nav,
    )


@owner_router.post(
    "/sessions/{session_id}/results/query",
    response_model=ResultsQueryResponseV1,
)
async def owner_results_query(
    session_id: str,
    body: ResultsQueryRequestV1,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> ResultsQueryResponseV1:
    started_at = time.perf_counter()
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    capabilities = resolve_results_capabilities()
    if not capabilities.complete_list:
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class="results_read_model_unavailable",
        )
        raise coded_results_error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "results_read_model_unavailable",
        )
    session_store = getattr(request.app.state, "session_store", None)
    canvas_store = getattr(request.app.state, "canvas_store", None)
    artifact_store = getattr(request.app.state, "artifact_store", None)
    if session_store is None or canvas_store is None or artifact_store is None:
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class="results_read_model_unavailable",
        )
        raise coded_results_error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "results_read_model_unavailable",
        )
    try:
        session = await session_store.get_session(session_id)
    except Exception as exc:
        logger.exception(
            "results.owner_scope_unavailable error_type=%s",
            type(exc).__name__,
        )
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class="results_read_model_unavailable",
        )
        raise coded_results_error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "results_read_model_unavailable",
        ) from exc
    if session is None or session.user_id != user.id:
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class="results_scope_unavailable",
        )
        raise coded_results_error(
            status.HTTP_404_NOT_FOUND,
            "results_scope_unavailable",
        )
    from bowhead_gateway.routes.sessions import _require_workspace_access

    try:
        await _require_workspace_access(
            request,
            user_id=user.id,
            workspace_id=session.workspace_id,
            operation=SpaceOperation.READ_HISTORY,
        )
    except HTTPException as exc:
        if exc.status_code in {
            status.HTTP_403_FORBIDDEN,
            status.HTTP_404_NOT_FOUND,
        }:
            record_results_query_metrics(
                started_at=started_at,
                scope="owner",
                surface=body.surface,
                error_class="results_scope_unavailable",
            )
            raise coded_results_error(
                status.HTTP_404_NOT_FOUND,
                "results_scope_unavailable",
            ) from exc
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class="results_read_model_unavailable",
        )
        raise coded_results_error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "results_read_model_unavailable",
        ) from exc
    workspace_writable = True
    try:
        await _require_workspace_access(
            request,
            user_id=user.id,
            workspace_id=session.workspace_id,
            operation=SpaceOperation.WRITE,
        )
    except HTTPException as exc:
        if exc.status_code == status.HTTP_409_CONFLICT:
            workspace_writable = False
        elif exc.status_code in {
            status.HTTP_403_FORBIDDEN,
            status.HTTP_404_NOT_FOUND,
        }:
            record_results_query_metrics(
                started_at=started_at,
                scope="owner",
                surface=body.surface,
                error_class="results_scope_unavailable",
            )
            raise coded_results_error(
                status.HTTP_404_NOT_FOUND,
                "results_scope_unavailable",
            ) from exc
        else:
            record_results_query_metrics(
                started_at=started_at,
                scope="owner",
                surface=body.surface,
                error_class="results_read_model_unavailable",
            )
            raise coded_results_error(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "results_read_model_unavailable",
            ) from exc
    try:
        cursor_codec = ResultsCursorCodec.from_environment()
        result = await query_owner_results(
            session=session,
            team_id=user.team_id,
            request_body=body,
            scale_nav=capabilities.scale_nav,
            session_store=session_store,
            canvas_store=canvas_store,
            artifact_store=artifact_store,
            cursor_codec=cursor_codec,
            writable=workspace_writable,
        )
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class="none",
            result=result,
        )
        return result
    except ResultsCursorUnavailable as exc:
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class="results_read_model_unavailable",
        )
        raise coded_results_error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "results_read_model_unavailable",
        ) from exc
    except ResultsQueryError as exc:
        status_by_code = {
            "results_query_invalid": status.HTTP_400_BAD_REQUEST,
            "results_snapshot_stale": status.HTTP_409_CONFLICT,
            "results_anchor_not_in_view": status.HTTP_409_CONFLICT,
            "results_filter_unavailable": status.HTTP_409_CONFLICT,
            "results_read_model_unavailable": status.HTTP_503_SERVICE_UNAVAILABLE,
            "results_artifact_contract_unsupported": status.HTTP_409_CONFLICT,
        }
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class=exc.code,
        )
        raise coded_results_error(status_by_code[exc.code], exc.code) from exc
    except Exception as exc:
        logger.exception(
            "results.owner_query_unavailable error_type=%s",
            type(exc).__name__,
        )
        record_results_query_metrics(
            started_at=started_at,
            scope="owner",
            surface=body.surface,
            error_class="results_read_model_unavailable",
        )
        raise coded_results_error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "results_read_model_unavailable",
        ) from exc


@owner_router.post(
    "/sessions/{session_id}/results/versions",
    response_model=ResultVersionsResponseV1,
)
async def owner_result_versions(
    session_id: str,
    body: ResultVersionsRequestV1,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> ResultVersionsResponseV1:
    """File versions (R2): the live versions of one file in the owner's Results, newest first.

    The same owner fences as the Results query: the session owner, history read
    access in its Space, and per-row membership, deletion and internal visibility.
    An unknown or foreign file and a foreign session are indistinguishable (404).
    A removed version (pruned or deleted) still names its file, so a chat card that
    points at it can offer the file's latest version; the removed version itself is
    never listed, and a file with no live version left is a 404.
    """
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    session_store = getattr(request.app.state, "session_store", None)
    artifact_store = getattr(request.app.state, "artifact_store", None)
    if session_store is None or artifact_store is None:
        raise coded_results_error(status.HTTP_503_SERVICE_UNAVAILABLE, "results_read_model_unavailable")
    session = await session_store.get_session(session_id)
    if session is None or session.user_id != user.id:
        raise coded_results_error(status.HTTP_404_NOT_FOUND, "results_scope_unavailable")
    from bowhead_gateway.routes.sessions import _require_workspace_access

    try:
        await _require_workspace_access(
            request,
            user_id=user.id,
            workspace_id=session.workspace_id,
            operation=SpaceOperation.READ_HISTORY,
        )
    except HTTPException as exc:
        if exc.status_code in {status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND}:
            raise coded_results_error(status.HTTP_404_NOT_FOUND, "results_scope_unavailable") from exc
        raise coded_results_error(status.HTTP_503_SERVICE_UNAVAILABLE, "results_read_model_unavailable") from exc
    versions = await artifact_store.list_result_versions(
        session_id=session.id, user_id=user.id, artifact_id=body.artifact_id, include_deleted_anchor=True
    )
    if not versions:
        raise coded_results_error(status.HTTP_404_NOT_FOUND, "results_scope_unavailable")
    return ResultVersionsResponseV1(
        versions=[
            ResultFileVersionV1(
                artifact_id=artifact.id,
                version_no=artifact.version_no or 1,
                filename=artifact.filename,
                mime=artifact.mime,
                size=artifact.size,
                created_at=artifact.created_at,
                latest=index == 0,
            )
            for index, artifact in enumerate(versions)
        ]
    )


__all__ = ["owner_router", "router"]


async def _presentation_edit_session(request: Request, session_id: str, user: User, operation: SpaceOperation = SpaceOperation.WRITE) -> Any:
    """The owner fences of the Results routes, with write access to the Space (pptx-inline-edit design §6).

    The Word editor's routes use the same fences (docx inline edit design §7.1); comment anchors need
    only read access (office-comments design §10)."""
    session_store = getattr(request.app.state, "session_store", None)
    if session_store is None or getattr(request.app.state, "artifact_store", None) is None:
        raise coded_results_error(status.HTTP_503_SERVICE_UNAVAILABLE, "results_read_model_unavailable")
    session = await session_store.get_session(session_id)
    if session is None or session.user_id != user.id:
        raise coded_results_error(status.HTTP_404_NOT_FOUND, "results_scope_unavailable")
    from bowhead_gateway.routes.sessions import _require_workspace_access

    try:
        await _require_workspace_access(request, user_id=user.id, workspace_id=session.workspace_id, operation=operation)
    except HTTPException as exc:
        if exc.status_code in {status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND}:
            raise coded_results_error(status.HTTP_404_NOT_FOUND, "results_scope_unavailable") from exc
        raise coded_results_error(status.HTTP_503_SERVICE_UNAVAILABLE, "results_read_model_unavailable") from exc
    return session


class CommentAnchorsRequestV1(BaseModel):
    model_config = ConfigDict(extra="forbid")
    artifact_id: str = Field(min_length=1, max_length=128)


class CommentPlaceV1(BaseModel):
    """A comment's place as the batch names it: a deck element or slide, or a Word paragraph, phrase, table or page."""

    model_config = ConfigDict(extra="forbid")
    n: int = Field(ge=1, le=20)
    anchor: Literal["element", "slide", "paragraph", "quote", "table", "page"]
    slide_id: int | None = None
    element_key: str | None = Field(default=None, min_length=1, max_length=64)
    paragraph_key: str | None = Field(default=None, min_length=1, max_length=160)
    table_key: str | None = Field(default=None, min_length=1, max_length=160)
    quote: str | None = Field(default=None, min_length=1, max_length=200)
    page: int | None = Field(default=None, ge=1, le=300)


class CommentRemapRequestV1(BaseModel):
    model_config = ConfigDict(extra="forbid")
    artifact_id: str = Field(min_length=1, max_length=128)
    to_artifact_id: str = Field(min_length=1, max_length=128)
    comments: list[CommentPlaceV1] = Field(max_length=20)


def _version_head(artifact: Any) -> dict[str, Any]:
    """A version as a chat reference names it: Send checks filename, MIME type and size exactly."""
    return {
        "artifact_id": artifact.id,
        "version_no": artifact.version_no or 1,
        "filename": artifact.filename,
        "mime": artifact.mime,
        "size": artifact.size,
    }


def _latest_version(versions: Sequence[Any]) -> dict[str, Any]:
    """The newest live version of the lineage, so the comment mode can offer to move comments to it."""
    newest = max(versions, key=lambda item: item.version_no or 1)
    created = getattr(newest, "created_at", None)
    # The store keeps an ISO string; a datetime is accepted too.
    stamp = created if isinstance(created, str) and created else created.isoformat() if hasattr(created, "isoformat") else None
    return {**_version_head(newest), "created_at": stamp}


def _anchor_excerpt(element: Any) -> str:
    """The start of an element's text, so the comment mode can name it by what it says rather than its shape name."""
    if element.get("kind") == "text":
        text = " ".join(str(paragraph.get("text") or "") for paragraph in element.get("paragraphs") or [])
    elif element.get("kind") == "table":
        text = next((str(cell.get("text") or "") for row in element.get("rows") or [] for cell in row if str(cell.get("text") or "").strip()), "")
    else:
        text = ""
    return " ".join(text.replace("\ufffc", " ").split())[:60]


@owner_router.post("/sessions/{session_id}/results/comment-anchors")
async def owner_comment_anchors(
    session_id: str,
    body: CommentAnchorsRequestV1,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    """Where a comment can be anchored in any live version of a deck or Word file in the owner's Results
    (office-comments design §10): slides and their element boxes, or the paragraphs the browser locates."""
    from bowhead_core.document_edit import is_word_document
    from bowhead_core.document_store_inventory import DocumentUnavailable, document_inventory
    from bowhead_core.presentation_deck import DeckUnavailable, deck_inventory
    from bowhead_core.presentation_edit import is_presentation

    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    session = await _presentation_edit_session(request, session_id, user, SpaceOperation.READ_HISTORY)
    store = request.app.state.artifact_store
    versions = await store.list_result_versions(session_id=session.id, user_id=user.id, artifact_id=body.artifact_id)
    artifact = next((item for item in versions if item.id == body.artifact_id), None)
    if artifact is None:
        raise coded_results_error(status.HTTP_404_NOT_FOUND, "results_scope_unavailable")
    head = {**_version_head(artifact), "latest": _latest_version(versions)}
    try:
        if is_presentation(artifact.mime, artifact.filename):
            deck = await deck_inventory(store, artifact)
            slides = [
                {
                    "slide_id": slide["slide_id"],
                    "index": slide["index"],
                    "title": slide.get("title"),
                    "elements": [
                        {**{key: element.get(key) for key in ("key", "shape_id", "name", "kind", "box")}, "excerpt": _anchor_excerpt(element)}
                        for element in slide.get("elements") or []
                    ],
                }
                for slide in deck.get("slides") or []
            ]
            return {**head, "kind": "deck", "slide_width": deck.get("slide_width"), "slide_height": deck.get("slide_height"), "slides": slides}
        if is_word_document(artifact.mime, artifact.filename):
            document = await document_inventory(store, artifact)
            paragraphs = [
                {key: paragraph.get(key) for key in ("key", "kind", "table", "text", "heading_level") if paragraph.get(key) is not None}
                for paragraph in document.get("paragraphs") or []
            ]
            return {**head, "kind": "document", "paragraphs": paragraphs}
    except (DeckUnavailable, DocumentUnavailable) as exc:
        raise coded_results_error(status.HTTP_503_SERVICE_UNAVAILABLE, "results_read_model_unavailable") from exc
    raise coded_results_error(status.HTTP_404_NOT_FOUND, "results_scope_unavailable")


@owner_router.post("/sessions/{session_id}/results/comment-anchors/remap")
async def owner_comment_anchors_remap(
    session_id: str,
    body: CommentRemapRequestV1,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    """Where a deck's or Word file's comments are in another live version of the same file (office-comments design
    §11.5): the places found, by the same rules as the result card, and the numbers of the comments whose place is
    gone. A place of the other kind of file is never found."""
    from bowhead_core.document_edit import is_word_document
    from bowhead_core.document_store_inventory import DocumentUnavailable, document_inventory
    from bowhead_core.office_comments import remap_deck_comments, remap_document_comments
    from bowhead_core.presentation_deck import DeckUnavailable, deck_inventory
    from bowhead_core.presentation_edit import is_presentation

    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    session = await _presentation_edit_session(request, session_id, user, SpaceOperation.READ_HISTORY)
    store = request.app.state.artifact_store
    versions = await store.list_result_versions(session_id=session.id, user_id=user.id, artifact_id=body.to_artifact_id)
    source = next((item for item in versions if item.id == body.artifact_id), None)
    target = next((item for item in versions if item.id == body.to_artifact_id), None)
    deck = target is not None and is_presentation(target.mime, target.filename)
    word = target is not None and not deck and is_word_document(target.mime, target.filename)
    if source is None or target is None or not (deck or word):
        raise coded_results_error(status.HTTP_404_NOT_FOUND, "results_scope_unavailable")
    head = {"artifact_id": target.id, "version_no": target.version_no or 1}
    kinds = {"element", "slide"} if deck else {"paragraph", "quote", "table", "page"}
    places = [item for item in body.comments if item.anchor in kinds and (not deck or item.slide_id is not None)]
    elsewhere = [item.n for item in body.comments if item not in places]
    if deck:
        try:
            old_inventory, new_inventory = await deck_inventory(store, source), await deck_inventory(store, target)
        except DeckUnavailable as exc:
            raise coded_results_error(status.HTTP_503_SERVICE_UNAVAILABLE, "results_read_model_unavailable") from exc
        comments = [{"n": item.n, "anchor": item.anchor, "slideId": item.slide_id, "elementKey": item.element_key} for item in places]
        moved, unmatched = remap_deck_comments(comments, old_inventory, new_inventory)
        return {
            **head,
            "moved": [
                {
                    "n": item["n"],
                    "slide_index": item["slideIndex"],
                    "slide_id": item["slideId"],
                    **({"element_key": item["elementKey"]} if "elementKey" in item else {}),
                }
                for item in moved
            ],
            "unmatched": sorted([*unmatched, *elsewhere]),
        }
    try:
        old_document, new_document = await document_inventory(store, source), await document_inventory(store, target)
    except DocumentUnavailable as exc:
        raise coded_results_error(status.HTTP_503_SERVICE_UNAVAILABLE, "results_read_model_unavailable") from exc
    wire = [
        {"n": item.n, "anchor": item.anchor, "paragraphKey": item.paragraph_key, "tableKey": item.table_key, "quote": item.quote, "page": item.page}
        for item in places
    ]
    moved, unmatched = remap_document_comments(wire, list(old_document.get("paragraphs") or []), list(new_document.get("paragraphs") or []))
    return {
        **head,
        "moved": [
            {
                "n": item["n"],
                **({"paragraph_key": item["paragraphKey"]} if "paragraphKey" in item else {}),
                **({"table_key": item["tableKey"]} if "tableKey" in item else {}),
            }
            for item in moved
        ],
        "unmatched": sorted([*unmatched, *elsewhere]),
    }


@owner_router.post("/sessions/{session_id}/results/presentation-edit/inventory")
async def owner_presentation_edit_inventory(
    session_id: str,
    body: PresentationInventoryRequestV1,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    """What a person can edit in place on each slide of a deck in their Results (design §6.2)."""
    from bowhead_gateway.presentation_edit_service import inventory, resolve_target

    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    session = await _presentation_edit_session(request, session_id, user)
    store = request.app.state.artifact_store
    target = await resolve_target(request.app, store, session_id=session.id, user_id=user.id, artifact_id=body.artifact_id)
    from bowhead_gateway.error_handler import _resolve_ui_language

    return await inventory(store, target, session_id=session.id, user_id=user.id, language=await _resolve_ui_language(request), app=request.app)


@owner_router.post("/sessions/{session_id}/results/presentation-edits", status_code=status.HTTP_201_CREATED)
async def owner_presentation_edits(
    session_id: str,
    body: PresentationEditsRequestV1,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    """Save a person's edits as the next version, or as a new file for an upload (design §6.3, §6.4)."""
    from bowhead_gateway.presentation_edit_service import resolve_target, save_edits

    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    session = await _presentation_edit_session(request, session_id, user)
    store = request.app.state.artifact_store
    target = await resolve_target(request.app, store, session_id=session.id, user_id=user.id, artifact_id=body.artifact_id)
    from bowhead_gateway.error_handler import _resolve_ui_language

    language = await _resolve_ui_language(request)
    return await save_edits(request.app, store, target, session=session, user_id=user.id, edits=body.edits, language=language)


@owner_router.post("/sessions/{session_id}/results/document-edit/inventory")
async def owner_document_edit_inventory(
    session_id: str,
    body: DocumentInventoryRequestV1,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    """What a person can edit in place in a Word file in their Results (docx inline edit design §7.1)."""
    from bowhead_gateway.document_edit_service import inventory, resolve_target

    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    session = await _presentation_edit_session(request, session_id, user)
    store = request.app.state.artifact_store
    target = await resolve_target(request.app, store, session_id=session.id, user_id=user.id, artifact_id=body.artifact_id)
    from bowhead_gateway.error_handler import _resolve_ui_language

    return await inventory(store, target, session_id=session.id, user_id=user.id, language=await _resolve_ui_language(request), app=request.app)


@owner_router.post("/sessions/{session_id}/results/document-edits", status_code=status.HTTP_201_CREATED)
async def owner_document_edits(
    session_id: str,
    body: DocumentEditsRequestV1,
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    """Save a person's Word edits as the next version, or as a new file for an upload (docx inline edit design §7.2)."""
    from bowhead_gateway.document_edit_service import resolve_target, save_edits

    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    session = await _presentation_edit_session(request, session_id, user)
    store = request.app.state.artifact_store
    target = await resolve_target(request.app, store, session_id=session.id, user_id=user.id, artifact_id=body.artifact_id)
    from bowhead_gateway.error_handler import _resolve_ui_language

    language = await _resolve_ui_language(request)
    return await save_edits(request.app, store, target, session=session, user_id=user.id, edits=body.edits, language=language)
