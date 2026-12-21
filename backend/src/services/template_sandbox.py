"""Renders user-written document templates in a separate, limited process.

The Jinja sandbox stops a template from reaching into the app, and validation
refuses the obvious ways to make a render explode (``*``, ``range``, ``{% set %}``,
deep loops, unbounded filters). This module is the backstop for everything else:
each render runs in a fresh child process with a cap on memory and CPU time and a
wall-clock timeout, so no template, however it is written, can hang a worker or
exhaust the server's memory. WeasyPrint runs in a child too, for previews and for
the documents themselves: a few characters of HTML or CSS (a huge ``colspan``) can
make it use gigabytes.

Children come from a ``forkserver`` that has already imported the renderer and
WeasyPrint, so a render costs a fork, not an interpreter start-up, and never
forks the threaded API process itself.
"""

from __future__ import annotations

import hashlib
import multiprocessing
import os
import resource
import threading
import time

from src.services.document_templates import TemplateValidationError

# Sized for production: one API process in a container with 1 GiB and half a CPU,
# where going over 1 GiB kills the whole container, not just the child. The API uses
# about 240 MB at rest but reaches 650 MB when it draws a 1,000-line bill in a built-in
# design, and the forkserver uses 50 MB. One render at a time, of at most 256 MB, fits
# beside that. It is enough for 700 lines, or 200 lines in three copies; a usual bill
# needs 65 MB and 0.2 s of CPU.
WALL_SECONDS = 20
CPU_SECONDS = 8
MEMORY_BYTES = 256 * 1024 * 1024
# The API's own share is not fixed: several long built-in bills at once can take most of
# the container. So the render is also stopped when less than this is left of it.
SPARE_BYTES = 160 * 1024 * 1024
MAX_RESULT_BYTES = 20 * 1024 * 1024
MAX_CONCURRENT = 1
_slots = threading.BoundedSemaphore(MAX_CONCURRENT)
# A request that waits for its turn holds a server thread and a database connection,
# so only a few may wait; the rest are told straight away.
MAX_WAITING = 8
_places = threading.BoundedSemaphore(MAX_CONCURRENT + MAX_WAITING)

# A page that has just hit a limit is not tried again for a while: each view of a
# public link would otherwise pay the full cost again.
FAILURE_SECONDS = 600
_failures: dict[str, tuple[float, str]] = {}
_failures_lock = threading.Lock()

_BUSY = "Other templates are being drawn just now. Try again in a minute."

_PRELOAD = ["src.services.document_templates", "src.services.pdf_paper", "weasyprint"]
_context = None
_context_lock = threading.Lock()


def _ctx():
    global _context
    with _context_lock:
        if _context is None:
            ctx = multiprocessing.get_context("forkserver")
            ctx.set_forkserver_preload(_PRELOAD)
            _context = ctx
        return _context


class _LimitHit(TemplateValidationError):
    """The render was stopped, or broke, instead of being refused by a rule."""


def _limit_self() -> None:
    os.nice(19)  # The app's own requests come first.
    # RLIMIT_DATA counts the memory the process can fill. RLIMIT_AS also counts address
    # space that is only reserved: 1.1 GB for a ten-copy receipt that fills 0.2 GB.
    for limit, value in ((resource.RLIMIT_DATA, MEMORY_BYTES), (resource.RLIMIT_CPU, CPU_SECONDS)):
        try:
            soft, hard = resource.getrlimit(limit)
            cap = value if hard == resource.RLIM_INFINITY else min(value, hard)
            resource.setrlimit(limit, (cap, hard))
        except (ValueError, OSError):  # pragma: no cover - a platform without the limit
            pass


def _render(kind: str, *args):
    from src.services import document_templates as dt
    from src.services.pdf_paper import render_pdf

    if kind == "document_pdf":
        html, paper = args
        return render_pdf(html, paper)
    html, css, context, paper = args
    if kind == "template_pdf":
        return dt.render_template_pdf_inline(html, css, context, paper=paper)
    return dt.render_template_html_inline(html, css, context, paper=paper)


