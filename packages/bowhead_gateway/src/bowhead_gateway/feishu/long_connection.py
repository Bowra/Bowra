"""Feishu long-connection event ingress using the official SDK."""

from __future__ import annotations

import asyncio
import base64
import http
import json
import logging
import threading
import time
from collections.abc import Awaitable, Callable
from concurrent.futures import TimeoutError as FutureTimeoutError
from contextlib import suppress
from typing import TYPE_CHECKING, Any
from urllib.parse import parse_qs, urlsplit

import httpx2

from bowhead_gateway.feishu.bridge import FeishuTurnBridge, card_rendered_locale, parse_message_event
from bowhead_gateway.im.error_messages import im_interface_message

try:
    import lark_oapi as lark
    import lark_oapi.ws as lark_ws
    from lark_oapi.core.const import UTF_8
    from lark_oapi.core.json import JSON
    from lark_oapi.ws.client import _get_by_key
    from lark_oapi.ws.const import (
        DEVICE_ID,
        GEN_ENDPOINT_URI,
        HEADER_BIZ_RT,
        HEADER_MESSAGE_ID,
        HEADER_SEQ,
        HEADER_SUM,
        HEADER_TRACE_ID,
        HEADER_TYPE,
        INTERNAL_ERROR,
        SERVICE_ID,
        SYSTEM_BUSY,
    )
    from lark_oapi.ws.enum import MessageType
    from lark_oapi.ws.model import EndpointResp, Response
    from websockets import connect
except Exception:  # pragma: no cover - import failure is reported on worker start
    lark = None  # type: ignore[assignment]
    lark_ws = None  # type: ignore[assignment]
    UTF_8 = "utf-8"  # type: ignore[assignment]
    JSON = None  # type: ignore[assignment]
    MessageType = None  # type: ignore[assignment]
    Response = None  # type: ignore[assignment]

if TYPE_CHECKING:
    from bowhead_gateway.feishu.config import FeishuAppConfig, FeishuAppConfigResolver
    from bowhead_gateway.feishu.store import FeishuEventStore

logger = logging.getLogger(__name__)


def _accepting_dispatch(bridge: Any) -> bool:
    app = getattr(bridge, "app", None)
    state = getattr(app, "state", None)
    if state is None:
        return True
    return bool(getattr(state, "feishu_accepting_dispatch", True))


