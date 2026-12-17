"""A workspace is named after its company, in lower case, once the company is known; only a name sign-up made at random is replaced."""

from __future__ import annotations

import pytest
from zid_platform.modules.tenant.domain.lifecycle import (
    GENERATED_WORKSPACE,
    SLUG,
    WORKSPACE_NAME_ROOM,
    workspace_name_from,
)


@pytest.mark.parametrize(
    ("company", "name"),
    [
        ("Acme Widgets Limited", "acme-widgets-limited"),
        ("  ACME  Widgets, Ltd.  ", "acme-widgets-ltd"),
        ("Zoiko (UK) & Sons", "zoiko-uk-sons"),
        ("Société Générale", "societe-generale"),
        ("3M", "3m"),
    ],
)
def test_the_name_is_lower_case_words_joined_by_hyphens(company: str, name: str) -> None:
    assert workspace_name_from(company) == name and SLUG.fullmatch(name)


def test_a_name_with_nothing_usable_gives_no_name() -> None:
    assert workspace_name_from("日本語 株式会社") is None
    assert workspace_name_from("   ") is None


def test_a_long_name_is_cut_where_there_is_still_room_for_a_suffix() -> None:
    name = workspace_name_from("word " * 40)
    assert name is not None and len(name) <= WORKSPACE_NAME_ROOM and not name.endswith("-")
    assert SLUG.fullmatch(f"{name}-ab12")


def test_only_the_random_name_sign_up_made_is_replaced() -> None:
    assert GENERATED_WORKSPACE.fullmatch("u-0123456789abcdef0123")
    assert not GENERATED_WORKSPACE.fullmatch("acme-widgets")
    assert not GENERATED_WORKSPACE.fullmatch("u-acme")
