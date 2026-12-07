# CR-185 and CR-186: Verify API: head-turn liveness, and showing the verification inside a company's own page

Status: built 3 Dec 2026 (uncommitted). Follows CR-182 to CR-184.

## CR-185: head-turn challenge (default off)

When `ZID_VERIFY_ACTIVE_LIVENESS=on`, the hosted live check asks the person to follow instructions (turn left or right, each followed by straight) while the page records small frames.
The server chooses the turns from the one-time capture value, the face service (`/frames`) reads face count, five landmarks and similarity for each frame, and `domain/liveness_challenge.py` judges them:
enough frames in time, one face throughout, the turns in the asked order, and the same person as the straight frames. A failure is a retake that spends a try (reason `LIVENESS_NOT_CONFIRMED`) and, when tries run out, `inconclusive`, never `not_verified`.
A pass lists the check `active_liveness` and the assurance level `FACE_MATCH_CHALLENGE_LIVENESS`. The recording is judged in memory and not kept.

Honest limits: this is built here, not certified (no ISO 30107-3 lab). It stops a printed photo or a still image. It does not stop a live replay, a deepfake or a mask. The thresholds are engineering values not yet measured on real captures. Only left and right turns exist.
Files: `verification/domain/liveness_challenge.py`, `capture_checks.check_liveness`, `partner_capture.submit(liveness=...)`, `face_lab.frames`, `tools/face-sidecar/server.py`, `verify_api/application/hosted_live.py`, `verify_api/domain/live.py`, the page (`liveness-step.tsx`, `liveness-logic.ts`).

## CR-186: embedding in the company's page

- `GET /v1/verify-api/hosted/{token}/frame-origins`: the application's registered redirect origins for a valid link; one answer for any wrong link.
- The web proxy sets `frame-ancestors` for `/verify/session/<link>?embed=1&parent=<origin>` to that parent only when the parent is registered; otherwise `none`. A parent that is not a bare https origin (localhost allowed over http for development) is ignored. The header the page trusts (`x-zid-embed-origin`) is removed from incoming requests.
- `X-Frame-Options: DENY` is left off only the session page and `/embed/`; `Permissions-Policy` allows the camera for the session page and the `allow="camera"` frame.
- `public/embed/zoiko-verify.js`: `ZoikoVerify.open({ link, container, onEvent, onFinished })`. It accepts messages only from its own frame and the Zoiko iD origin. The page posts `ready`, `step`, `finished`, `error` to the registered parent only, never `*`.
- The messages carry no decision. The decision reaches the company by the signed webhook and the API.
- Developer guide: new section "Show the verification inside your own page"; the live-check note now describes the name check and the challenge.

Not in this change: native mobile SDKs, a Node quickstart, a real-image test mode before go-live, an up/down turn, any document-genuineness check.
