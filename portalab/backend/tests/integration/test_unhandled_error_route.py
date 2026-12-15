"""An unhandled request error is recorded with the route that failed — its template, never the path."""

import httpx

from portalab.app.main import create_app
from portalab.core.authorization import public
from portalab.core.metrics import default_metrics


async def test_unhandled_error_records_the_route_template(heads: set[str]) -> None:
    app = create_app(migration_heads=heads, static_dir=None)

    @app.get("/boom/{ticket}")
    @public
    async def boom(ticket: str) -> None:
        raise TimeoutError

    default_metrics.drain()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/boom/secret-ticket-123")
    assert response.status_code == 500
    recorded = [
        o.error
        for o in default_metrics.drain()
        if o.error and o.error["category"] == "unhandled_request_error"
    ]
    assert len(recorded) == 1
    assert recorded[0]["type"] == "TimeoutError"
    assert recorded[0]["context"] == {"method": "GET", "route": "/boom/{ticket}"}
    assert "secret-ticket-123" not in str(recorded[0])
