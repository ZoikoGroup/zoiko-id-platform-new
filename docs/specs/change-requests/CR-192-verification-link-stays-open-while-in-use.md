# CR-192: a verification link stays open while the person is using it, and warns before it ends

Status: built 14 Dec 2026 (uncommitted). Target: Verify API hosted page (ZID-EXT-IDV-001).

Source: owner instruction. A launch link ended 30 minutes after it was made, even while the person was still taking their photographs, and they got
no warning.

## Change

- **Migration `verify_api_0029`** adds `verify.api_session.launch_limit_at`: the latest the current link can be extended to.
- **Extension**: answering the notice, starting the camera and sending photographs each set the link's end to 30 minutes from then. It never passes
  2 hours after the link was issued, nor the end of the 24-hour session, and it is never made shorter. Opening or reloading the page does not extend it,
  an ended link is not revived, and links issued before the migration are not extended.
- **Warning**: the hosted page shows the time left from five minutes before the end. The server sends seconds left, so a wrong device clock does not matter.
- A link nobody uses still ends after 30 minutes. `resume-token` is unchanged and issues a new link with a new limit.

## To decide

The 2 hour limit is a proposal. A leaked link that someone keeps using lives up to that long instead of 30 minutes. The 24 hour session length is still
unratified (decision D09).
