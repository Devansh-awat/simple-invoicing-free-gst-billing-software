"""Renders user-written document templates in a separate, limited process.

The Jinja sandbox stops a template from reaching into the app, and validation
refuses the obvious ways to make a render explode (``*``, ``range``, ``{% set %}``,
deep loops, unbounded filters). This module is the backstop for everything else:
each render runs in a fresh child process with a cap on memory and CPU time and a
wall-clock timeout, so no template, however it is written, can hang a worker or
exhaust the server's memory. WeasyPrint runs in the same child for PDF previews.

Children come from a ``forkserver`` that has already imported the renderer and
WeasyPrint, so a render costs a fork, not an interpreter start-up, and never
forks the threaded API process itself.
"""

from __future__ import annotations

import multiprocessing
import os
import resource
import threading

from src.services.document_templates import TemplateValidationError

# Generous for one document: the built-in designs render in well under a second
# and a few hundred MB.
WALL_SECONDS = 20
CPU_SECONDS = 15
MEMORY_BYTES = 1536 * 1024 * 1024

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


def _limit_self() -> None:
    for limit, value in ((resource.RLIMIT_AS, MEMORY_BYTES), (resource.RLIMIT_CPU, CPU_SECONDS)):
        try:
            soft, hard = resource.getrlimit(limit)
            cap = value if hard == resource.RLIM_INFINITY else min(value, hard)
            resource.setrlimit(limit, (cap, hard))
        except (ValueError, OSError):  # pragma: no cover - a platform without the limit
            pass


def _child(conn, kind: str, html: str, css: str, context: dict, paper: str) -> None:
    _limit_self()
    try:
        from src.services import document_templates as dt

        if kind == "pdf":
            result = dt.render_template_pdf_inline(html, css, context, paper=paper)
        else:
            result = dt.render_template_html_inline(html, css, context, paper=paper)
        conn.send(("ok", result))
    except TemplateValidationError as exc:
        conn.send(("invalid", (str(exc), exc.variable, exc.line)))
    except MemoryError:
        conn.send(("invalid", ("The template needs too much memory to render.", None, None)))
    except BaseException as exc:  # noqa: BLE001 - everything goes back as a message
        conn.send(("invalid", (f"The template could not be rendered: {type(exc).__name__}", None, None)))
    finally:
        conn.close()
        # Skip interpreter teardown: the parent has its answer.
        os._exit(0)


def run_limited(kind: str, html: str, css: str, context: dict, paper: str):
    """Render ``kind`` ("html" or "pdf") in a limited child; raise TemplateValidationError on any failure."""
    ctx = _ctx()
    receiver, sender = ctx.Pipe(duplex=False)
    process = ctx.Process(target=_child, args=(sender, kind, html, css, context, paper), daemon=True)
    process.start()
    sender.close()
    try:
        if not receiver.poll(WALL_SECONDS):
            raise TemplateValidationError(
                f"The template took too long to render (over {WALL_SECONDS} seconds). Simplify its loops."
            )
        try:
            status, payload = receiver.recv()
        except EOFError:
            # The child died without answering: the CPU or memory limit killed it.
            raise TemplateValidationError(
                "The template used too much time or memory to render. Simplify its loops."
            ) from None
    finally:
        receiver.close()
        if process.is_alive():
            process.kill()
        process.join(5)
    if status == "ok":
        return payload
    message, variable, line = payload
    raise TemplateValidationError(message, variable=variable, line=line)


__all__ = ["run_limited", "WALL_SECONDS", "CPU_SECONDS", "MEMORY_BYTES"]
