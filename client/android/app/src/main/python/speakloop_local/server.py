"""Run the unmodified FastAPI diagnosis backend on the Android loopback interface."""

import asyncio
import os
import sys

_SERVER = None


def start(root_dir, port=8765):
    """Start uvicorn on 127.0.0.1 inside the current background thread."""
    global _SERVER
    if _SERVER is not None:
        return True

    # Allow the Capacitor WebView origin to reach the loopback service.
    # Chaquopy's os.environ may be restricted, so never let this block startup.
    try:
        os.environ["SPEAKLOOP_CORS_ORIGINS"] = "*"
    except Exception:
        pass

    backend_dir = os.path.join(root_dir, "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

    import uvicorn
    from app.main import app

    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=int(port),
        log_level="warning",
        access_log=False,
        lifespan="off",
        http="h11",
        loop="asyncio",
    )
    _SERVER = uvicorn.Server(config)
    # serve() avoids signal handler installation, which is unavailable off the
    # Android main thread.
    asyncio.run(_SERVER.serve())
    return True
