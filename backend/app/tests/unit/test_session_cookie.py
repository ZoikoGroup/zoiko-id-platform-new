"""The cell session cookie is chosen by client: the Operator Console gets its own name so it can share a host with the customer console."""

from types import SimpleNamespace

from zid_platform.session_cookie import (
    CUSTOMER_SESSION_COOKIE,
    OPERATOR_SESSION_COOKIE,
    session_cookie_name,
)


def _request(client_ids: tuple[str, ...] | None) -> SimpleNamespace:
    state = (
        SimpleNamespace()
        if client_ids is None
        else SimpleNamespace(operator_settings=SimpleNamespace(client_ids=client_ids))
    )
    return SimpleNamespace(app=SimpleNamespace(state=state))


def test_operator_client_gets_its_own_cookie() -> None:
    assert (
        session_cookie_name(_request(("zoiko-operator",)), "zoiko-operator")
        == OPERATOR_SESSION_COOKIE
    )


def test_customer_client_keeps_the_existing_cookie() -> None:
    assert (
        session_cookie_name(_request(("zoiko-operator",)), "zoiko-web") == CUSTOMER_SESSION_COOKIE
    )


def test_missing_client_or_settings_falls_back_to_customer() -> None:
    assert session_cookie_name(_request(("zoiko-operator",)), None) == CUSTOMER_SESSION_COOKIE
    assert session_cookie_name(_request(None), "zoiko-operator") == CUSTOMER_SESSION_COOKIE


def test_the_two_names_differ_and_are_host_prefixed() -> None:
    assert CUSTOMER_SESSION_COOKIE != OPERATOR_SESSION_COOKIE
    assert OPERATOR_SESSION_COOKIE.startswith("__Host-")
