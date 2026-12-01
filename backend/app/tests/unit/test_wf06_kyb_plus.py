"""ZID-CP-WF06 (KYB+, beneficial ownership and verified corporate authority): the parts added on top of the existing KYB services."""

from __future__ import annotations

from decimal import Decimal

import pytest
from zid_platform.modules.organization.domain import ownership as ow

PEOPLE = [{"id": "ann", "kind": "PERSON"}, {"id": "bob", "kind": "PERSON"}]


def graph(links: list[dict[str, object]]) -> ow.Graph:
    return ow.build(
        [*PEOPLE, {"id": "P", "kind": "COMPANY"}, {"id": "T", "kind": "COMPANY"}], links
    )


def test_qa11_seventy_percent_of_a_sixty_percent_parent_is_exactly_forty_two_with_its_citations() -> (
    None
):
    g = graph([
        {"owner": "ann", "owned": "P", "percent": "70", "evidenced": True, "sources": ["ev_register_p"]},
        {"owner": "P", "owned": "T", "percent": "60", "evidenced": True, "sources": ["ev_register_t"]},
        {"owner": "bob", "owned": "P", "percent": "30", "evidenced": True, "sources": ["ev_register_p"]},
        {"owner": "bob", "owned": "T", "percent": "40", "evidenced": True, "sources": ["ev_register_t"]},
    ])  # fmt: skip
    f = ow.analyze(g, "T", threshold=Decimal(25))
    ann = next(c for c in f.candidates if c.entity_id == "ann")
    assert ann.effective_percent == Decimal(42) and ann.sources == (
        "ev_register_p",
        "ev_register_t",
    )
    bob = next(c for c in f.candidates if c.entity_id == "bob")
    assert (
        bob.effective_percent == Decimal(58) and bob.paths == 2
    )  # QA-12: two independent paths, 18 + 40, each counted once
    assert f.uncited == ()


def test_qa16_control_without_equity_is_typed_and_still_a_candidate() -> None:
    g = graph([
        {"owner": "P", "owned": "T", "percent": "100", "evidenced": True, "sources": ["ev_t"]},
        {"owner": "ann", "owned": "P", "percent": "100", "evidenced": True, "sources": ["ev_p"]},
        {"owner": "bob", "owned": "T", "control": True, "control_type": "APPOINTMENT", "evidenced": True, "sources": ["ev_articles"]},
    ])  # fmt: skip
    bob = next(
        c for c in ow.analyze(g, "T", threshold=Decimal(25)).candidates if c.entity_id == "bob"
    )
    assert (
        bob.reasons == ("CONTROL_BY_OTHER_MEANS",)
        and bob.control_types == ("APPOINTMENT",)
        and bob.sources == ("ev_articles",)
    )


def test_a_control_type_is_only_for_a_control_link_and_comes_from_the_list() -> None:
    with pytest.raises(ow.OwnershipError, match="CONTROL_TYPE_INVALID"):
        graph([{"owner": "ann", "owned": "T", "percent": "10", "control_type": "VETO"}])
    with pytest.raises(ow.OwnershipError, match="CONTROL_TYPE_INVALID"):
        graph([{"owner": "ann", "owned": "T", "control": True, "control_type": "FRIENDSHIP"}])
    untyped = graph([{"owner": "ann", "owned": "T", "control": True}])
    assert untyped.links[0].control_type == "OTHER"


def test_an_evidenced_link_that_cites_nothing_is_flagged_for_the_reviewer() -> None:
    f = ow.analyze(
        graph([{"owner": "ann", "owned": "T", "percent": "100", "evidenced": True}]),
        "T",
        threshold=Decimal(25),
    )
    assert f.uncited == ("ann->T",)


def test_qa13_a_cross_holding_cycle_is_refused_not_recursed() -> None:
    g = graph(
        [
            {"owner": "P", "owned": "T", "percent": "50"},
            {"owner": "T", "owned": "P", "percent": "50"},
        ]
    )
    with pytest.raises(ow.OwnershipError, match="OWNERSHIP_CYCLE"):
        ow.analyze(g, "T", threshold=Decimal(25))


def test_qa14_an_unknown_ultimate_owner_means_ownership_is_not_complete() -> None:
    f = ow.analyze(
        graph(
            [{"owner": "P", "owned": "T", "percent": "100", "evidenced": True, "sources": ["ev"]}]
        ),
        "T",
        threshold=Decimal(25),
    )
    assert not f.complete and f.gaps[0].code == "UNRESOLVED_CHAIN"