class FeishuLongConnectionWorker:
    """Run the Feishu SDK WebSocket client and dispatch events into Bowhead."""

    def __init__(
        self,
        *,
        bridge: FeishuTurnBridge,
        store: FeishuEventStore,
        app_config_resolver: FeishuAppConfigResolver,
        base_url: str = "https://open.feishu.cn",
        connection_config: FeishuAppConfig | None = None,
        dispatch: Callable[[dict[str, Any]], Awaitable[dict[str, Any]]] | None = None,
        loop: asyncio.AbstractEventLoop | None = None,
    ) -> None:
        self.bridge = bridge
        self.store = store
        self.app_config_resolver = app_config_resolver
        self.base_url = base_url.rstrip("/")
        self.connection_config = connection_config
        self.dispatch = dispatch
        self.loop = loop
        self._thread: threading.Thread | None = None
        self._running = False
        self._start_error: str | None = None
        self._phase = "starting"
        self._stopping = threading.Event()
        self._sdk_lock = threading.Lock()
        self._sdk_task: asyncio.Task[None] | None = None

    @property
    def status(self) -> dict[str, Any]:
        return {
            "running": self._running,
            "thread_alive": bool(self._thread and self._thread.is_alive()),
            "start_error": self._start_error,
            "phase": self._phase,
        }

    def start(self) -> None:
        """Start the blocking SDK client in a daemon thread."""

        if self._thread is not None:
            return
        self.loop = self.loop or asyncio.get_running_loop()
        self._thread = threading.Thread(
            target=self._run_sdk_client,
            name="feishu-long-connection",
            daemon=True,
        )
        self._thread.start()

    async def stop(self) -> None:
        """Cancel connection and reconnect work, then join the SDK thread."""
        with self._sdk_lock:
            if not self._stopping.is_set():
                self._stopping.set()
                self._phase = "stopping"
                if self._sdk_task is not None:
                    self._sdk_task.get_loop().call_soon_threadsafe(self._sdk_task.cancel)
        if self._thread is not None:
            await asyncio.to_thread(self._thread.join, 15)
            if self._thread.is_alive():
                raise TimeoutError("The old Feishu receiver is still stopping. Retry the connection operation.")

    def _run_sdk_client(self) -> None:
        try:
            asyncio.run(self._serve())
        except Exception:
            self._phase = "failed"
            self._start_error = "Could not start the Feishu connection. Check the app credentials and network access."
            logger.error("feishu.websocket_worker_failed")
        finally:
            self._running = False
            if self._stopping.is_set():
                self._phase = "stopped"

    async def _serve(self) -> None:
        with self._sdk_lock:
            if self._stopping.is_set():
                return
            self._sdk_task = asyncio.current_task()
        try:
            await self._serve_connection()
        except asyncio.CancelledError:
            if not self._stopping.is_set():
                raise
        finally:
            with self._sdk_lock:
                self._sdk_task = None

    async def _serve_connection(self) -> None:
        config = self.connection_config or self.app_config_resolver.resolve("")
        if not config.enabled:
            self._phase = "failed"
            self._start_error = "Feishu integration is disabled"
            logger.info("feishu.long_connection_disabled")
            return
        if not (config.app_id and config.app_secret):
            self._phase = "failed"
            self._start_error = "Feishu app_id/app_secret are required"
            logger.error("feishu.long_connection_missing_app_config")
            return
        if lark is None or lark_ws is None:  # pragma: no cover - dependency guard
            self._phase = "failed"
            self._start_error = "lark-oapi package is not installed"
            logger.error("feishu.long_connection_sdk_missing")
            return

        event_handler = (
            lark.EventDispatcherHandler.builder("", "", lark.LogLevel.INFO)
            .register_p2_im_message_receive_v1(self._on_message_event)
            .register_p2_card_action_trigger(self._on_card_action)
            .build()
        )
        client = FeishuCardAwareWSClient(
            config.app_id,
            config.app_secret,
            log_level=lark.LogLevel.INFO,
            event_handler=event_handler,
            domain=self.base_url,
        )
        if self.dispatch is not None:
            client.dispatch_frame = self._dispatch_frame
        async with httpx2.AsyncClient(timeout=10) as http_client:
            while not self._stopping.is_set():
                try:
                    await client.run_connection(http_client, self._connected)
                except FeishuConnectionRejected:
                    self._phase = "failed"
                    self._start_error = "Feishu rejected the connection. Verify the credentials and console configuration."
                    return
                except Exception:
                    self._phase = "reconnecting"
                    self._start_error = "The Feishu connection was interrupted. Check outbound access to Feishu."
                    logger.info("feishu.websocket_reconnecting")
                finally:
                    self._running = False
                await asyncio.sleep(max(1, client._reconnect_interval))

    async def _dispatch_frame(self, body: dict[str, Any]) -> dict[str, Any]:
        if self._stopping.is_set() or self.dispatch is None or self.loop is None:
            raise ConnectionError("Feishu receiver is stopping")
        future = asyncio.run_coroutine_threadsafe(self.dispatch(body), self.loop)
        return await asyncio.wait_for(asyncio.wrap_future(future), timeout=2.5)

    def _connected(self) -> None:
        self._running = True
        self._phase = "connected"
        self._start_error = None

    def _on_message_event(self, event: Any) -> None:
        self._submit(self.handle_message_payload(_event_to_dict(event)))

    def _on_card_action(self, event: Any) -> dict[str, Any]:
        return self._run_card_action_sync(_event_to_dict(event))

    def _submit(self, coro: Any) -> None:
        if self._stopping.is_set() or not _accepting_dispatch(self.bridge):
            logger.info("feishu.long_connection_dispatch_blocked reason=shutdown")
            _close_coroutine(coro)
            return
        if self.loop is None:
            logger.error("feishu.long_connection_no_loop")
            _close_coroutine(coro)
            return
        future = asyncio.run_coroutine_threadsafe(coro, self.loop)
        future.add_done_callback(_log_future_error)

    def _run_card_action_sync(self, body: dict[str, Any]) -> dict[str, Any]:
        coro = self.handle_card_action_payload(body)
        if self._stopping.is_set() or not _accepting_dispatch(self.bridge):
            logger.info("feishu.long_connection_card_action_blocked reason=shutdown")
            _close_coroutine(coro)
            return _toast(im_interface_message("card_action_closing", card_rendered_locale(body)), level="warning")
        if self.loop is None:
            logger.error("feishu.long_connection_no_loop")
            _close_coroutine(coro)
            return _toast(im_interface_message("card_action_unavailable", card_rendered_locale(body)), level="warning")
        try:
            running_loop = asyncio.get_running_loop()
        except RuntimeError:
            running_loop = None
        if running_loop is self.loop:
            task = self.loop.create_task(coro)
            task.add_done_callback(_log_future_error)
            return _toast(im_interface_message("card_action_received", card_rendered_locale(body)), level="success")
        future = asyncio.run_coroutine_threadsafe(coro, self.loop)
        try:
            result = future.result(timeout=2.5)
        except FutureTimeoutError:
            logger.warning("feishu.long_connection_card_action_timeout")
            return _toast(im_interface_message("card_action_processing", card_rendered_locale(body)), level="success")
        except Exception as exc:
            logger.exception("feishu.long_connection_card_action_failed err=%s", exc)
            return _toast(im_interface_message("card_action_failed", card_rendered_locale(body)), level="warning")
        return (
            result if isinstance(result, dict) else _toast(im_interface_message("card_action_received", card_rendered_locale(body)), level="success")
        )

    async def handle_message_payload(self, body: dict[str, Any]) -> None:
        inbound = parse_message_event(
            body,
            bot_open_id=self.bridge.config.bot_open_id,
        )
        if inbound is None:
            logger.info("feishu.long_connection_ignored reason=not_message_event")
            return
        claimed = await self.store.claim_message(
            event_id=inbound.event_id,
            message_id=inbound.message_id,
        )
        if not claimed:
            logger.info("feishu.long_connection_duplicate message_id=%s", inbound.message_id)
            return
        await self.store.mark_message_status(message_id=inbound.message_id, status="accepted")
        try:
            result = await self.bridge.handle_message_event(body)
            await self.store.mark_message_status(
                message_id=inbound.message_id,
                status=str(result.get("status") or "done"),
            )
        except Exception as exc:
            logger.exception(
                "feishu.long_connection_message_failed event_id=%s message_id=%s tenant_key=%s chat_id=%s open_id=%s err=%s",
                inbound.event_id,
                inbound.message_id,
                inbound.tenant_key,
                inbound.chat_id,
                inbound.sender_open_id,
                exc,
            )
            await self.store.mark_message_status(message_id=inbound.message_id, status="failed")

    async def handle_card_action_payload(self, body: dict[str, Any]) -> dict[str, Any]:
        try:
            return await self.bridge.handle_card_callback(body)
        except Exception as exc:
            logger.exception("feishu.long_connection_card_action_failed err=%s", exc)
            return _toast(im_interface_message("card_action_failed", card_rendered_locale(body)), level="warning")


