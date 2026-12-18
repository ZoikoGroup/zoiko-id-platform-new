# CR-196: Detecting an edited document photograph

Status: built, off by default. Not yet measured on real documents.

## Problem

The live check approves on a face match against the photograph printed on the document. Nothing looked at whether that photograph had been altered, so a card with an edited name or a pasted-in face could be verified. Separately, an expired document was never refused on this route: the machine-readable check-digit result was removed before the expiry date was read.

## What changes

The document photograph is measured as it arrived (before it is cleaned), by a new `/integrity` endpoint of the existing photo service, and judged by `verification/domain/document_integrity.py`. Only free, self-hosted components are used: Pillow, NumPy, OpenCV, zxing-cpp.

| Finding | Result when enforced |
|---|---|
| The file declares that an AI generator made it | Photograph refused, before any face is compared |
| Aadhaar secure QR, signature valid, names somebody else | Photograph refused |
| File saved by Photoshop or Canva | Photograph refused |
| File saved by another known image editor (Snapseed, Lightroom, GIMP, PicsArt and others) | Person reviews |
| QR signature does not verify, or QR name differs with no certificate configured | Person reviews |
| Machine-readable name differs (check digits valid) | Person reviews |
| Error levels, copied area, screen pattern | Recorded only, until `ZID_VERIFY_DOC_INTEGRITY_PIXELS=on` |
| The check could not run | Person reviews |

A review uses the existing case queue. The partner receives the reason `DOCUMENT_SENT_FOR_REVIEW`; the finding codes are on the review case for the company's reviewers. The person is never told their document looks edited.

The expiry fix is not behind a switch: the market policy already says what an expired document means.

## Settings

- `ZID_VERIFY_DOC_INTEGRITY`: `off` (default), `shadow`, `enforce`
- `ZID_VERIFY_DOC_INTEGRITY_PIXELS`: `off` (default), `on`
- `ZID_VERIFY_DOCUMENT_CAMERA_ONLY`: `off` (default), `on`
- `ZID_AADHAAR_QR_CERT`: path to UIDAI's public certificate (PEM)

## Rollout

1. Rebuild and deploy the photo service (it gains dependencies and an endpoint).
2. Set `shadow`. Read the `document_integrity` log lines.
3. Measure with `tools/scripts/measure_document_integrity.py` on genuine and edited photographs.
4. Owners decide on `enforce` from those figures. A review needs two reviewers, and kept photographs (`ZID_VERIFY_KEEP_PHOTOS_DAYS`) for them to look at.

## Limits

No claim of document authenticity is added, and none may be made from this. Metadata can be stripped; an edited file without metadata, a screenshot, or a printed and re-photographed edit passes unless another finding catches it. Aadhaar signature checking is tested against generated codes only, not yet against a real card.
