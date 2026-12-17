# CR-196: live sanctions sources, a dashboard for them, and no EU list

**Status:** implemented. **Source:** owner instruction.

## Change

1. **Real addresses.** OFAC SDN, OFAC non-SDN and the UK Sanctions List now have their publisher's address on record in `config/screening/screening-policy.yaml`. OFAC's service redirects to a signed storage address on the US Treasury's list bucket; that host is the one redirect allowed for those two sources. Each address was fetched, read by the project's own parser and passed through the release checks with no problem found (OFAC SDN 19,643 entries, non-SDN 486, UK 6,480, UN 1,008).
2. **A parser defect.** OFAC's files end with a DOS end-of-file mark (Ctrl-Z) after the last row. The reader took it for a row with fewer than four columns, so every real OFAC file would have been quarantined. It is now read as the end of the file.
3. **The sources list says more.** `GET /v1/screening/sources` also returns the publisher and its hosts, the format, the release in use (digest, size, dates), the newest attempt, and why a source cannot be fetched. A dashboard was built on it and then removed by the owners' decision (item 5).
4. **The EU list is removed.** The EU Financial Sanctions Files are served only to a registered account with a token, which the operators do not have, so the operators removed the source. It is no longer in `required_lists`, no longer one of the official lists a screening request reads, no longer a source that can be staged, and no longer on the page. Its reader and the list id stay in the code, unused.
5. **The Sanctions sources page and its sidebar entry are removed from the Operator Console**, with its client calls and types. The cell's routes stay, and the worker still fetches and loads every list that has an address, once an hour, so the lists stay fresh without the page. What the page added was the person-by-person review of a file before it goes live; with it gone, a newly fetched file is loaded by the worker's direct load and no one approves it.

## What this means

Screening no longer reports every decision as unavailable for want of the EU list. It also no longer covers EU sanctions: a company is checked against OFAC SDN, OFAC non-SDN, the UK list and the UN list only. This is a compliance decision for the owners and Legal. To add the EU list back, put it in `required_lists`, record its address and token, and add it to the official lists in `screening_requests.py` and `source_releases.py`.

## Tests

The shipped policy has the four addresses and no EU entry; an OFAC file with the end-of-file mark parses; the status, counts and approval wording of the page; the sources API reports the new fields.
