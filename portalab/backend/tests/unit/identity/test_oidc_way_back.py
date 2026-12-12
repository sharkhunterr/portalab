"""#613 — behind a reverse proxy the portal does not trust yet, the single sign-on's redirect URI keeps
the HTTPS the visitor came over (the provider refused ``http://…/callback``)."""

import pytest

from portalab.modules.identity.api.auth import way_back

CALLBACK = "/api/v1/auth/oidc/callback"


@pytest.mark.parametrize(
    ("seen", "proto", "sent"),
    [
        (f"http://xenocloud.fr{CALLBACK}", "https", f"https://xenocloud.fr{CALLBACK}"),
        (f"http://xenocloud.fr{CALLBACK}", "HTTPS, http", f"https://xenocloud.fr{CALLBACK}"),  # first hop
        (f"http://192.168.1.87:8000{CALLBACK}", None, f"http://192.168.1.87:8000{CALLBACK}"),  # the LAN
        (f"http://192.168.1.87:8000{CALLBACK}", "http", f"http://192.168.1.87:8000{CALLBACK}"),
        (f"https://xenocloud.fr{CALLBACK}", "http", f"https://xenocloud.fr{CALLBACK}"),  # never downgraded
    ],
)
def test_the_way_back_keeps_the_visitor_s_https(seen: str, proto: str | None, sent: str) -> None:
    assert way_back(seen, proto) == sent


def test_only_the_scheme_is_taken_from_the_header() -> None:
    assert (
        way_back(f"http://xenocloud.fr{CALLBACK}", "https://evil.example") == f"http://xenocloud.fr{CALLBACK}"
    )
