# Identity verification measurement kit

Four command-line tools that turn real captures into the numbers the owners need to accept (or reject) the face, liveness and document checks. They measure; they never decide. Nothing in the repository ships made-up data, and synthetic samples are never counted.

| Gap | Tool | Needs |
|---|---|---|
| Liveness thresholds | `tools/scripts/liveness_calibrate.py` | Head-turn recordings, genuine and attack, labelled by folder |
| Document genuineness | `tools/scripts/authenticity_collect.py` | Labelled document photographs (genuine, and each attack kind) |
| Face-match threshold (0.363) | `tools/scripts/face_calibrate.py --route` | Photo pairs, same person and different people, per population |
| End to end with real photos | `tools/scripts/idv_live_e2e.py` | A production application, a document photo, a selfie, optionally the recorded frames |

Run `python <tool> --help` for the folder layout, flags and exit codes of each; they are documented at the top of each file.

## What a result does and does not prove

- It proves how the current thresholds behave on **the samples you gave it**. Rates are reported with an upper bound (rule of three / Wilson) so a small sample cannot look better than it is.
- It does not prove the rate holds for your customers. Use photographs from the populations you will actually serve (devices, lighting, skin tones, ages, document types).
- Photographs of the team are fine for the end-to-end run and for finding bugs. They are not enough to accept an error rate.

## Decisions that stay with the owners

- The accepted false-match and false-reject rates, and the attack-acceptance rate, per market.
- Whether an authenticity policy is accepted. None ships; the collector only produces the evidence.
- The legal basis, the DPIA for biometric processing, the notice wording and the retention period for these photographs.
- Written consent from everyone whose photographs are used. Keep the captures only as long as the retention rule says.

## Order to run them

1. Collect real, consented samples into the folder layouts the tools describe.
2. Run `face_calibrate.py --route` and `liveness_calibrate.py`; read the rates and bounds.
3. Run `authenticity_collect.py`; hand the labelled evidence to the policy owner.
4. Run `idv_live_e2e.py` against a production application with your own photographs (`--consent` only if you are the person in them). Compare the decision with the calibration results.
5. Record the accepted numbers and the owner sign-off as a change request before any threshold is changed.

Exit codes of `idv_live_e2e.py`: 0 decision reached, 2 consent not given, 3 bad input or platform refusal, 4 no decision in time.
