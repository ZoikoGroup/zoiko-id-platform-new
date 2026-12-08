# CR-183: Verify API live check: the name the person types must be on the document

Status: built 3 Dec 2026 (uncommitted). Source: `ZID-EXT-IDV-001`; the same comparison the platform's own face route already makes (CR-129, `document_details`).

**Why.** A company's customer was verified by a face match alone, so a person could present someone else's document with their own face and no name was ever compared. The platform's own identity page already compares the typed name, number and birth date with what the platform reads from the document photograph; the company flow did not.

**What changes.**
- The hosted page has a new "Your details" step after the notice and before the photographs. The name is required; the document number is optional.
- `POST /v1/verify-api/hosted/{token}/capture` now takes `name` (required), `number` and `birth_date` (optional).
- Before anything is decided, the platform compares them with its own reading of the document (`partner_capture.check_details`). A name the document clearly contradicts, or a name the reading cannot find, refuses the step (`CAPTURE_REFUSED`, with a plain sentence) and nothing is decided, kept or spent: the person corrects the name or retakes the photograph. A number or birth date is held against the person only when the document clearly contradicts it.
- The typed details are used once, in memory, and never stored or sent in an event.

**What it does not do.** It is a consistency check on the document, not proof of identity: the person who types the name chose the document, so it never lowers the face threshold. It does not add liveness or a check that the document is genuine. The reading is free text from the photo service, so a poorly lit photograph is asked for again rather than judged.

**Tests.** `test_verify_api_live_pg.py`: a wrong name, an unreadable document and a missing name are all refused without spending a try, and the right name with a readable document is approved. `live-logic.test.ts` and the accessibility test cover the new step.

**Not in this change.** A name supplied by the company when it creates the session (to compare against instead of what the person types), a console setting to make the name optional, and a non-Latin-script reading.
