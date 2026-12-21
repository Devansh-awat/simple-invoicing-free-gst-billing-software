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
# The limits above are for one render. This many run at once in each API process, so
# together they stay bounded too; others wait their turn.
MAX_CONCURRENT = 4
_slots = threading.BoundedSemaphore(MAX_CONCURRENT)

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
        conn.send(("ok", _render(kind, *args)))
    except TemplateValidationError as exc:
        conn.send(("invalid", (str(exc), exc.variable, exc.line)))
    except RecursionError:
        conn.send(("invalid", ("The template is nested too deeply. Simplify it.", None, None)))
    except MemoryError:
        conn.send(("invalid", ("The template needs too much memory to render.", None, None)))
    except BaseException as exc:  # noqa: BLE001 - everything goes back as a message
        conn.send(("invalid", (f"The template could not be rendered: {type(exc).__name__}", None, None)))
    finally:
        conn.close()
        # Skip interpreter teardown: the parent has its answer.
        os._exit(0)


def run_limited(kind: str, *args):
    """Render in a limited child; raise TemplateValidationError on any failure.

    ``kind`` is "template_html" or "template_pdf" with ``html, css, context, paper``,
    or "document_pdf" with ``html, paper`` for a page that is already rendered.
    """
    if not _slots.acquire(timeout=WALL_SECONDS):
        raise TemplateValidationError("Other templates are being drawn just now. Try again in a minute.")
    try:
        return _run(kind, args)
    finally:
        _slots.release()


def _run(kind: str, args: tuple):
    ctx = _ctx()
    receiver, sender = ctx.Pipe(duplex=False)
    process = ctx.Process(target=_child, args=(sender, kind, args), daemon=True)
    process.start()
    sender.close()
    try:
        if not receiver.poll(WALL_SECONDS):
            raise TemplateValidationError(
                f"The template took too long to render (over {WALL_SECONDS} seconds). Simplify it."
            )
        try:
            status, payload = receiver.recv()
        except (EOFError, OSError):
            # The child died without answering: the CPU or memory limit killed it.
            raise TemplateValidationError(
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
    raise TemplateValidationError(message, variable=variable, line=line)


__all__ = ["run_limited", "WALL_SECONDS", "CPU_SECONDS", "MEMORY_BYTES"]