class FeishuConnectionRuntime:
    """Reconcile SDK workers independently of the Gateway lifecycle."""

    def __init__(self) -> None:
        self.workers: dict[str, tuple[FeishuAppConfig, FeishuLongConnectionWorker]] = {}
        self._lock = asyncio.Lock()
        self._closed = False

    async def reconcile(
        self,
        connection_id: str,
        resolve: Callable[[], FeishuAppConfig],
        create: Callable[[FeishuAppConfig], FeishuLongConnectionWorker],
        *,
        retry_failed: bool = True,
    ) -> FeishuLongConnectionWorker | None:
        async with self._lock:
            if self._closed:
                return None
            config = resolve()
            old = self.workers.get(connection_id)
            if old is not None:
                previous, worker = old
                if config == previous and worker.status["phase"] != "stopping":
                    if worker.status["thread_alive"] or not retry_failed:
                        return worker
                await worker.stop()
                del self.workers[connection_id]
                config = resolve()
            if not config.enabled or config.event_ingress != "long_connection":
                return None
            worker = create(config)
            worker.start()
            self.workers[connection_id] = config, worker
            return worker

    async def close(self) -> None:
        async with self._lock:
            self._closed = True
            await asyncio.gather(*(worker.stop() for _, worker in self.workers.values()))
            self.workers.clear()


class FeishuConnectionRejected(RuntimeError):
    """Feishu declined the connection credentials or application configuration."""