def _child(conn, kind: str, args: tuple) -> None:
    _limit_self()
    try:
        result = _render(kind, *args)
        if len(result) > MAX_RESULT_BYTES:
            raise MemoryError
        conn.send(("ok", result))
    except TemplateValidationError as exc:
        conn.send(("invalid", (str(exc), exc.variable, exc.line)))
    except RecursionError:
        conn.send(("limit", ("The template is nested too deeply. Simplify it.", None, None)))
    except MemoryError:
        conn.send(("limit", ("The template needs too much memory to render.", None, None)))
    except BaseException as exc:  # noqa: BLE001 - everything goes back as a message
        conn.send(("limit", (f"The template could not be rendered: {type(exc).__name__}", None, None)))
    finally:
        conn.close()
        # Skip interpreter teardown: the parent has its answer.
        os._exit(0)


def run_limited(kind: str, *args):
    """Render in a limited child; raise TemplateValidationError on any failure.

    ``kind`` is "template_html" or "template_pdf" with ``html, css, context, paper``,
    or "document_pdf" with ``html, paper`` for a page that is already rendered.
    """
    key = hashlib.sha256(repr((kind, args)).encode("utf-8", "replace")).hexdigest()
    _refuse_recent_failure(key)
    if not _places.acquire(blocking=False):
        raise TemplateValidationError(_BUSY)
    try:
        if not _slots.acquire(timeout=WALL_SECONDS):
            raise TemplateValidationError(_BUSY)
        try:
            # The same page may have failed while this request waited.
            _refuse_recent_failure(key)
            return _run(kind, args)
        except _LimitHit as exc:
            _remember_failure(key, str(exc))
            raise
        finally:
            _slots.release()
    finally:
        _places.release()


def _refuse_recent_failure(key: str) -> None:
    with _failures_lock:
        until, message = _failures.get(key, (0.0, ""))
    if time.monotonic() < until:
        raise TemplateValidationError(message)


def _remember_failure(key: str, message: str) -> None:
    now = time.monotonic()
    with _failures_lock:
        for old in [k for k, (until, _) in _failures.items() if until <= now]:
            del _failures[old]
        _failures[key] = (now + FAILURE_SECONDS, message)


def _container_nearly_full() -> bool:
    """Whether the container (cgroup v2) is close to its memory limit; False if it has none."""
    try:
        with open("/sys/fs/cgroup/memory.max") as limit, open("/sys/fs/cgroup/memory.stat") as stat:
            # Not memory.current: that includes file cache, which the kernel gives back.
            used = next(int(line.split()[1]) for line in stat if line.startswith("anon "))
            return used > int(limit.read()) - SPARE_BYTES
    except (OSError, ValueError, StopIteration):
        return False


def _run(kind: str, args: tuple):
    ctx = _ctx()
    receiver, sender = ctx.Pipe(duplex=False)
    process = ctx.Process(target=_child, args=(sender, kind, args), daemon=True)
    process.start()
    sender.close()
    try:
        deadline = time.monotonic() + WALL_SECONDS
        while not receiver.poll(min(0.05, WALL_SECONDS)):
            if time.monotonic() >= deadline:
                raise _LimitHit(
                    f"The template took too long to render (over {WALL_SECONDS} seconds). Simplify it."
                )
            if _container_nearly_full():
                raise TemplateValidationError("The server is short of memory just now. Try again in a minute.")
        try:
            status, payload = receiver.recv()
        except (EOFError, OSError):
            # The child died without answering: the CPU or memory limit killed it.
            raise _LimitHit(
                "The template used too much time or memory to render. Simplify it."
            ) from None
    finally:
        receiver.close()
        if process.is_alive():
            process.kill()
        process.join(5)
    if status == "ok":
        return payload
    message, variable, line = payload
    error = _LimitHit if status == "limit" else TemplateValidationError
    raise error(message, variable=variable, line=line)


__all__ = ["run_limited", "WALL_SECONDS", "CPU_SECONDS", "MEMORY_BYTES"]
