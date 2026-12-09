"""A plain Member cannot read or revoke other people's permissions; the person who holds a grant still reads their own."""

from __future__ import annotations

from onboarding_fixture import onboard
from test_my_grants_pg import _bearer, _client, _person


def _grant_id(api, o, p) -> str:  # type: ignore[no-untyped-def]
    return str(
        api.get("/v1/authority-grants/mine", headers=_bearer(o, p)).json()["items"][0][
            "authority_grant_id"
        ]
    )


def test_a_member_cannot_read_or_revoke_someone_elses_grant(rt_url: str) -> None:
    o = onboard(rt_url)
    holder = _person(rt_url, o, ["invoice.approve"])
    member = _person(rt_url, o, None)
    with _client(rt_url, o) as api:
        gid = _grant_id(api, o, holder)
        h = _bearer(o, member)
        assert api.get(f"/v1/authority-grants/{gid}", headers=h).status_code == 403
        assert api.get(f"/v1/authority-grants/{gid}/chain", headers=h).status_code == 403
        assert api.post(f"/v1/authority-grants/{gid}:revoke", headers=h).status_code == 403
        # still active: the refused revoke changed nothing
        assert (
            len(api.get("/v1/authority-grants/mine", headers=_bearer(o, holder)).json()["items"])
            == 1
        )


def test_the_holder_still_reads_their_own_grant(rt_url: str) -> None:
    o = onboard(rt_url)
    holder = _person(rt_url, o, ["invoice.approve"])
    with _client(rt_url, o) as api:
        gid = _grant_id(api, o, holder)
        h = _bearer(o, holder)
        assert api.get(f"/v1/authority-grants/{gid}", headers=h).status_code == 200
        assert api.get(f"/v1/authority-grants/{gid}/chain", headers=h).status_code == 200
        assert (
            api.post(f"/v1/authority-grants/{gid}:revoke", headers=h).status_code == 403
        )  # holding is not revoking
