# Listener 1379 · Research lab

Open Missions → Research lab. These version-one analysis exercises are local and unscored. The browser does not submit their results as new observations, send them to an AI provider or publish alerts. Only the immutable radio campaigns in the [research guide](README.md) award points. All screening thresholds are exploratory. Record source versions, uncertainty, missing data and alternative explanations before interpreting any outlier.

## Radio measurement checks

Browser probes, CPU workers, evidence replay and the beta release build run two implementations against the same checksum-verified input. A disagreement stops the calculation before submission. Both implementations use the existing campaign definitions and return the same measurement fields. The second calculation earns no extra points. Agreement checks software consistency. Both calculations can share errors in the original data, metadata or scientific assumptions.

For persistent-1, the second implementation selects the upper median by partitioning a copy of each row, sums normalized power down each column before dividing by 273 and ranks channels by mean power. At least 164 qualifying samples and a robust score of at least eight are required. A tie retains the first channel. The published two-decimal score and the other measurement fields must agree exactly.

For cadence-1, the second implementation indexes each pointing by frequency, sorts initial hits by signal-to-noise ratio, and binary searches the two later targets and three control pointings. It tests controls at both the stationary and drift-predicted frequencies. The same archived pointing identities, drift convention and thresholds apply. The check covers the reported counts and strongest hit, not every possible physical explanation.

## Radio follow-up · continuity and channel spacing

For each HIP 35136 window, track the selected channel across all 273 rows. Count uninterrupted runs at or above 1.25 times the median power of the same row, using the upper middle value for the 256 channels. Report the longest run and its earliest zero-based starting row. A run can cross the boundaries between the three 91-row blocks. The downloadable review worksheet includes these measurements for every qualifying channel.

In this recording all 63 flagged windows have a peak above threshold for all 273 rows. Of those peaks, 62 lie at zero-based channel 512 plus a multiple of 1,024. The remaining peak is channel 28340 in displayed window 111. Secondary channels can behave differently. Channel 28327 in that window crosses in 194 rows across 59 intervals. Its longest stretch covers rows 72 through 81.

This grid was identified after inspecting this archive. Repeated spacing warrants checking the instrument and processing pipeline. These measurements cannot identify the source, and they do not alter detector thresholds, public results or scores. Run the full HIP archive test in `test.mjs` to reproduce the counts.

### Changing the comparison band

The 64 grid channels coincide with the first channel of windows 3, 7, …, 255. The `grid-shift-1` check tests whether changing the channels used for normalization changes the result. For each grid channel g, verify both adjacent source windows. For each integration, extract channels g − k through g − k + 255 inclusive, using offsets k of 0, 64, 128 and 192. Rerun the persistent-1 screen in each band and inspect g even if another channel has a higher score. The 63 neighbors g + 1 through g + 63 are present in every placement. Higher channel numbers correspond to lower frequencies.

In the bundled recording, the same 63 of 64 grid channels pass in every placement. None of the 4,032 neighboring positions pass. Channel 18944 in displayed window 75 stays below the score threshold of 8 in all four placements, despite 273 bright rows. Channel 28160 in window 111 passes even though the original peak was at 28340. This explains the difference between 63 qualifying grid channels and 62 grid peaks.

These comparisons reuse the same samples. The grid was selected after inspection, and the neighboring channels are neither independent trials nor off-source controls. The pattern survives these boundary changes, but the test cannot identify its cause. Run `node calibrate-radio.mjs --grid` for the complete JSON report with input hashes. Each pair lists the preceding window hash first.

### Comparing three pointings

