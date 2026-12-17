# Contributing to Listener 1379

Start with the [running instructions and research method](README.md). Use Node 24. Keep the original archive file outside version control. Never contribute API keys, cookies, database files, named contributor data or screenshots containing private analysis.

## Propose a search method

Open a change with a versioned method identifier, a falsifiable hypothesis, citations, instrument limits and a description of common false positives. Include a pinned source, byte digest, units, sampling, data transformation steps and any missing controls. Use a distinct task namespace and database migration for new observations or revised algorithms. The database keys results by global window ID. Preserve all existing IDs, observation hashes and release digests.

Implement pure deterministic numerical code separately from any model interpretation. Add automated tests for a synthetic null, a controlled injection, an interference example and a pinned real observation. Compare predictions against the reference implementation. Report false positives and resource costs. Keep exploratory thresholds separate from validated detections.

Run `npm test` and `npm run build`. Include desktop and mobile checks for interface changes. Reproduce any score changes with two isolated test accounts. No submitted code runs automatically on other participants' devices. Review changes for scientific validity, provenance, privacy and resource use before enabling them.

## Compare radio detectors

Use Node 24 from the source checkout or extracted local ZIP. Run these commands in a private writable folder containing the Listener files. Preparation reads the pinned HIP 35136 recording, downloading it if absent. Scoring is offline.

```sh
node detector-check.mjs prepare channel-check-data
node detector-check.mjs score channel-check-data/persistent-1.json
node detector-check.mjs score channel-check-data/interval-1.json
```

Preparation creates a new directory and refuses to overwrite prior results. Its manifest describes five little-endian float32 arrays. Each has 273 time rows of 256 power samples in channel order, with no header. Check the SHA-256 values before evaluating a method. Run your own detector separately on the five arrays. Copy the structure of an example prediction file, keep its benchmark digest, replace the method with a versioned identifier such as `my-detector-1` and replace each list with your predicted zero-based channel offsets. Use unique integers from 0 through 255. Include empty lists for inputs with no detections. Use only the three example fields.

Score the resulting JSON with the same command or load it under **Research lab → Open research → Compare a radio detector**. Both accept up to 64 KiB and evaluate predictions without running submitted code. Include the prediction file, software revision, runtime, limitations and [benchmark interpretation](METHODS.md#channel-check-1) in your method proposal. Keep raw recordings, private files and credentials out of the submission. The score does not grant approval, credit or access to volunteer compute.

### Test a frozen method on fresh samples

After development, record the candidate revision and thresholds. A separate reviewer can create a new synthetic trial with Node 24, entirely offline. Use a private working directory.

```sh
node detector-trial.mjs prepare channel-trial-data
```

Keep the original directory on the reviewer's machine. **Share only a copy of the inputs subdirectory.** The parent contains `reviewer.seed`, which reconstructs every target location. Record the benchmark digest before collecting predictions. Ask each contributor to run their frozen method on all 16 arrays and return a filled copy of `template.json` under a new name. Use the same zero-based offset rules as above. The browser comparison accepts the five public examples only.

```sh
node detector-trial.mjs score channel-trial-data predictions.json
```

The reviewer scores JSON only. Never run contributor code on a machine holding the seed. The scorer checks the original inputs, compares the candidate with two reference methods and prints aggregate counts with a digest of the exact prediction file. Keep all scores private until submissions close. Repeated feedback on the same samples can leak labels. Generate a fresh trial after any tuning. Include [the limitations](METHODS.md#channel-trial-1) with results. This exercise earns no points.

## Findings

Replay a flagged window, download the review worksheet and complete it before opening a [measurement review](https://github.com/aarontjoseph/listener-1379/issues/new?template=measurement-review.yml). Remove private information. Include the software revision, control checks and a falsifiable explanation. An issue requests discussion. It does not change the application or constitute an announcement.

Maintainers record reviewed decisions by appending one event to `case-history.json` through a pull request. Use the one-based integer `window`, window digest `sha256`, public GitHub issue number `decision`, UTC ISO timestamp `at` with milliseconds, and `stage`. Start with `investigating`. The next step can be `needs-data` or a documented resolution for `interference`, `instrument` or `processing`. To reopen a case append a new `investigating` event. Make a separate decision issue for each step and preserve earlier entries.

Reviewers should verify the issue's evidence, independent review, privacy and disposition before merging. The beta build checks the window digest, threshold crossing, timestamp order and permitted transitions. It cannot verify scientific judgment or the identity of a reviewer. No status awards points or automatically publishes an external announcement.

Use the investigation view for replication. Include the observation checksum, method ID, channel, window, time and reproduction steps. Repeating a computation does not provide independent telescope evidence. Escalation requires independent observations, on/off controls, checks against terrestrial and instrumental sources and qualified human review before a public claim.

## Verify a campaign release

Run `npm run build:beta` to regenerate the public manifest and validate both frozen campaigns. Each range in `campaigns.mjs` uses zero-based IDs with an exclusive end. The per-campaign SHA-256 digest covers the UTF-8 JSON.stringify encoding of the ordered array of pairs `[windowSha256, reference]` from prepare-beta.mjs, before adding the release field. Property order matters. This binds the input hashes, target, band, provenance and measurement to the release. Changes in any of these require investigation. Avoid replacing a digest simply to pass the build.

New campaigns need a new name and a disjoint range, ingestion and replay support, server and database capacity checks, and primary and repeat assignment tests across all three backends. Check historical evidence replay and preserve the existing public manifest keys.
