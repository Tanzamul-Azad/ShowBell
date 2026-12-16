"""Private single-instance service behind a hosting provider's HTTPS proxy."""
import base64
import os
from pathlib import Path
import secrets

import uvicorn
from fastapi import Response

from mobile_server import Monitor, make_app


def create_app(directory, password, start_worker=True):
    if len(password) < 24 or not password.isascii() or not password.isprintable():
        raise ValueError("Set DESK_PASSWORD to a random secret of at least 24 ASCII characters.")
    expected = base64.b64encode(("desk:" + password).encode())
    app = make_app(Monitor(directory), start_worker=start_worker, hosted=True)

    @app.middleware("http")
    async def require_access(request, call_next):
        if request.url.path == "/healthz" and request.method == "GET":
            return Response("ok", media_type="text/plain")
        scheme, _, token = request.headers.get("authorization", "").partition(" ")
        if scheme.lower() != "basic" or not secrets.compare_digest(token.encode(), expected):
            return Response(status_code=401, headers={
                "WWW-Authenticate": 'Basic realm="ShowBell"',
                "Cache-Control": "no-store",
            })
        return await call_next(request)

    return app


if __name__ == "__main__":
    app = create_app(Path(os.getenv("DESK_DATA", "/data")), os.getenv("DESK_PASSWORD", ""))
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "8080")),
                proxy_headers=False, access_log=False)
