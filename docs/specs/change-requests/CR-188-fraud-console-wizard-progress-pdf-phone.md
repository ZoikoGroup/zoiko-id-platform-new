# CR-188: Fraud-graph console screens, saved wizard progress, PDF documents and "continue on my phone"

Status: built 4 Dec 2026 (uncommitted). Follows CR-187.

## 1. Fraud-graph console (WF05, CR-168 frontend)
The company's Fraud card now has five tabs: leads and proposals (with a new **Propose an action** form), **Link picture** (the graph round one session, now or as of a past time, weak links dashed, exclude a link with a reason, masked CSV or SVG export with purpose and reason), **Saved queries** (typed fields only, try-out then second-person approval), **Blocklist** (propose, check an exact reference, approve, reject, challenge, resolve, remove; advice only) and **Quality and numbers** (data quality with missing-data warning, analytics with small groups hidden, every metric defined). The maker is never offered the second-person step; the cell enforces it as well. No backend change.

## 2. Saved wizard progress
`verify.idv_wizard_progress` (migration `verification_0041`): per person, the screen reached, the document type and the country. Never a photograph, name, number or date of birth (the route rejects any other field). Lapses after 30 days and is blanked when a case is opened. `GET|PUT|DELETE /v1/idv/progress`. The runtime role cannot delete, so "forget" lapses and blanks the row. The wizard offers "Pick up where you left off" on its first screen; since details and photographs are not kept, anyone past the guide resumes at the details screen.

## 3. PDF identity documents
The browser draws the first page of a PDF (pdfjs-dist 5.4.296, scripts and external fetches off, 10 MB cap, `%PDF-` header required, password-protected files refused) as a JPEG and sends that. The platform therefore only ever receives and checks an image, exactly as for a photograph. Accepted only on the document screen.

## 4. Continue on my phone
A code on every wizard screen opens the same identity page on a phone. The phone signs in to the same account and is offered the saved screen; photographs are taken on the phone. No token, no photograph transfer, no new unauthenticated route. A localhost address is refused with an explanation (a phone cannot reach it).

## Not in this change
A cross-device photograph hand-off (a phone sending a photograph to the computer without signing in) is not built: it needs a short-lived anonymous upload route and a place to hold sensitive images between devices, which is a privacy and retention decision for the owners. Server-side PDF rendering. A drawn graph with pan and zoom (the picture is a fixed circular layout).

## Follow-up (CR-189): provider entitlements, Zoiko iD Pass, consent withdrawal
- **Provider entitlements** tab on the Coverage and routing page (list, withdrawal impact, suspend, revoke, record, routing dry run); `/v2/providers` on the proxy allowlist.
- **Zoiko iD Pass.** `GET /v1/pass/claim-schemas?market=&status=` (approved schemas for anyone signed in; waiting ones need `credential.trust.manage`). An optional Pass card on an approved check (exact notice, the person's own tick, accept or decline, withdraw). An admin "Pass schemas" tab (propose, approve by a second person). The console client now requests `issuer:offers.read` (`ZID_TENANT_CONSOLE_SCOPES` default, the web BFF and the consent label). `SELF_SERVICE_SCOPES` is not widened. An already-registered console client keeps its old scopes until it is updated, so the Pass card stays hidden for it.
- **Withdraw my consent** control on the person's check.
- Frontend code nothing used was removed. Travel-rule routes stay unconnected (the product line is design-only).