The `grid-pointings-1` comparison uses three public Green Bank Telescope products. The [HIP 35136 filterbank](https://github.com/UCBerkeleySETI/breakthrough/tree/9fbb457da1c1404495927c2527542b25d788a616/GBT/filterbank_tutorial) supplied the original grid. The [Berkeley AGBT16A_999_103 archive](https://bldata.berkeley.edu/pipeline/AGBT16A_999_103/collate/) supplies two earlier pointings. Download [HIP 28267](https://bldata.berkeley.edu/pipeline/AGBT16A_999_103/collate/spliced_blc02030405_2bit_guppi_57470_03872_HIP28267_0008.gpuspec.0002.h5) and [HIP 28267 OFF](https://bldata.berkeley.edu/pipeline/AGBT16A_999_103/collate/spliced_blc02030405_2bit_guppi_57470_04198_HIP28267_OFF_0009.gpuspec.0002.h5) with their original filenames. Together these two HDF5 files take about 351 MiB. Only derived measurements and public provenance are bundled.

To reproduce the table, put the two HDF5 files beside `hip.fil` in a data directory. With Python 3.11 or newer and NumPy, h5py and hdf5plugin installed, run `python compare-grid.py PATH_TO_DATA_DIRECTORY` from the source tree. It checks all three SHA-256 hashes before analysis of their respective data and compares the output to `grid-comparison.json`. Use `--write` only to regenerate that file. The browser reads the published measurements locally.

Use the first 232 integrations from each observation, limited by the shortest recording. The same frequency range begins at channel zero of HIP 35136 and channel 131072 in the two HIP 28267 files. Their first common channel is 1501.4634132385254 MHz with a step of −0.00286102294921875 MHz. Use the four band placements above, each time recomputing the upper median of the 256 powers per integration. Divide the samples by these medians and average by channel. Subtract the upper median of those averages and divide by the larger of 0.001 and 1.4826 times their median absolute deviation. Require an unrounded score of at least 8 and at least 140 rows with relative power ≥1.25. This shorter screen is separate from public persistent-1 scores.

HIP 35136 passes at 63 of 64 grid positions. HIP 28267 and its off-target observation both pass at relative channels 512, 16896, 33280 and 49664. All four placements give the same pass lists. Of 4,032 adjacent positions per placement, two pass in each HIP 28267 observation and zero in HIP 35136.

The HIP 28267 pair samples at about 1.058 seconds per integration, compared with 1.074 seconds for HIP 35136. The pair was recorded at a different epoch and provides no simultaneous off-source control for HIP 35136. Shared frequencies merit equipment and interference checks. Absence in the earlier pair does not establish celestial origin. Multiple placements reuse samples and do not provide independent confirmations.

## Radio follow-up · drift residuals

Run `node build-diagnostics.mjs` to verify the compact summaries used by the star log and model prompts. The build checks each of the 144 window hashes, recomputes both detector implementations and pairs the retained lines by frequency, drift and signal-to-noise ratio before checking the output file. The control counts apply to the other 15 sequences. The original three controls in the source sequence have already been applied. To regenerate the file after a reviewed method change, use `node build-diagnostics.mjs --write`.

Open a retained hit in a six-pointing observation and expand **Compare drift predictions**. This diagnostic uses the same archived hit lists as cadence-1 and leaves all scores unchanged. For each later target, choose the hit closest to the original prediction within 200 Hz, with S/N at least 10 and drift within 0.15 Hz/s of the first hit. Report the number of eligible matches. Keep the same two matches for every comparison. Compute the root mean square of observed minus predicted frequency offsets, in Hz, for the listed drift, zero drift and reversed drift. Time offsets are differences in MJD times 86,400 seconds per day. The first hit fixes the intercept.

For 51 Peg, displayed window 263, the first retained hit gives 108.56 Hz for the listed drift, 67.31 Hz for zero drift and 26.76 Hz for reversed drift. The reversed prediction also fits the second retained hit more closely. Check the archive's frequency and drift conventions and possible interference before interpreting this discrepancy. The associations were selected with the original prediction and may be ambiguous. No statistical significance, sign correction or source identification follows from two offsets.

## Atmosphere

The `wasp39-contrast-1` check uses the same 120 archived samples described below. Center the three bands at 4.10, 4.30 and 4.55 µm, including their lower edges and excluding their upper edges. Repeat for full widths of 60, 100 and 140 nm. Convert each depth and its upper uncertainty to ppm. Compute inverse-variance weighted mean depth and wavelength per band. Use the reciprocal square root of total weight for each band's error. Interpolate the reference depths at the weighted central wavelength and subtract this baseline from the central depth. For interpolation fraction t, combine the three errors in quadrature with coefficients (1 − t), 1 and t.

| Width | Samples used | Contrast and formal error | Range after omitting one sample |
| --- | ---: | ---: | ---: |
| 60 nm | 27 | 913 ± 86 ppm | 880–938 ppm |
| 100 nm | 45 | 965 ± 66 ppm | 932–1,009 ppm |
| 140 nm | 63 | 957 ± 56 ppm | 931–986 ppm |

Recalculate both wavelengths and depths after each omission. The ranges measure sensitivity to individual samples. Each width uses overlapping data. The formal errors treat the supplied upper uncertainties as symmetric and independent, ignoring instrumental systematics and wavelength covariance. The JSON export includes every omission, band summary and source sample. This exercise checks a known feature and assigns no biological significance.

[WASP-39 b transmission spectrum query](https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=select+centralwavelng,bandwidth,plntransdep,plntransdeperr1,plnratror,facility,instrument,plntranreflink+from+transitspec+where+plntname=%27WASP-39+b%27+and+centralwavelng+between+3.9+and+4.7+order+by+centralwavelng&format=json) from the NASA Exoplanet Archive, accessed 2026-12-14. Select the 120 rows with instrument "Near Infrared Spectrograph (NIRSpec) - G395H" from [Alderson et al.](https://arxiv.org/abs/2211.10488). Keep centralwavelng and bandwidth in micrometres, plntransdep and plntransdeperr1 in percent. wasp39.json stores these columns. Use the median transit depth in [4.25,4.35) µm minus the mean of the median depths in [4.05,4.15) and [4.50,4.60) µm. Convert percent to parts per million by multiplying by 10,000. The reference contrast is 921.85 ppm. This comparison does not propagate uncertainties, fit atmospheric models or provide a statistical significance. See [NASA’s account of the known CO₂ feature](https://science.nasa.gov/asset/webb/exoplanet-wasp-39-b-nirspec-transmission-spectrum/). A molecular feature alone cannot diagnose biology.

## Afterglow

In **Open research lab → Afterglow**, the default example uses HD 69830. To screen your own AllWISE selection, open **Screen a local AllWISE CSV**. Use one row per source, up to 5,000 rows and 1 MiB. Supply the following columns in any order, optionally with ra and dec. Use plain or double-quoted cells without embedded commas or line breaks.

```csv
designation,w3mpro,w4mpro,w3sigmpro,w4sigmpro,cc_flags,ph_qual,w3sat,w4sat
J081824.16-123806.1,4.082,3.696,0.015,0.021,0000,BBAA,0,0
```

`afterglow-color-1` counts each excluded row under its first failing check. Require the designation format shown above, exclude every occurrence of repeated names, require cc_flags 0000 and ph_qual ending in AA, and require both saturation fractions to be zero. Both magnitude errors must be positive. Missing photometry and unrepresentable flux ratios fail the screen. These cuts prioritize clean inputs and can exclude genuine sources.

Rank by W3 − W4 minus three times the combined error, breaking ties by designation. Count sources with a strictly positive lower endpoint. Convert both endpoints to relative flux ratios using the same formula as the central color. For HD 69830 the interval is 0.309 to 0.463 mag. This sensitivity check ignores correlated and systematic errors, crowding and stellar properties. It gives no discovery significance. No photospheric excess is established. The local JSON export contains the accepted measurements and flags plus exclusion counts. It omits coordinates, rejected rows and the filename. Keep the original query and file separately for reproducibility.

[AllWISE source query](https://irsa.ipac.caltech.edu/TAP/sync?QUERY=SELECT%20TOP%205%20designation%2Cra%2Cdec%2Cw3mpro%2Cw4mpro%2Cw3sigmpro%2Cw4sigmpro%2Ccc_flags%2Cph_qual%2Cw3sat%2Cw4sat%20FROM%20allwise_p3as_psd%20WHERE%20CONTAINS(POINT(%27ICRS%27%2Cra%2Cdec)%2CCIRCLE(%27ICRS%27%2C124.6010091%2C-12.6364246%2C0.003))%3D1&FORMAT=csv) from NASA/IPAC IRSA, accessed 2026-12-14. Source J081824.16-123806.1 has W3 and W4 magnitudes of 4.082 ± 0.015 and 3.696 ± 0.021. Both match the NASA Exoplanet Archive composite entry for HD 69830. The AllWISE contamination flags are 0000, band quality BBAA and saturation fractions zero in both bands. The color is W3 minus W4. Combine catalog errors in quadrature and compare the long-to-short flux ratio to a zero-color source using 10 raised to 0.4 times the color. This exercise does not fit a photosphere or measure an absolute dust luminosity. See [NASA's interpretation of this system](https://science.nasa.gov/photojournal/super-comet-or-big-asteroid-belt/).

This publication makes use of data products from the Wide-field Infrared Survey Explorer, which is a joint project of the University of California, Los Angeles, and the Jet Propulsion Laboratory/California Institute of Technology, funded by the National Aeronautics and Space Administration. This publication also uses data products from NEOWISE, a project of the Jet Propulsion Laboratory/California Institute of Technology, funded by the Planetary Science Division of NASA.

### Afterglow correlation sensitivity

The optional `afterglow-correlation-1` check keeps the accepted measurements and varies only the assumed correlation ρ between W3 and W4 errors. For positive magnitude uncertainties a and b, the variance of the difference is a² + b² − 2ρab. The lower endpoint is the color minus three times the square root of that variance. It increases monotonically from color − 3(a + b) at ρ = −1 to color − 3|a − b| at ρ = +1. Testing these endpoints covers every intermediate correlation.

An always-positive source has a strictly positive minimum. A never-positive source has a maximum at or below zero. Other classifications depend on the assumed correlation. The calculation uses unrounded values. Sort by descending minimum and then designation. The export includes the original independent-error rank for comparison. The end cases are hypothetical and cannot resolve contamination, systematic offsets or the physical origin of a color.

### Reproducing Afterglow results

The verifier reruns the screen on a separately supplied CSV or the bundled example. It compares every exported field, including source order and original accepted photometry. Derived combined errors, independent bounds and flux ratios allow relative rounding differences up to 10⁻¹². All other fields must match exactly. Only the independent screen includes exclusion counts. Neither report verifies excluded row identities, ignored coordinates, the exact bytes of the input file or its catalog provenance.

## Drifter

**Reproduce a Drifter report** recomputes the three paths and both four-corner checks from the bundled solution at the file's angle. The comparison requires identical fields and exact source inputs. Only radii and their Cartesian coordinates allow an absolute difference of up to 10⁻¹² AU for browser trigonometry. The panel displays the local calculation. Reproduction uses the same source and model, so agreement supplies no new observation.

For each of the eleven positions, a second calculation uses 1/r = cos²(θ/2)/q + sin²(θ/2)(1/a)/(1+e). It compares r with the forward radius and the length of the position vector within 10⁻¹² AU, then checks the direction with atan2(y,x) within 10⁻¹² radians. Batch summaries count each signed angle once. A pair requires both θ and −θ for θ greater than zero. The radius range covers the nominal solution at the submitted angles only.

In the Drifter panel, use **Angle from perihelion** to compare all three paths at the same angle, in whole degrees from −120° to 120°. The parabolic comparison uses e = 1 with the same q. Use reciprocal semimajor axis (1−e)/q so this boundary is represented by zero. The comparisons are hypothetical. The positions do not correspond to equal elapsed times.

`drifter-geometry-1` separately tests one and three times the published uncertainties. For each multiplier, combine the lower and upper eccentricities with both limits on q. Evaluate radius and reciprocal semimajor axis at each corner. At 90° the nominal radius is 0.563296 AU. At three times the uncertainties, the radius spans 0.563235 to 0.563356 AU and the reciprocal semimajor axis spans −0.786259 to −0.785642 AU⁻¹. This is a sensitivity check without covariance or confidence levels. Download the inputs, selected angle, comparison coordinates and all eight evaluations as JSON.

[JPL Small-Body Database, 1I](https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=1I&full-prec=true), accessed 2026-12-14. Orbit solution 16 at JD 2458080.5 gives e = 1.201133796102373 with reported uncertainty 0.000021064 and perihelion q = 0.2559115812959116 AU with uncertainty 0.0000066635 AU. Plot the orbital-plane conic r = q(1+e)/(1+e cos θ) for positive r below 4 AU at one-degree steps. The signed semimajor axis is q/(1−e). The comparison orbit uses a hypothetical e of 0.75. This geometry ignores perturbations and is not an ephemeris or an origin classification.

## Calibration · injection-1

Run **Research lab → Calibration → Test detector** or `node calibrate-radio.mjs 3` for displayed window 3. Omit the number for all 256 HIP 35136 windows. Each window is checked against its SHA-256 digest. The JSON download includes the original crossings, selected positions, individual trials and hashes. The unmodified observation is always scored first. The 256 windows contain 111 threshold crossings in 63 windows. Window 111 accounts for 49 crossings. These channels may be correlated. A count of crossings cannot establish how many sources produced them.

For zero-based window i and quartile q from 0 to 3, select local channel 64q + ((37i + 17) mod 64). This cycles equally through all channel positions. Exclude any selected channel that already passed persistent-1. On separate float32 copies, add 10%, 25%, 50% or 100% of each original row's upper median power to one channel for all 273 rows or only the first 136. Recompute the entire detector, including baselines. A recovery requires the injected channel itself to pass. A top hit also has to be the channel reported in the normal summary.

| Added power | Full duration recoveries | Full duration top hits | Short recoveries |
| --- | ---: | ---: | ---: |
| 10% | 0 | 0 | 0 |
| 25% | 255 | 180 | 0 |
| 50% | 859 | 608 | 0 |
| 100% | 1,017 | 882 | 0 |

Each cell uses the same 1,023 eligible positions. One was excluded. The 8,184 trials reuse one recording. Short trials alone occupy fewer than the 164 rows required by the persistence threshold. These results describe fixed-channel additions to measured power. They omit drift, spectral leakage, phase, propagation and receiver effects. They do not estimate physical sensitivity, false alarm rates or prevalence of extraterrestrial signals.

## Short-duration comparison · interval-1

The calibration lab also tests an experimental fixed-frequency screen. For each channel, mark samples whose power reaches 1.25 times that row’s upper median. Scan every contiguous interval of 91 rows, accepting at least 73 marked samples. Report the earliest interval with the highest count for each qualifying channel. The displayed bounds are one-based and inclusive. The exported trace has one binary digit per row in time order. This screen has no robust-score cut. It changes both duration and threshold criteria, so differences cannot be attributed solely to duration.

Use the same injection-1 trials and remove positions flagged in the original data by either method for paired comparisons. The trial field `interval` is null where the experimental screen already flagged the channel. The standard test still uses its original denominator. Each paired row below uses 1,021 positions.

| Added power | Full standard | Full interval | Full either | Short standard | Short interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10% | 0 | 1 | 1 | 0 | 1 |
| 25% | 255 | 305 | 388 | 0 | 288 |
| 50% | 859 | 898 | 898 | 0 | 898 |
| 100% | 1,015 | 1,021 | 1,021 | 0 | 1,021 |

Before injection the interval screen flagged 199 channels, including 110 also flagged by persistent-1. The 89 additional channels were concentrated in adjacent windows 74 and 75. Inspect them under **Calibration → Compare detectors → Test detector**. A single feature can span many channels. Overlapping intervals, background interference and the additional search opportunities complicate interpretation. No independent validation set or source labels are available here. The short injections always start at the first row. These are exploratory results on one recording. The new method is excluded from scoring and alerts.

## Arrival time sweep · onset-1

For each of the 1,021 shared clear positions from the paired comparison, inject a stationary carrier for 136 consecutive rows at every start from 1 through 138 inclusive. Repeat independently at each of the four added power levels. The interval-1 detector sees the entire recording each time. The exported trace contains one binary recovery indicator per start, earliest first. This differs from the original observation trace, which marks individual bright rows.

For efficiency, calculate the modified upper median only for the affected channel and rows. Given the original upper median m and the next sorted value n, raising a value above m leaves m unchanged if it was already greater than m. Otherwise clamp the new float32 value to [m,n] to get the modified median. Check the planted channel against 1.25 times this median. Cumulative counts evaluate all 91-row intervals with the same 73-sample threshold. Window 3, channel 539 at +25%, passes for starts 131–138 only. A regression test compares every one of those 138 starts against full float32 copies processed by the original interval implementation.

| Added power | Always recovered | Sometimes recovered | Never recovered | Recoveries out of 140,898 |
| --- | ---: | ---: | ---: | ---: |
| 10% | 1 | 0 | 1,020 | 138 |
| 25% | 275 | 30 | 716 | 39,932 |
| 50% | 898 | 0 | 123 | 123,924 |
| 100% | 1,021 | 0 | 0 | 140,898 |

These 563,592 trials reuse overlapping samples from one recording. They measure timing sensitivity for this experiment only. They are highly correlated and cannot estimate a population detection rate. The cluster tool distributes zero-based window IDs by remainder modulo the machine count, checks each input hash and merges in ascending window order. The aggregate digest confirms agreement with this implementation’s pinned reference. It cannot prove independent execution or validate scientific assumptions.

## Lighthouse

The `pulse-omission-1` check partitions each window into eight blocks of 32 consecutive channels, numbered 1–8 in stored order. Drop one block at a time across the entire recording. Recompute the 224-channel mean, median, scaled median absolute deviation and crossing list. For each original crossing record which omissions put it below threshold and which left zero variation. An omission with zero variation cannot count as a retained crossing.

At sample 75, windows 210 and 211 retain the crossing under all eight omissions. Window 209 falls below threshold without block 2 or 8. Window 212 falls below without block 1, 6 or 8. Across the full recording, only samples 74 and 75 retain crossings in at least two windows under every individual omission. This is a sensitivity check selected after observing these data. The omissions overlap, and the test cannot establish statistical significance or source identity.

The `lighthouse-1` comparison processes up to 16 consecutive frequency windows locally. It checks each input SHA-256 before computing row means. A shared sample is a zero-based integration index that crosses threshold in two or more distinct windows. Adjacent samples remain separate. The JSON export includes the source and window hashes, CPU means, scores, all flagged rows and GPU verification status. Stopping discards the incomplete batch.

Replay accepts a report up to 512 KiB covering 1, 2, 4, 8 or 16 consecutive HIP 35136 windows. It validates the recording reference, band labels, window hashes and event list before reading observations. It recomputes the means, crossings, block omissions and coincidences from checksum-verified bytes. Every scientific field must match exactly. The original GPU flag must be boolean but cannot be independently confirmed. CPU replay exports mark it false. Repeating a calculation on the same data does not constitute a new observation.

The `lighthouse-batch-1` summary groups verified crossings by integration index across the union of supplied window numbers. Missing windows contribute no data. Each extra copy of a window increments the duplicate count and contributes no additional crossing. The `sharedOnlyAfterMerge` list contains samples with crossings in at least two distinct windows where no individual report already showed a coincidence at that sample. This classification depends on how the reports were partitioned. It conveys neither statistical significance nor independent detections.

In a full pass over the 256 windows, 13 time samples cross threshold somewhere. Five have crossings in multiple windows. Samples 50, 74, 75, 271 and 272 appear in 2, 3, 4, 2 and 2 windows respectively. The selectable example deliberately includes sample 75 in windows 209–212. These measurements share a recording and can share correlated noise. They provide no independent confirmation of signal origin.

Select one of the 256 HIP 35136 windows. Average the 256 frequency bins in each of the 273 time samples. Flag positive deviations of at least eight times the scaled median absolute deviation from median power. Scaling is 1.4826. A zero spread returns insufficient variation. The third window gives zero crossings. A synthetic impulse test checks the detector. Averaging suppresses narrow peaks. Time resolution and lack of dispersion correction limit sensitivity to short bursts. No significance or source classification is implied.

Optional WebGPU verification sums each integration in parallel, checks the mean values against the CPU within 0.001% relative tolerance or 1e-10 absolute tolerance, and compares the complete list of flagged rows. On mismatch or unsupported hardware the CPU reference is used. Only this screen requests GPU compute for analysis. The map renderer has a separate graphics backend.

One sweep reuses its compute pipeline and three GPU buffers. Each window supplies fresh samples, and Listener copies out all 273 means before reusing the read buffer. A failed comparison, device error or ten-second verification timeout ends GPU checks for the rest of that sweep. The export marks a window verified only if its own comparison passed. Stopping the sweep releases the device and discards the unfinished batch.

## Archive

### Ideal repeat control check

In **Research lab → Archive**, compare a band and select **Test ideal repeats**. The offline command `node audit-cadence.mjs --recovery` checks all nine bands. Append a one-based window number from 257 to 400 to check its full band. Both paths verify the original input hashes. The JSON includes those hashes and per-window counts.

The `cadence-ideal-repeat-1` diagnostic runs the unchanged cadence filter three times. First it counts the original eligible hits, repeats and survivors. Then it replaces both later target lists with exact linear predictions from the first list, using each scan’s elapsed time and copying drift and signal-to-noise. It keeps the three recorded control lists. Finally it replaces the first control list with the first target list, so every eligible hit must fail the control check. The original measurements stay unchanged.

Across 144 windows, 1,855 of 22,784 eligible first hits repeated in both later target scans and 24 passed the original controls. With perfect repeats, those controls would still reject 15,471 hits and allow 7,313. The exact-match control allowed zero. These counts describe first-list entries, which can share a source. They do not measure receiver sensitivity, the false-positive rate or the probability of life. The simulation makes no new observation and earns no credit.

### Cross-pointing interference check

In cadence evidence, **Compare other pointings** runs `listener-interference-1` on each retained first-pointing hit. It excludes the entire source sequence. For every other sequence in the same band, it examines the archived hit lists for three target and three control pointings, including hits that failed the cadence filter. This gives 90 comparison pointings. It counts each six-pointing sequence once per category, even when several rows match. Controls refer to the off-target pointings of those other observations. They are not simultaneous controls for the original observation.

The comparison rounds frequencies to integer Hz at the precision in the imported lists. It uses symmetric, inclusive tolerances of 10, 100 and 600 Hz. For local context it also counts sequences within 600 Hz of each of ten frequencies shifted by ±3, ±6, ±9, ±12 and ±15 kHz, reporting their median. The input includes 20 kHz of padding at either edge. The sidebands describe the local density of listed hits. They do not supply a calibrated false-alarm probability. The screen does not correct for relative motion, account for different observation times, or require matching drift or signal strength.

For a reproducible offline run, use `node audit-cadence.mjs 263` for displayed window 263 or `node audit-cadence.mjs` for all 144 cadence windows. The command checks the input fingerprints and writes a JSON array to standard output. The full run reports the 15 windows with retained hits. Of the 24 retained hits, 13 had a match in another sequence's controls within 10 Hz, 22 within 100 Hz and 24 within 600 Hz. These counts refer to the shipped sample. Nearby matches can be interference or chance. The result changes no scores or scientific classifications.

Choose any of the nine 100 MHz bands from 1026 to 1926 MHz. The default repeats cadence-1 on windows 259, 268 and every ninth window through 394, comparing 1226–1326 MHz across all 16 directions. Ten hits survive in that band. Compare retained initial frequencies with those from other hosts inside a selectable symmetric tolerance or choose a window to inspect all its other pointings. No barycentric correction, observing-time alignment or statistical correction is made. This diagnostic does not alter campaign scores.

## Eclipse

**Leave-one-pair-out sensitivity.** For a sector with at least two complete orbit pairs, remove each reference and its paired control together, one pair at a time. Keep the reference phase, period and all other pairs fixed. Record the upper median of the remaining reference-minus-control differences in ppm. Display the minimum and maximum of those medians, rounding only for display. This measures dependence on individual pairs. It provides no confidence interval and does not correct for selecting the deepest phase in sector 1. The original tess-phase-2 file retains every pair.

See the [TESS processing and known planet benchmarks](README.md#eclipse--stellar-dimming). The supplied orbital periods are inputs. Dimming is not evidence of an engineered structure.

The tess-phase-1 comparison selects the deepest phase bin in sector 1, then uses that same zero-based bin and catalog period for two later observations. The control bin lies half an orbit away. The table reports median local contrasts rounded to parts per million. Counts are quality-filtered two-minute samples. Each sector links to its original NASA TESS SPOC light curve in MAST.

Version tess-phase-2 retains the pooled metrics and adds one comparison per fully sampled pair of visits. Assign each reference bin to the integer part of time divided by period. Match the control in that cycle or the next cycle when the phase wraps. Require three local contrasts in each bin within the pair. Subtract the control median from the reference median and record the fraction with positive differences. Use the upper middle value for even sample counts, including the median of paired differences. No complete pairs gives a null contrast. Overlapping intervals and correlated stellar variability preclude interpreting the fraction as a confidence level. In sectors 27 and 28, π Men c had deeper dips in 3/3 and 2/2 pairs, respectively. LHS 3844 b had 47/47 and 41/42.

| Target | Sector | Samples | Reference bin | Contrast | Opposite phase | Sampled cycles at reference |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| π Men c | [1](https://archive.stsci.edu/missions/tess/tid/s0001/0000/0002/6113/6679/tess2018206045859-s0001-0000000261136679-0120-s_lc.fits) | 18,264 | 57 | 273 | −17 | 5 |
| π Men c | [27](https://archive.stsci.edu/missions/tess/tid/s0027/0000/0002/6113/6679/tess2020186164531-s0027-0000000261136679-0189-s_lc.fits) | 16,155 | 57 | 223 | 18 | 4 |
| π Men c | [28](https://archive.stsci.edu/missions/tess/tid/s0028/0000/0002/6113/6679/tess2020212050318-s0028-0000000261136679-0190-s_lc.fits) | 15,188 | 57 | 278 | −9 | 4 |
| LHS 3844 b | [1](https://archive.stsci.edu/missions/tess/tid/s0001/0000/0004/1015/3553/tess2018206045859-s0001-0000000410153553-0120-s_lc.fits) | 18,275 | 34 | 3,188 | 7 | 53 |
| LHS 3844 b | [27](https://archive.stsci.edu/missions/tess/tid/s0027/0000/0004/1015/3553/tess2020186164531-s0027-0000000410153553-0189-s_lc.fits) | 16,142 | 34 | 3,213 | −83 | 48 |
| LHS 3844 b | [28](https://archive.stsci.edu/missions/tess/tid/s0028/0000/0004/1015/3553/tess2020212050318-s0028-0000000410153553-0190-s_lc.fits) | 15,207 | 34 | 2,887 | 112 | 45 |

For LHS 3844 b, the largest sector 28 contrast occurs in bin 33. Keeping bin 34 avoids choosing a new maximum for each comparison. This is a repeatability check on known planets using the same instrument and pipeline. The controls do not establish significance. Period uncertainty, bin edges, activity and data gaps can change the measured contrast. No raw time series, account details or AI reviews are included in the comparison export.

**Half-orbit background.** Compare the absolute difference between the pooled reference and opposite bin medians with the same statistic elsewhere in that sector. For an even grid of N bins, enumerate each pair (i, i + N/2) exactly once for 0 ≤ i < N/2. Skip pairs within five bins of the reference or control, including both endpoints and wrapping around phase zero. This exploratory margin spans roughly 2.5 nominal transit durations on either side to reduce contamination from the dip and its local baseline. Adjacent comparisons still share samples. Skip incomplete pairs and report no result if the reference, its opposite or all alternatives are unavailable.

Report the upper median, maximum and count of alternative absolute differences at least as large as the reference difference. This compares pooled phase bins separately from the cycle-by-cycle visit analysis. For π Men c in sector 27, four of 49 alternatives reach the reference difference of 205 ppm, with the largest reaching 497 ppm. No alternative reaches the reference in its other two sectors or in the three LHS 3844 b sectors. The comparisons have uneven sampling, correlated noise and a selected reference phase. These counts cannot establish statistical significance or the origin of dimming. All quantities are derived from the existing tess-phase-2 export.

## channel-check-1

This public regression test compares channel flags from competing detectors. [Prepare the inputs and score a prediction file](CONTRIBUTING.md#compare-radio-detectors). The benchmark digest binds the ordered file names, input hashes, synthetic target lists, dimensions and encoding. The synthetic cases reuse one deterministic background, starting at seed 1379 and updating with `(1664525 × seed + 1013904223) mod 2^32` per sample in row order. Initial power is `0.8 + 0.4 × seed / 2^32`. Power is stored as float32 after the following modifications. Indices start at zero.

| Input | Modification | Target offsets |
| --- | --- | --- |
| null | Unmodified background | None |
| persistent | Add 0.65, 0.36 and 0.25 respectively throughout | 0, 73, 255 |
| limited | Add 0.7 in the first 91 rows at 19 and the last 136 rows at 151 | 19, 151 |
| interference | Multiply every 17th row starting at zero by five. Then add 0.9 to eight regularly spaced channels starting at 8 with spacing 32 during rows 100–179 | None |
| hip35136-window-3 | Archived Green Bank window 3, local offset zero corresponds to global channel 512 | Unknown, excluded from scoring |

The two reference implementations both miss the weak injection at 255. Persistent-1 recovers two of five planted channels with zero extra flags across 1,019 other synthetic channels. Interval-1 also recovers both limited-duration injections but flags all eight interference channels. Both flag offset zero in the real window. Its origin is unknown. The repeated background, public labels, small sample and simplified interference prevent treating these counts as field sensitivity or a false alarm rate. Require separate held-out observations and controls before proposing a production threshold.

## channel-trial-1

The [reviewer trial](CONTRIBUTING.md#test-a-frozen-method-on-fresh-samples) shuffles 16 synthetic arrays of 273 rows by 256 channels. Each has a separate pseudorandom background uniform from 0.8 to 1.2 in arbitrary power units. A fresh 32-byte seed determines the sample order, injection locations and backgrounds. The evaluator reproduces the inputs and checks the manifest and all 16 SHA-256 digests before scoring.

Four inputs contain background alone. Four contain three stationary signals throughout. Four contain three signals with a shared duration drawn separately for each array from 91 through 136 rows and individually chosen start rows. Signals occupy distinct random channels within each array, with added powers of 0.25, 0.4 and 0.65. The final four interference examples add 0.9 for 80 consecutive rows to eight channels spaced 32 apart, with random start row and channel phase. These are distractors.

The report counts exact recoveries out of 24 planted channels and extra flags across 4,072 other channels. It breaks down recoveries by added power and reports extra flags by scene type. Each power level has only eight examples. Scoring ignores duplicates by rejecting any file that lists an offset twice within an input. No labels appear in the contributor manifest. Signal shapes can still reveal the generator, and a prediction file alone cannot establish how a detector produced it. This synthetic test cannot determine sensitivity on real telescope data or validate a discovery.

## Open research

Load an intensity sequence of 8–2,000 finite numbers, up to 100,000 bytes, without headers. Each sample is assigned its position in the file. The values run through the same local robust impulse calculation as Lighthouse. Inputs stay in memory and disappear on closing the panel. This interface accepts data only. New code goes through the [method proposal process](CONTRIBUTING.md) and cannot be executed from an uploaded file.
