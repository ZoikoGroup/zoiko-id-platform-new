"""The notice a person must be shown before being photographed (CR-164). The person's page and a partner who collects the photographs in its own screens show the same words, so what the person agrees to does not depend on who asks."""

from __future__ import annotations


def notice_lines(requested_by: str, photos_kept_days: int = 0, liveness: bool = False) -> list[str]:
    days = f"{photos_kept_days} {'day' if photos_kept_days == 1 else 'days'}"
    return [
        f"{requested_by} has asked Zoiko iD to check who you are.",
        "You will photograph an identity document and then take a photograph of your face. Zoiko iD compares the face on the document with your photograph.",
        (
            "You will also be asked to turn your head as the screen tells you while the camera records a short clip. This is a simple check that a person is there. It is not independently certified, and it does not check that the document is genuine. The clip is checked in memory and is not kept."
            if liveness
            else "This is a photograph and face comparison. It does not test whether a live person is in front of the camera, and it does not check that the document is genuine."
        ),
        (
            f"Zoiko iD does this for {requested_by}. Both photographs are kept, encrypted, for {days} so that people at {requested_by} can look at them to understand what happened, and then they are deleted. Each time one is opened, the reason is recorded. {requested_by} receives the result."
            if photos_kept_days > 0
            else f"Zoiko iD does this for {requested_by} and keeps neither photograph. {requested_by} receives the result."
        ),
        "You can stop at any time. If you stop now, nothing is photographed.",
    ]
