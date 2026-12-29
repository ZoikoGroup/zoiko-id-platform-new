# CR-212: Both sides of a two-sided identity document

Date: 29 December 2026. Status: built, not independently reviewed. Requested by the product owner.

## What it does

The account wizard and the hosted link ask for the back after the front for: driving licence, national ID card, Aadhaar, voter ID, residence permit, permanent resident card, government photo ID and
government employee ID. Passport and PAN card stay one-sided. The hosted link now asks which document is used.

**Verification is unchanged: the face on the front is compared with the selfie. Nothing reads the back**, so it adds no evidence that a document is genuine.

## Keeping the back

- It is scanned and re-encoded like the front (metadata removed). One that cannot be made safe is dropped; it never decides or fails a check.
- Account checks: kept only when the last try goes to a person, for the same 7 days as the front; the operator reviewer can open it.
- Verify API: kept only where the deployment keeps photographs (`ZID_VERIFY_KEEP_PHOTOS_DAYS`), listed as `DOCUMENT_BACK`. Migration `verify_api_0034`.
- The API field `back_image_base64` is optional, so integrated partners are not affected.

## Not included

- The older hosted session page (`/verify-session`) still takes one side.
- The Node and Python SDKs do not send the back yet.
- Reading the back (machine-readable lines, barcode, QR code, address).

## The company's record of an account check

Added the same day, at the owner's request: a company can see the photographs of its own members' identity checks.

- **Off unless the deployment turns it on** (`ZID_VERIFY_KEEP_PHOTOS_DAYS`, 1 to 90 days; default 0). The local stack sets 14. With it off nothing changes and nothing extra is stored.
- When on, the latest try's front, back and live photograph are kept with the case, encrypted under the person's own erasable key, separately from the reviewer's photographs. A later try replaces them.
- The person is told, with the number of days, before they agree.
- Verification Cases shows them. The company's **Owner and Administrators** see the list and the record of openings; anyone else is told there is no such case.
- Opening one is `evidence.object.read` (R3, E3) with a reason of at least 10 characters, recorded before the image is returned. Owners and Administrators both hold that action by default (CR-137, CR-205).
- Routes: `GET /v1/idv/cases/{case_id}/photos` and `POST /v1/idv/cases/{case_id}/photos/{media_id}:open`. No migration.

Legal and privacy review of keeping these photographs, and of the wording shown to the person, is needed before turning it on in production.
