"""The facts of one kind a run read, as a list that also says whether there was more (pure; shared by the cell and a separate runner)."""

from __future__ import annotations

from typing import Any


class FactList(list[Any]):
    """The facts of one kind a run read. `more` is true when the data held more than the run's limit, so a run can say it left some unread instead of looking complete."""

    more: bool = False