class FeishuCardAwareWSClient(lark_ws.Client if lark_ws else object):  # type: ignore[misc]
    """WS client that dispatches Feishu card callback frames.

    The bundled Python SDK dispatches `event` frames but returns immediately for
    `card` frames. Live card button clicks can arrive as `card`, so route both
    through the EventDispatcherHandler and ACK within the WS protocol.
    """

    dispatch_frame: Callable[[dict[str, Any]], Awaitable[dict[str, Any]]] | None = None

    async def run_connection(self, http_client: httpx2.AsyncClient, on_connected: Any) -> None:
        # SDK start() owns a module-wide loop. Reuse its frames and heartbeat on the worker's own loop.
        response = await http_client.post(
            self._domain + GEN_ENDPOINT_URI,
            json={"AppID": self._app_id, "AppSecret": self._app_secret},
            headers={"locale": "zh", "User-Agent": self._user_agent},
        )
        response.raise_for_status()
        endpoint = JSON.unmarshal(response.text, EndpointResp)
        if endpoint.code in {SYSTEM_BUSY, INTERNAL_ERROR}:
            raise ConnectionError("Feishu endpoint service is temporarily unavailable")
        if endpoint.code != 0:
            raise FeishuConnectionRejected
        if endpoint.data.ClientConfig is not None:
            self._configure(endpoint.data.ClientConfig)
        url = endpoint.data.URL
        query = parse_qs(urlsplit(url).query)
        self._conn_id = query[DEVICE_ID][0]
        self._service_id = query[SERVICE_ID][0]
        async with connect(url, open_timeout=10, close_timeout=3) as socket:
            self._conn = socket
            on_connected()
            heartbeat = asyncio.create_task(self._ping_loop())
            try:
                async for message in socket:
                    await self._handle_message(message)
                raise ConnectionError("Feishu closed the WebSocket")
            finally:
                heartbeat.cancel()
                with suppress(asyncio.CancelledError):
                    await heartbeat
                self._conn = None

    async def _handle_data_frame(self, frame: Any) -> None:
        headers = frame.headers
        msg_id = _get_by_key(headers, HEADER_MESSAGE_ID)
        trace_id = _get_by_key(headers, HEADER_TRACE_ID)
        sum_ = _get_by_key(headers, HEADER_SUM)
        seq = _get_by_key(headers, HEADER_SEQ)
        type_ = _get_by_key(headers, HEADER_TYPE)

        payload = frame.payload
        if int(sum_) > 1:
            payload = self._combine(msg_id, int(sum_), int(seq), payload)
            if payload is None:
                return

        message_type = MessageType(type_)
        logger.debug(
            self._fmt_log(
                "receive message, message_type: {}, message_id: {}, trace_id: {}",
                message_type.value,
                msg_id,
                trace_id,
            ),
        )

        resp = Response(code=http.HTTPStatus.OK)
        try:
            if message_type not in {MessageType.EVENT, MessageType.CARD}:
                return
            if message_type == MessageType.EVENT and _payload_event_type(payload) not in {"im.message.receive_v1", "card.action.trigger"}:
                logger.debug(
                    "feishu.long_connection_ignored_event type=%s message_id=%s trace_id=%s",
                    _payload_event_type(payload),
                    msg_id,
                    trace_id,
                )
                frame.payload = JSON.marshal(resp).encode(UTF_8)
                await self._write_message(frame.SerializeToString())
                return
            start = round(time.time() * 1000)
            if self.dispatch_frame is None:
                result = self._event_handler._do_without_validation(payload)
            else:
                result = await self.dispatch_frame(json.loads(payload))
            end = round(time.time() * 1000)
            header = headers.add()
            header.key = HEADER_BIZ_RT
            header.value = str(end - start)
            if result is not None:
                resp.data = base64.b64encode(JSON.marshal(result).encode(UTF_8))
        except Exception as exc:
            logger.error(
                self._fmt_log(
                    "handle message failed, message_type: {}, message_id: {}, trace_id: {}, err: {}",
                    message_type.value,
                    msg_id,
                    trace_id,
                    exc,
                ),
            )
            resp = Response(code=http.HTTPStatus.INTERNAL_SERVER_ERROR)

        frame.payload = JSON.marshal(resp).encode(UTF_8)
        await self._write_message(frame.SerializeToString())


def _event_to_dict(event: Any) -> dict[str, Any]:
    if isinstance(event, dict):
        return event
    try:
        if lark is not None and (raw := lark.JSON.marshal(event)):
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
    except Exception:
        logger.debug("feishu.event_marshal_failed", exc_info=True)
    payload: dict[str, Any] = {}
    for key in ("header", "event", "schema"):
        value = getattr(event, key, None)
        if value is not None:
            payload[key] = value
    return payload


def _payload_event_type(payload: bytes) -> str:
    try:
        parsed = json.loads(payload.decode(UTF_8))
    except Exception:
        return ""
    if not isinstance(parsed, dict):
        return ""
    header = parsed.get("header")
    if isinstance(header, dict):
        return str(header.get("event_type") or "")
    return str(parsed.get("type") or "")


def _log_future_error(future: Any) -> None:
    try:
        future.result()
    except Exception as exc:
        logger.exception("feishu.long_connection_task_failed err=%s", exc)


def _toast(content: str, *, level: str = "info") -> dict[str, Any]:
    return {"toast": {"type": level, "content": content}}


def _close_coroutine(coro: Any) -> None:
    close = getattr(coro, "close", None)
    if callable(close):
        close()
