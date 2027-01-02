# Listener 1379 · Public research beta

[Open the star cloud](https://listener-1379.netlify.app/) · [Propose a method](https://github.com/aarontjoseph/listener-1379/issues/new/choose) · [Participation and privacy](https://listener-1379.netlify.app/privacy.html)

Help analyze archived telescope data. Select a blue star to run a radio analysis, check another pilot’s measurement under Network → Investigations, or inspect two known transiting planets in Stellar dimming. Browser analysis works without a model, subscription or account registration. Do not interpret threshold crossings as detections of life.

[Research lab](METHODS.md) · [Approved direction](DECISIONS.md) · [Roadmap](PLAN.md) · [Contributing](CONTRIBUTING.md)

Project code is licensed under [AGPL v3 only](LICENSE). Datasets, catalogs, fonts and dependencies retain their own terms and attribution. Network offers a download of the build's corresponding source, including the build scripts. The source archive, Docker context and static files copied from public use the release allowlist in bundle.mjs. Add new release files there and run `node bundle.mjs --dockerignore` to regenerate the Docker rules. Review both changes before building. Rebuild after any backend or documentation change.

## Run

For ChatGPT plan sign-in, [download the local app](https://listener-1379.netlify.app/listener-local.zip) and extract it into a private writable folder. With Node.js 24 or newer installed, double-click **Start-Listener.cmd** on Windows or run `node listener.mjs --open` in the extracted Listener folder. The launcher opens AI setup after the local server starts. Sign-in and review approval are separate actions. Keep the terminal open. If the browser does not open, visit [local AI setup](http://127.0.0.1:5190/?setup=ai). For a terminal-only launch use `node listener.mjs`. Press Ctrl+C to stop the server. This package includes the built interface, server dependencies and a source archive. The [ZIP checksum](https://listener-1379.netlify.app/listener-local.sha256) identifies the current download.

To continue a hosted planet survey locally, choose **Download follow-up plan** in the hosted AI setup. In the local app’s ChatGPT setup, open **Import a follow-up plan**, choose the JSON file and check the names and remaining scan count. **Use follow-up plan** selects a one-part Team survey. Choose **Auto scan** to screen unfinished systems locally. Return to **AI setup** for optional reviews of assigned catalog matches. Importing a plan sends no file to a server, changes no Log entries and grants no AI permission.

The portable launcher checks the setup page, its main JavaScript and CSS files and the campaign manifest before opening the research database. If port 5190 is busy, it stops before opening the database or browser. Close the earlier Listener terminal with Ctrl+C before restarting. If a file check fails, extract the complete download into a fresh folder and keep the original research folder intact.

The ZIP launcher checks the page, JavaScript, styles and research workers against the packaged build before opening the local database. If the check fails, extract a fresh ZIP into a new private folder and run `node listener.mjs --check` there. Keep the original folder and its database. The check diagnoses incomplete or mixed installations and cannot authenticate the ZIP's publisher.

If you leave sign-in unfinished, use the browser’s Back button to return to AI setup and retry. If the sign-in cookie does not match, allow cookies for 127.0.0.1 and restart in one browser profile using the newest sign-in tab. AI reviews require Web Locks to coordinate daily token usage across tabs. Numerical scans can run without them.

If AI setup reports **Incomplete ChatGPT status**, use **Retry connection**. Listener checks the local session expiry, model list and retry times before offering reviews. If the error persists, restart the latest local app. For a session that expired during setup, check your computer’s clock and sign in again. Your daily share stays saved. Reconnecting requires a fresh opt-in for automatic reviews.

Before opening ChatGPT, Listener checks that the authorization page is on auth.openai.com and that the return address leads back to this local app. If you see **Incomplete sign-in setup**, restart the latest local app and retry from AI setup. Keep the full authorization URL private.

Listener blocks redirects on the separate API requests that carry setup details or reviews. If a review returns a redirect, Listener cannot confirm token usage, so it keeps the reservation and stops automatic reviews. Local scanning can continue. Check that the latest local app is running before retrying AI setup.

If sign-in stalls, open **AI setup → Trouble signing in? → Check this browser** in the local app. It checks a temporary cookie, storage writes and Web Locks on this computer without contacting OpenAI or changing your registration. If the app reports blocked storage on startup, allow cookies and site data for the displayed host and retry. Keep your existing site data to preserve your Log and token history.

If a signed identity has expired or is not valid yet, Listener checks whether the sign-in server’s response time suggests your computer is more than two minutes ahead or behind. Sync your computer’s clock and start a fresh sign-in. The hint uses the existing response, makes no extra requests and never changes the validity period. Keep your usage history if a clock correction puts a recorded review on a future day. Numerical scans can continue while the daily allowance is paused.

The local app pairs each sign-in with its saved selection using a random identifier. The identifier contains no target names or credentials. If the selection is missing, expired, unreadable or belongs to another sign-in, AI setup warns that the current targets may differ. Check the targets and limits, then choose **Use current selection with AI off**. This dismisses the warning without approving a review. You can also rebuild the selection first. Numerical scans remain available.

If sign-in fails after you return from ChatGPT, follow the local app’s advice for DNS, timeouts, certificate checks or connection failures. After correcting the problem, start a fresh sign-in. Reloading the callback cannot reuse the code.

When ChatGPT gives a sign-in retry time, Listener shows it in local time and pauses both sign-in buttons. A tab that missed the update picks up the deadline on its next blocked attempt. You can continue numerical scans while waiting. When the buttons return, choose an account again. Listener never replays the blocked request automatically.

If Listener cannot retrieve a signing key, open **AI setup → Trouble signing in? → Check sign-in keys** in the local app. This refreshes the keys used by that running app. Start a fresh sign-in after the check succeeds. You can also diagnose connectivity in a separate process with `node listener.mjs --check-auth`. Both checks load public keys from auth.openai.com and verify that the sign-in library can import at least one compatible RSA signing key. They send no account credentials and spend no model tokens. Success does not establish account or model access. If the signed identity expired, check your computer’s time and start a fresh sign-in.

The browser and CLI distinguish DNS failures, timeouts, blocked connections, certificate problems and invalid key responses when the underlying connection supplies a recognized error code. Diagnostics omit raw errors and private network details. Keep HTTPS certificate checks enabled.

Navigating away ends automatic review permission and stops new launches. Returning to a cached page checks the local session again when AI setup is open.

By default, automatic scans can continue in the background. Select **Stop auto and AI when tab is hidden** to end the run and revoke review permission when switching tabs or minimizing the browser. This also stops saved review batches and revokes idle AI approval between runs. Manual probes can finish local checks. A review already sent may still consume tokens, so its reserve stays in place. Returning to the tab does not restart the run or re-enable reviews.

While exploring **View planets** or **Cinematic**, the scan controls show progress. **Stop AI** revokes review permission while numerical work continues. **Stop auto** ends new autonomous launches. A ChatGPT sign-out in another local tab also revokes reviews while you explore.

When you return after the computer sleeps, Listener checks the ChatGPT session expiry again. An expired session stops automatic reviews. A review still waiting for the daily budget lock uses no tokens if the session expires before it gets the lock. Your daily share stays saved. Reconnect and opt in again to resume reviews.

Listener counts time spent exchanging the sign-in code and checking the signed identity against the session lifetime. If access runs out during those checks, start a new sign-in. An expired switch leaves your previous registration saved.

When you include AI in an autonomous scan, Listener shows the earlier of local midnight and ChatGPT session expiry if the scan has no timer or could run past that deadline. Reviews can stop sooner when you reach a budget or review limit. Numerical work can continue after AI stops.

If ChatGPT rejects a saved registration, select **Continue with ChatGPT** to start fresh. For ten minutes the running local server remembers which browser registration was rejected. Reopening AI setup, reloading the page or retrying a failed connection check during this period still offers a fresh registration. If the local server restarted or the notice has disappeared, **Use another account** also starts fresh. Your scans and daily usage stay saved.

A successful account switch replaces the registration linked to this browser. An incomplete grant leaves the previous registration saved and the session disconnected. A rejected code requires a new sign-in. If ChatGPT rate-limits the code exchange and supplies a retry time, the local app shows when you can start again. Both sign-in buttons pause across tabs in that browser profile for the indicated wait, up to 24 hours while the app is running. Numerical scans can continue. Listener never automatically resends the rejected code or enables reviews on reconnect.

If AI setup says **Signed in · Model access unavailable**, the local sign-in succeeded but Listener could not load an eligible model. If the local server stops responding during setup, the controls unlock after 20 seconds. Check that Listener is running on your computer. **Retry connection** checks the session and model list again without sending a review. You can also disconnect or switch accounts. The daily share starts at 20% of your own token estimate. Retrying does not enable reviews.

Sign-in uses `auth.openai.com`. Model lookup and reviews use `api.openai.com`, which can be unreachable even when the public signing key check passes. Listener distinguishes DNS, connection, timeout, certificate and unreadable model list failures. Follow the notice for the affected host, keep certificate checks enabled and choose **Retry connection** while the session is active. If a review was interrupted, check provider usage before sending another request. Listener retains the reserve when usage is unknown.

When several local tabs check the same ChatGPT session at once, they share one model lookup. You can close the first tab while the others finish connecting. Disconnecting ends the lookup for everyone in that session. Each tab still needs separate approval for automatic reviews, and they share the same daily allowance.

If you see **Local session status unknown**, Listener could not confirm your connection or sign-out. Reviews in that tab are off. Once the local server is running, choose **Disconnect ChatGPT** to end the session directly, even when the model list will not load. You can also retry the connection to check its status. Your daily settings and usage stay saved.

AI setup shows the model used for automatic ChatGPT reviews. If a session check finds that model is no longer available, Listener stops automatic reviews and keeps your daily budget. Check the new selection before opting in again. To request the latest list yourself, stop automatic reviews and choose **Refresh models**. A rejected review is never automatically resent. Its reserve stays in place if the request reached ChatGPT and usage is unknown.

When ChatGPT rate limits model lookups or reviews and supplies a retry time, the local app respects that wait across tabs sharing the session. Model lookups and reviews have separate waits. Numerical scans continue. A review blocked locally releases its own token reserve. A request that reached ChatGPT still counts toward your allocation. After the wait, retry manually.

AI setup and evidence reviews show when you can retry after a known review limit. Opening either panel checks the local session. You can stay signed in and adjust the daily share during the wait. When the controls become available again, Listener waits for you to approve another review.

If ChatGPT temporarily limits access to the model list after sign-in, Listener shows the local retry time and pauses the connection retry button. You can still disconnect. After the wait, choose **Retry connection** in AI setup or **Check ChatGPT connection** in the evidence panel. This only loads the model list. If the wait outlasts your session, reconnect after expiry.

Listener uses the provider’s reported token total. If the total is absent, it can also count a complete pair of input and output tokens or prompt and completion tokens. Cached and reasoning subtotals are already included. Missing, conflicting or invalid pairs leave the reserve in place when no valid total is available.

In the radio evidence panel, **Check ChatGPT connection** reloads access after a model rejection. Closing the review panel cancels pending session checks. Reopening it checks the session again if ChatGPT is selected. A separate click is required to send a review.

Use `node listener.mjs --check` to check the setup page, its JavaScript and CSS, the authorization URL and a simulated cancelled sign-in. The check verifies that the local callback requires the original session and accepts a return only once. It then uses a temporary signing key and an isolated in-memory database to simulate a mismatched return, denied plan permission and a successful sign-in. It checks model visibility, session binding, token reporting and removal of the simulated registration. Finally, it runs two CPU probes in memory. A failure identifies the stage without printing sign-in parameters. This check does not contact ChatGPT, use tokens, create a persistent database or confirm browser settings or plan access. If port 5190 is occupied, close the previous Listener instance first. Keep the application folder private after use. The running app stores pilot accounts, local registrations and results in SQLite. To share the software, send the original download link.

To build from source, use Node 24 and tar. Install with `npm ci`, then run `npm run dev` to type-check, build and start the Node server. Open http://127.0.0.1:5190/. After the first build, `npm start` restarts the server. Rebuild frontend changes with `npm run build`. Do not serve the project root or use static-only hosting. Browser compute requires the same-origin API. The first HIP 35136 power request downloads the 71,565,694-byte telescope recording if hip.fil is absent and verifies its SHA-256. Sign-in, planet screens and cadence analysis can start without it. Run `npm test` for the reference benchmark and isolated in-memory network tests.

## Radio results for independent analysis

Open **Network → History → Download radio registry** to export the latest loaded results from the selected network. The JSON contains one row per completed radio window, including windows without flags. Each row carries the host, frequency band, release key, observation checksum, numerical result and number of repeat checks. The file excludes pilot and team names, timestamps, active reservations, prompts and AI reviews. The two campaign definitions describe the full release, including windows still awaiting analysis.

In **Research lab → Radio registry**, select the file and review the window counts before choosing **Verify measurements**. The file stays on your device. Listener requests the listed observations from the current server one at a time, so the server can see which windows you check. Stop anytime or leave the lab to cancel. This uses no AI, reserves no work and awards no points.

For offline verification, copy the file into the extracted local app or source folder. Run `node verify-registry.mjs listener-registry.json` with Node 24. Cadence observations are bundled. HIP 35136 rows require an existing verified `hip.fil` in the working directory or a path set in `LISTENER_RECORDING`. Both verifiers hash each observation and compare two implementations against each reported measurement. They reject duplicated, reordered or inconsistent rows and never open supplied URLs. They cannot establish whether a snapshot is complete, authenticate the number of repeat checks or identify the origin of a signal. Use the network history for attribution.

To combine team results, select several exports together in **Research lab → Radio registry**, then choose **Verify measurements** and **Download combined registry**. Offline, run `node verify-registry.mjs --merge combined.json first.json second.json` with an unused output filename. Both accept up to 32 files of 2 MiB each and 16 MiB total. Each distinct window is checked once. Overlaps must agree on measurements and keep the highest reported repeat count because snapshots can include the same checks. Combining files awards no credit.

## First expedition

**Split a planet survey across devices.** From **Saved planets**, choose **Download planet plan**. The JSON lists all bookmarked planet systems in priority order, including completed systems. It reveals your selection. It excludes radio hosts, pilot details, reviews, credentials and budgets. You can also use the file to move a target list from the hosted beta to the local app for optional ChatGPT review.

Open the same file under **Team survey** on each device using the same release. Set the same team size, choose a different **My part** number on each device and inspect the assignment before pressing **Auto scan**. For two pilots, part 1 takes the first, third and subsequent odd-numbered systems. Part 2 takes the even ones. Each device skips its already completed screens after partitioning. The file stays in memory until closed or reloaded. It never changes your bookmarks or grants AI consent. Numerical results stay in the local Log. Coordinate parts manually since this mode has no shared leases or leaderboard credit.

**Check team results.** Under **Team survey → Share and check results**, choose **Download part report**. The file reveals the full target list, team size, part number and which assigned systems are in your Log. Listener recalculates the size and starlight screen from the bundled catalog for those systems. The file excludes pilot details, AI reviews, private notes and TESS measurements.

With the same plan and team size loaded, select all reports together, including your own. Each check starts fresh. Listener verifies each assignment and catalog value locally, counts overlapping systems once and rejects the whole selection on a mismatch. You can download matching planets or a new plan for missing systems. This leaves the Log and bookmarks untouched. Agreement reproduces a catalog calculation and cannot establish who did the work, independent observations or the presence of life.

**Coverage by part** shows how many unique systems the selected reports cover in each assignment. Matching planets are counted separately by published and estimated radius. Download an unfinished part to send only its remaining targets to a helper. This creates a separate plan. To contribute results to the original survey, reopen the original plan on the device that completed the work, select the original team size and part number, and download that part report.

Open **Combined team screens** to inspect each reproduced planet and center its host on the map. **Download combined team run** exports the checked systems once each, including nonmatches and incomplete measurements. **Download team follow-up plan** lists only systems with at least one match, including estimated radii. Both files open in **Team survey**. Neither includes pilot names, private reviews or unfinished targets. Opening a file leaves the local Log unchanged and waits for you to start a scan.

**Review bookmarked planets with AI.** In **AI setup**, select **Only bookmarked planet matches** to review previously screened catalog matches. The selection stays fixed even if bookmarks change in another tab. Toggle the filter off and on to refresh it. ChatGPT sign-in keeps the pending selection in this tab for up to ten minutes. Check the estimate and approve a batch separately. When the selection runs out, reviews stop. Reloading or starting another survey clears the filter.

**Build your own planet survey.** Tap a star to queue research. Drag to rotate or pinch to zoom, even when starting directly on a star. Navigation leaves the research queue unchanged. On touchscreens, switch on **Bookmark mode** below the recenter button and tap stars to add or remove them. Tap **Done** to return to scanning. You can also Shift-click stars in the cloud or use the bookmark buttons in **Star catalog** to save targets without launching probes. An amber outline marks a bookmark. Choose **Saved planets** and **Auto scan** to screen the remaining systems in scientific priority order. A run uses the list at launch. Changes during a run apply next time. Completed screens and radio targets are skipped. Bookmarks stay in this browser, and AI reviews require separate opt-in.

Choose **Nearby** to screen planet systems outward from Sol, or select **Search nearby** on a star after its scan finishes. Set a center and a radius of 5 to 80 light-years. The count includes already screened planet systems in that sphere. Distances use the three-dimensional catalog positions before map compression, so two stars that look close together may be far apart. Radio targets are excluded from this queue. All probes still launch from Sol. The catalog is a sample, and completing a region only covers this screen on its listed targets.

**Nearest first** starts at the center and works outward. Choose **Catalog priority** to screen promising systems inside the same sphere first. Matches with published radii come before estimated matches, followed by the remaining eligible systems. Map highlights, **Screen next** and **Auto scan** follow the selected order. Changing the order clears the option to include AI in the next run. You can save the order with your scan preset.

Open **Compare scan orders** in **Nearby** to compare the same scan limit across four launch orders. **Most screenable planets** starts with systems containing the most planets with both a radius and an incident starlight value. Catalog priority breaks ties. The preview counts planets within the eligible systems and separates matches by published or estimated radius. It skips finished and queued systems. Selecting an order clears AI inclusion and leaves the probes idle until you start a scan. The counts describe catalog coverage and cannot predict life.

Open **Catalog forecast** below **Scan limit** to preview Planets, Saved planets, Nearby, Matches or Team survey. It counts planets with usable radius and starlight measurements, incomplete records and matches by radius source. It uses the same target order and limit as the probes. A timer, a stop goal or work in another tab can shorten the run.

Choose **Download forecast targets** to save the planned systems before launch. If a run stops early, wait for assigned probes to finish, then open **Unfinished forecast targets** on the star map. The list keeps the original launch limit and excludes systems already screened in your Log, even if you change the next scan settings.

For reload recovery, choose **Keep forecast through reload** before launching or **Keep unfinished targets through reload** after stopping. This saves one list of system names and its format version in this tab’s session storage. It leaves your bookmarks, Log and AI settings alone. Use a download if you need the list after closing the tab.

Open **Saved forecast** after reloading. Listener checks the saved names against this release and skips systems already in your Log. Choose **Plan remaining saved targets**, review the current limits and press **Auto scan** when ready. Reloading never starts probes or enables AI. **Forget saved forecast** removes the tab’s copy and keeps your research results.

**Plan unfinished targets** opens that selection in Team survey with one part. If a team plan is already open, the replacement button changes that plan in this tab. Use **Download unfinished targets** to keep the original team assignment in place. Both downloads contain only the format version and system names in catalog priority order. Review the time limit, scan limit and stop goal before choosing **Auto scan**. Preparing or downloading targets launches no probes and grants no AI access.

When you set a published radius match goal, Listener shows where the goal falls in the current order. If the scan limit stops short, **Raise scan limit** selects the smallest available limit that reaches that system. This clears AI inclusion and leaves the probes idle. A system counts once toward the goal even if multiple planets match.

During an autonomous catalog scan, live totals count each finished system once alongside the original launch forecast. Open **Full catalog run** after the probes finish to inspect the results. Changing the next scan's settings leaves the previous forecast intact until you launch again.

Open **Compare search radii** in **Nearby** to see how many eligible systems remain at each radius. The preview skips completed screens and this tab’s queued targets. It counts each matching system once, giving published radii precedence over estimates. Set **Scan limit** to see the smallest available radius with enough targets. Choosing a radius leaves the scan limit unchanged, clears AI inclusion for the run and launches nothing. Another tab may claim work before launch.

Choose **Priority by 10 ly band** to combine proximity and catalog priority. For a 30 light-year search, probes launch toward the highest-ranked systems within 10 light-years of the center first, then work through the 10–20 and 20–30 light-year bands in turn. The outer edge of each band belongs to that band. The sweep skips screened systems and stops at the selected radius, even if the final band is narrower. With multiple probes, flights can overlap across bands.

In **Nearby**, choose **Published matches** to require a planet with a published radius up to 1.8 Earth radii and 0.25–1.75 times Earth’s incident starlight. **All matches** also accepts estimated radii. These are criteria for follow-up, and the probability of life is unknown. When the selection has no remaining targets, **Expand** previews the smallest available radius containing the next unscreened system within 80 light-years. Expansion changes the selection only. Start a new scan explicitly and opt in again to include automatic AI reviews.

Choose **Create team plan** in **Nearby** to divide a region among pilots or in **Matches** to divide matching systems across the entire catalog. Matches uses published radii by default. Check **Include estimated radii** to add provisional targets. The map layer shows both groups regardless of this setting.

The plan freezes the current selection in catalog priority order, including previously screened systems so each pilot gets a consistent assignment. Each pilot skips their own completed work after splitting the list. Creating a plan launches no probes and clears automatic AI consent. Choose **Download team plan** to share just the system names and format version. The selected region can be inferred from those names. Changing filters leaves the plan intact until you choose **Replace team plan**.

Tabs on the same site, network and browser profile share a private Log. In browsers with Web Locks, manual and autonomous planet and TESS scans share a claim per system. Selecting a busy star tells you another tab is scanning it. Autonomous scans skip busy systems and try the next target without counting the skip against the scan limit. Each tab can review its own distinct results if you opt in, using the shared daily allocation. A later run can retry unfinished systems.

Concurrent scans with Web Locks merge results and keep earlier radio windows. If two tabs request a review of the same system or radio window, the second waits and skips its request once the first review is saved. An interrupted or unsaved review can still consume tokens and leave the target eligible for another request. Local and public network logs stay separate. If saving fails, download the private log from the affected tab before closing it.

Choose **Matches** in the star cloud to highlight and automatically screen only unvisited systems that pass the size and starlight criteria. Six planets in three systems have matching published radii in this snapshot. **Include estimated radii** adds 18 planets across 13 more systems. These estimates need confirmation. The counts describe the bundled catalog and provide no probability of life.

Before **Auto scan**, narrow the planet radius and starlight limits under **Matches**. A single planet must satisfy both limits. **Inspect qualifying planets** shows its measurements and centers its star without launching. The queue, highlighted suggestions, AI estimates and team plans follow this selection. Each selected system gets one full catalog screen covering all its planets with the original criteria. Changing either limit clears automatic AI consent. Scan presets remember the limits. The optional map diamonds still show the full catalog screen.

Turn on **Map layers → Planet matches** or **Matches → Show planet matches on map** to see the full set, including screened systems. Solid diamonds mark systems with at least one matching published radius. Dashed diamonds mark systems whose matches rely on estimated radii. The map layer leaves launch filters unchanged. **Center on** in Map layers focuses the next unscreened match without starting a scan. Completed targets retain their teal markers.

Open **Scan preset** to save one autonomous setup per network in this browser. You can reuse a search center and radius, a radio campaign and system, filters, speed, stop conditions and scan and time limits. **Load scan settings** turns off automatic AI reviews in this tab. Check the settings and select **Auto scan** to launch. The preset excludes AI settings, credentials and observations. Saved planets uses your current bookmarks. For Team survey, reopen the plan file. **Forget scan settings** removes the preset and leaves the Log intact.

When you leave the local app to sign in with ChatGPT, Listener keeps the current scan settings, automatic review filter, review count limit and run token budget in this tab. Returning within ten minutes restores the controls even if you need to retry. A selected radio system or nearby search center stays selected while AI setup shows the connection result. Your saved preset stays untouched. No scans or reviews start. A selected batch of saved reviews takes precedence.

For **Team survey**, choose **Keep team assignment during sign-in** to resume your part without reopening the file. This is off by default. The option appears with a loaded plan when you have no narrower review selection. The tab stores the full list of system names, team size, part number and settings so that completed systems keep their original places in the assignment. Listener validates the plan on return, skips systems already in your Log and waits for you to start. Cancelling sign-in or returning after ten minutes discards the assignment. A saved registration error lets you retry with the restored plan. Select the option again before retrying.

**Verify registry** also restores flagged measurements from a file, Investigations or alerts. Listener stores these in the tab's session storage for the redirect and removes the entry when the app reopens. It excludes quiet windows, pilot names, credentials and AI consent. The restored selection is checked against current network results and pilot eligibility before launch. If the tab closes or the return expires, reopen your registry or select the flags again.

Choose **TESS** under **Autonomous scan targets** to measure known transits in three sectors per system. A previous catalog screen does not count as a transit measurement. Listener keeps that report and its private AI review under **Previous observations**. Once a system has a transit measurement, later TESS runs skip it.

Turn on **Map layers → TESS transit coverage** or **Show TESS coverage on map** in the TESS scan controls. A white dip above a star marks an available light curve. A teal dip means your local Log contains a transit measurement. The symbols show progress only. Use **Center on** to inspect a system without starting a scan or enabling AI.

Enable **Rapid catalog scans** before **Auto scan** to shorten the minimum flight time from 1.15 seconds to 0.28 seconds. Probes still arc from Sol and complete the same catalog checks. Manual launches, radio work and TESS measurements keep their usual timing. Changing speed clears the automatic AI checkbox. Opting in again can use your token allocation sooner.

Choose **Pause auto** to hold new automatic launches while assigned probes finish. **Resume auto** keeps the same targets, progress and remaining scan count. The original time limit still applies while paused. If reviews are enabled, **Pause auto + stop AI** also cancels pending reviews in this tab. Sent requests may still use tokens. Resuming runs numerical checks only. Stop the run and opt in again to use AI.

Select **Fit probe routes** beside the zoom controls to see Sol and the full star catalog together during a survey. The camera leaves space for the normal scan panel and holds a steady scale as probes launch. Rotate or resize the view without losing the overview. Selecting a star or zooming manually exits this view. Select Sol to restore the home camera. These controls leave the survey and AI settings unchanged.

Probes accelerate along the displayed arc from Sol. Radio probes launch once the network confirms an assignment. If another pilot gets the window first, no flight appears for that attempt. If a star lines up with Sol on screen, the route bends into a small loop so the flight stays visible. The animation illustrates research activity. Its speed and duration do not represent interstellar travel times.

Probes slow down on approach. If research is still running when a probe arrives, its engine trail fades into a ring around the star. Separate rings show simultaneous assignments. If rotating or zooming brings two stars into alignment, overlapping flights separate into distinct arcs and rings. Each ring and dotted arc disappears when its assignment ends.

When several destinations overlap on the map at launch, probes take separate arcs out of Sol. Each flight keeps its side of the route as you rotate or zoom, even when a neighboring probe finishes. The arcs illustrate active research assignments.

During automatic planet screening, enable **Stop on first match with a published radius** and choose a goal of 1, 2 or 3 matching systems. Each system counts once, even if multiple planets qualify. Estimated radii alone never count toward the goal. New launches stop when the goal is met. Already assigned probes finish their work, so the shortlist can be longer. Scan and time limits can end a run earlier. Listener warns when the selected region or list has too few remaining matches. A scan preset saves the goal, and each run starts its count at zero. Changing the goal clears the automatic AI checkbox.

Use **Inspect a system** to focus the map on a match without launching another probe. The list ranks systems with published matches first and resets on the next run or reload.

Choose **Download this run’s matches** after the probes finish, or **Log → Download planet matches** for your entire history. The JSON includes host names, radius sources, orbital periods, starlight, distances and screening thresholds. It reveals which matching systems you visited. AI reviews, notes and pilot details stay out of this export.

Open **Full catalog run** after an automatic planet survey finishes and before starting another run. The planet list separates matches with published and estimated radii, planets outside the thresholds and planets missing a usable radius or flux. Select a planet to compare each measurement against the screen. **Center on** locates its host on the map without starting a scan or AI review.

Open **Compare planet cutoffs** in a completed catalog run, combined team screens or the Log to see which matches survive narrower limits. Start with a maximum radius of 1.5 Earth radii and 0.5–1.5 times Earth’s incident starlight. In the full snapshot this retains 12 of 24 matches across 10 systems. Requiring published radii leaves TRAPPIST-1 d and e. The comparison shows how the choice of limits affects the shortlist. It cannot estimate the probability of life or account for measurement uncertainty. Select a planet to center its host. **Download filtered planet plan** saves the retained systems once each in catalog priority order. It omits the temporary cutoffs and private records. Team survey always applies the original screen to all planets at each selected system.

**Download full catalog run** shares the completed systems, screening criteria and all their catalog measurements, including nonmatches. It excludes manual launches, private notes, AI reviews and pilot data. Radio and TESS-only runs use separate methods. Open the JSON under **Team survey** to reproduce each value against the bundled catalog and load those systems as targets. This check does not establish who did the work or whether the sample was unbiased. Loading a run grants no credit, adds no Log entries and starts no scans.

After a survey, select **AI setup → Only planet matches from this run** to limit saved reviews and the follow-up plan in AI setup to unreviewed catalog matches from that run. Team survey also applies your assignment. This resets the maximum to one and disables automatic reviews while selected. Earlier scans stay in the Log. A new run or reload clears the selection.

When you continue with ChatGPT locally with this filter or the default Team survey settings, Listener saves the filtered system names and timestamp in this tab's session storage. If you select one specific system in that list, only that name carries over. A successful return within ten minutes restores the filter once and skips systems already reviewed. The team assignment itself stays behind unless you opt in to keeping it. Reviews still require your approval. Download the filtered plan first if you may need longer, switch tabs, cancel sign-in or have browser storage disabled.

To follow up locally, choose **Download follow-up plan** in the Log or hosted ChatGPT setup. This exports just the plan version and names of catalog matches awaiting AI review, including estimated radii. It skips TESS, radio and already reviewed records. Open the file in the same release under **Team survey**, leave team size at 1 and press **Auto scan** to repeat missing catalog screens. Importing starts no scans and grants no AI consent. Under **AI setup → Review completed scans**, check the target list before opting in. While Team survey is selected, saved reviews are limited to catalog matches assigned to your part, including earlier screens of those same systems. When your part runs out, the review list stays empty. Switch scan targets to Planets to restore the full Log for review.

Set **Scan limit** in the star cloud before starting **Auto scan**. The default, **All available**, continues until you stop or eligible work runs out. A number caps automatic scans for this run across all parallel probes. Each planet or TESS system counts once, and each radio window counts once. If another pilot takes an assignment, the scheduler looks for a replacement. Manual scans are separate. The limit does not enable AI reviews or change your daily token allocation.

To check the budget before opting in, choose a scan mode and limit in the star cloud, then open **AI setup → Plan automatic reviews**. Adjust your daily estimate, share, target filter, review count or run budget to see which estimates fit. Planning makes no model requests or research claims. Check the limits after signing in. An ordinary reload clears the run settings. To use the plan, choose **Enable automatic reviews**, then check **Include enabled AI reviews** before starting the scan.

After enabling reviews and checking **Include enabled AI reviews**, optionally set **AI review limit**. For example, scan 25 systems with three probes and limit the run to two AI reviews. The first two eligible results to finish get reviewed in sequence, subject to your remaining daily allocation. All probes share this limit. The default uses only the daily allocation. The run summary shows completed reviews and their reported tokens. Use **Stop AI and keep scanning** to turn off reviews while research continues. Interrupted requests can still consume provider resources and retain a local reserve. Manual scans are outside the run limit and still require enabled reviews. Each new auto run requires fresh consent.

Use **Run token budget** to give one automatic survey a smaller share of today's allowance. For example, with 20,000 tokens left today, choosing 5,000 lets all probes together request reviews within that estimate. Listener checks both balances before each request. If the next reserve will not fit, automatic reviews for this run stop. The summary reports any overrun. Actual usage can exceed a reserve, so this is not a provider spending cap. Unused tokens remain available for other work. Manual reviews still use the daily allowance.

When a preview exceeds a limit, the planner shows the cumulative estimate through the first review that does not fit. It lists the shortfall against today's remaining allocation and any run or batch budget separately. Both limits cover the same tokens, so do not add the shortfalls together. Reducing the review count leaves the numerical scan limit unchanged. Previewing the amounts never reserves tokens or changes your daily share.

When only some estimated reviews fit, **Limit AI to … reviews** sets a count using the largest prompts first, up to 100 reviews. It leaves your scan count, daily share and run token budget unchanged. This option requires estimates for every candidate and is unavailable for first passes on radio data or live Watch runs. The count stays fixed until you change it. Check the estimate again after changing the selection or budget. Planning never starts a scan or grants AI permission.

Run and saved batch summaries separate provider-reported usage from tokens reserved for that work. An interrupted review can leave tokens reserved when no usage receipt arrives. A usage receipt replaces that request’s reserve. A confirmed local rejection releases it. Check **AI setup** for the daily total across all tabs.

Open **AI setup → Today's AI budgets across tabs** to compare available, reported and reserved tokens for each provider on this site in this browser. **Stop all AI reviews across tabs** revokes current approvals while keeping daily settings and usage receipts. Numerical probes continue. Requests already sent may still use tokens. If a provider's stop request cannot be confirmed, check its other tabs. The public beta and local app have separate controls.

If two tabs request a review of the same result, the second waits for the first to finish. Stopping reviews or changing the provider's allocation cancels that wait without reserving tokens or changing the saved observation.

If ChatGPT reports a review conflict, times out or closes its response early, Listener keeps the current sign-in and stops the AI batch. Check usage before retrying. The local server allows 55 seconds for a review so the browser can display the reason before its own timeout. If the session itself ends or another account replaces it, reconnect in **AI setup**.

Before launch, the catalog estimate applies the scan limit, target filter and review limit. It adds the largest eligible reserves first because parallel probes can finish in any order. This calculation does not change launch priority or spend tokens. For pending TESS targets, select **Estimate TESS reviews** in **Plan automatic reviews** to measure the bundled light curves locally and include those prompts in the total. Open **Preview automatic review prompts** to inspect the exact catalog or TESS prompt and token estimate for any eligible system. The selector changes only the preview. It lists candidates before the review count cap because parallel probes can finish out of order. TESS prompts stay in memory until you reload. It leaves your Log, budget and AI approval unchanged. Probes repeat the measurements at launch.

For radio scans, **Plan automatic reviews** and **Include enabled AI reviews** estimate eligible cadence repeat checks using the latest network results. Choose **Estimate HIP repeats** to download the listed HIP 35136 windows, measure timing locally and verify the results against network records. Cancelling or failing a check discards the new batch of estimates. The preview makes no claims or model requests and leaves your Log unchanged.

Open **Preview repeat review prompts** to inspect a window’s proposed AI request and token reserve. Changing the preview window leaves the scan order and review filters unchanged. Only eligible repeats with estimates appear. A changed HIP measurement requires a new timing check. First passes have no measurement to preview. Probes repeat the analysis at launch, so availability and final measurements can change.

Expand the eligible reserves list to see each candidate before the scan and review limits apply. The total uses the largest prompts first and excludes windows already reviewed in your private Log. First passes and future Watch flags depend on new measurements. They share the same limits. Listener recomputes each measurement locally and checks the actual prompt against the remaining allocation before sending.

Use **AI review targets** to spend the allocation selectively while scanning the full queue. **Radio flags only** sends only validated threshold crossings, including flagged repeats. **Published matches** requires a catalog size and starlight match with a published radius. **All planet matches** includes estimated radii too. The filter applies to this automatic run. Results outside the filter still count as scans and never reserve tokens. The summary counts those exclusions separately. Changing the scan mode or radio campaign clears the run’s AI consent.

In **Verify + radio**, choose **New radio flags only** to use AI only for threshold crossings from your validated first passes in this run. Probes still repeat other pilots’ flagged measurements and earn verification points. Those repeats and quiet first passes use no review tokens. New flags require further investigation and may be interference.

**Flags without close matches** uses archived comparisons to limit AI requests. For HIP 35136, the flagged peak must be on the measured grid and neither HIP 28267 pointing may pass at that frequency in any of the four band placements. For six-pointing cadence windows, at least one retained hit must have no match within ±10 Hz in the other sequences’ control pointings. The whole eligible window goes to the model. Larger frequency tolerances can still reveal matches. This option skips flags without comparison data and reports them separately. It leaves numerical scans, verification, alerts and credit unchanged. An unmatched hit can still be interference.

Optionally set **Time limit** to run for 1 to 120 minutes. The default is **No timer**. New launches stop at the first limit reached. Already assigned numerical scans can finish. When the timer expires, queued automatic AI reviews are skipped and Listener cancels any active automatic review. A provider may still process a request already sent, so its token reserve stays in place. Time spent with the tab in the background counts toward the limit.

After an automatic radio run, the star map shows points from that run, your lifetime game rank and the points needed for the next rank. Expand **Mission patches from this run** to inspect the window behind each award. The score and registry wait for network history to match your pilot, window, probe, points and measurement for every receipt. **This run** AI review filters also exclude unmatched receipts.

Expand **Flagged windows** on the map to inspect flagged windows from that run, including repeats and probes that finished after a stop. Windows without close archive matches appear first. Choose **Download this run’s radio registry** to save all accepted windows, including quiet results and the network’s repeat counts. The file works with the Radio registry verifier. It reveals your selected windows and excludes pilot details and AI reviews. Download before starting another run or reloading the page.

To ask another pilot to check your new flags, expand **First repeat plan** after the run. Choose an archive comparison filter and select **Download first repeat plan**. This exports only flagged first passes from your run with no completed repeat or active probe in the latest network update. The list updates as other pilots claim and finish work. A released reservation can make a window available again.

Share the file with a different pilot on the same network. They can open it in **Verify registry** or use `VERIFY_REGISTRY` with `VERIFY=1` on a CPU worker. Downloading the file makes no reservation and sends no messages. Each file is a snapshot.

Select **Prioritize flags without close matches** to change which repeat launches first while keeping all eligible windows. The first group contains cadence hits without a control match within ±100 Hz. Other flags without close matches come next, followed by flags with matches and then those without usable comparisons. Within each group, windows with fewer checks go first, then older flags. Parallel browser probes still spread across stars. For CPU workers, set `CONTROL_PRIORITY=1` with `VERIFY=1` or `VERIFY=priority` and leave `VERIFY_WINDOW` unset. This order helps schedule follow-up work. It cannot estimate the probability of life.

With control priority enabled, `node worker.mjs --plan` lists repeat windows in proposed order under `controlForecast`. The reasons are `no-control-100`, `unmatched`, `matched` and `unknown`, in that order. Each repeat in `firstWave` also shows its `controlReason`. The forecast respects the window limit. Check `withinBudget` separately if you set an observation byte budget. Other pilots can change availability before launch.

Select **First repeats only** in Verify, Verify registry, Watch flags or Verify + radio, or set `FIRST_REPEAT_ONLY=1` with `VERIFY=1` on a CPU worker to skip windows with any active or completed repeat. The server checks again as it reserves each window. If two pilots request the first repeat at once, only one can claim it. An abandoned lease becomes eligible again after release or expiry. Ordinary verification still allows up to three independent repeats. Rechecking the same recording cannot establish a signal’s origin.

In **Watch flags**, combine this with **New flags only** to wait for newly measured windows that nobody else is checking. **Verify + radio** still sends idle probes on first passes. Changing the repeat setting clears the run’s AI selection. A preset restores the filter without starting a scan. If the network lacks support, the browser disables this option. A restored or running exclusive scan stays blocked until support returns or you explicitly uncheck the filter. Restart the scan when ready.

Use **Watch flags → First-pass team** to follow flags originally measured by one team. The list includes teams credited in network history and your own team if you have one. A later repeat by a member of that team cannot add another team's window. The filter works with **New flags only** and **First repeats only**. Changing teams clears AI inclusion for the run and leaves your membership alone. A saved preset keeps the team code even if its flags are temporarily unavailable.

On a CPU worker, combine `FIRST_REPEAT_ONLY=1` with `VERIFY=priority` to check flags awaiting their first repeat and fill spare slots with first passes. Use `VERIFY=1` for repeats alone. Both modes check server support before creating a guest or joining a team. The read-only `--plan` preview checks support and shows the filtered first wave. If support disappears during polling, the worker stops issuing claims.

After a competing pilot takes a window, the worker verifies the new assignment against network history before moving to another eligible flag. Exclusive workers pause for one second after every three confirmed conflicts if more flags remain. A single `VERIFY_WINDOW` never redirects. Set `FIRST_REPEAT_ONLY=0` to resume ordinary verification.

For **Radio** or **Verify + radio**, enable **Stop on first new radio flag** to stop launching probes as soon as the server validates a new first-pass threshold crossing in your run. Already assigned probes finish, including any reviews you enabled. Repeating an existing flag does not trigger the stop. Open the numbered evidence link to inspect the first flag before starting another run. A threshold crossing can be interference.

Select **Only stop on flags without close matches** to keep scanning past recurring peaks and incomplete comparisons. A HIP 35136 peak must have comparisons and no passes in either earlier HIP 28267 pointing. A cadence window needs at least one retained hit with no other control match within ±10 Hz. This stop rule works without AI and leaves review settings and scientific records unchanged. Missing recurrence does not rule out interference.

For a stricter stop, also select **Only stop on cadence hits clear within ±100 Hz** or set `STOP_ON_FLAG=no-control-100` on a CPU worker. Only a validated first pass with at least one retained hit lacking a control match within ±100 Hz in the other sequences can stop launches. HIP observations, repeat checks and earlier flags still count. The usual ±10 Hz archive label remains unchanged. A scan preset remembers this setting. Loading it leaves AI off and waits for you to start.

When a new radio flag appears, **Inspect** opens its evidence without reserving a window. Use **Next flag** to browse the alerts. With the queue idle, **Repeat** sends one probe to the numbered window and skips AI review even if reviews are enabled. If the slot is taken, Listener refreshes the map without switching to another window. On the public beta, the result is public.

Choose **Plan these alerts** to prepare a fleet for the current alerts only. This replaces the current registry selection and clears the campaign, system and repeat filters. It keeps the scan and time limits and unchecks AI for the run. Older flags and later alerts stay outside this selection. Open **Eligible windows** to check the list, narrow it by system or comparison, then choose **Auto scan**. Probes skip windows that fill up without switching to unrelated work.

When only some alerts have a cadence hit without a control match within ±100 Hz in other sequences, **Plan ±100 Hz subset** selects just those windows. The remaining alerts stay available. This comparison cannot rule out interference. While all three pilot probes are busy, you can still inspect alerts and prepare plans. One-off repeats become available again after a network update shows a free slot.

Open **Eligible windows** in any repeat mode to see the current order and each window's control comparison. For a small follow-up batch, set a scan limit below the number of eligible windows and choose **Download first 2 windows** (the number follows your limit). **Download repeat plan** includes every listed window regardless of the limit. Parallel probes may visit different stars first, and downloading reserves no work.

Both files contain a snapshot of the selected measurements sorted by window number, with no pilot names, AI reviews or credentials. Load the file in **Verify registry** or set `VERIFY_REGISTRY` to the file path with `VERIFY=1` on a CPU worker. Each pilot's eligibility is checked again at launch.

Choose **Verify** in the Auto scan menu to redirect available probes to other pilots’ flagged radio windows. The number indicates eligible windows, excluding your submissions, your active reservations and windows with all check slots taken. The server rechecks each assignment. A successful repeat earns 25 points and checks the calculation on the same data. It cannot establish an independent observation or a discovery. No external announcement is triggered.

To concentrate probes at one star, choose **Radio system** in any radio mode or **Plan radio scan** on a selected radio star. Planning centers the map and leaves launches and AI reviews off until you opt in. The shortcut suggests Radio for free windows, Verify for available checks, or Watch when both are exhausted. **Verify + radio** restricts both kinds of work to the selected system. Changing the campaign resets the system selector to all systems in that campaign. Manual map launches remain independent.

Automatic radio runs stay with the pilot who started them. If a network refresh shows a different pilot or a signed-out session, Listener stops new launches and turns off AI reviews in that tab. Completed measurements stay in the Log. Check your pilot and opt in again before starting another AI-assisted run. Requests already sent may still consume tokens.

Choose **Watch flags** to keep probes available for new verification requests even when the queue is empty. Select a radio campaign and a time limit (15 minutes by default, 1–120 minutes available), then press **Auto scan**. This mode only repeats eligible flagged windows. An idle watch uses the existing network refresh about every 18 seconds while the tab is visible. It makes no reservations and spends no AI tokens while waiting. Hidden time counts toward the timer. New launches stop on loss of connectivity, a pilot change, the scan or time limit, or **Stop auto**. Reviews require separate opt-in.

Select **New flags only** to skip every window already measured in the latest network update when you press **Auto scan**. A later repeat of an old flag stays excluded, even if another pilot releases the window. A new flag at the same star can still launch a probe. Pausing preserves the starting list. Each new watch takes a fresh snapshot. Scan presets save only the preference. Changing it clears AI consent for the run.

To scan several radio stars together, tap them in **Bookmark mode**, Shift-click them in the cloud or bookmark them in **Star catalog**. In a radio scan mode, choose **Radio system → Bookmarked systems**. First passes, repeat checks and Watch use only bookmarked stars in the selected campaign. A run keeps the list it started with. Edits apply to the next run. An empty selection disables launch. Saving a preset remembers the filter and uses your current bookmarks when loaded.

**Share radio targets with other pilots.** Under **Bookmarked systems**, expand **Send targets to a CPU worker** and choose **Download radio targets**. The same JSON file works in another browser. Choose **Radio system → Radio targets file** and open it to preview the stars in your selected campaign. Each pilot chooses their own verification mode, limits and AI consent. The network still allocates individual windows. Opening a file leaves bookmarks and completed research untouched. A missing or invalid file blocks launch. Reopen the file after loading a preset.

In the local app, **Keep radio targets during sign-in** lets you return from ChatGPT without reopening the file. This option starts off and appears when no narrower review selection takes precedence. If checked, the tab saves the validated list of system names across all campaigns in session storage. A successful return within ten minutes restores the list and applies the campaign filter again. Listener removes the temporary entry when it reads it. The filename, credentials and AI approval stay out of the entry. Check the targets before starting Auto scan. If you leave this unchecked, reopen the file after sign-in.

Before starting an autonomous radio scan, expand **First launches** to see the planned systems and tasks. The preview uses your probe count, available pilot slots, scan limit, selected campaign and system. **Verify + radio** fills slots with eligible checks first. The map highlights up to five candidate systems. Previewing reserves no windows and sends no model requests. Other pilots may claim work before you start. If all three pilot slots are occupied, starting a scan queues it until a slot opens.

With **All campaign systems** selected, open **Compare systems** to see each star's measured windows, flagged windows, windows repeated by another pilot and active probes. First passes and repeat checks show work available to your pilot under the current filters before the scan limit. Systems with more eligible repeat checks appear first. Selecting a row centers the star and restricts the next run to that system. It clears the option to include AI and launches nothing. A repeat uses the same archived data and adds no new sky coverage.

In **Verify**, **Watch flags** or **Verify + radio**, use **Repeat checks** to choose an archive comparison category from Investigations. Filtered probes request specific windows so they cannot switch to a different category at the same star. Verify and Watch highlight up to five eligible systems. Watch waits when no windows match. Verify + radio still launches new first passes in the selected campaign. The repeat filter works without AI and leaves first-pass results and scoring unchanged.

Choose **No control within ±100 Hz** to focus on cadence windows with at least one retained hit that has no matching control within that range in other sequences. Only windows #263 and #289 pass across the current 144 cadence windows. HIP pointings are excluded. Interference is still possible. This selection leaves the standard ±10 Hz classification unchanged.

In **Network → Investigations**, select this option under **Archive comparison** to inspect each qualifying frequency, its drift, signal-to-noise ratio and control matches within ±600 Hz. A qualifying hit can differ from the window’s main peak. **Center on** locates the star without starting a scan. Downloads and repeat plans keep the entire observation window so the calculation can be reproduced.

Use this option under **Repeat checks** to narrow repeat scans, or under **AI review targets** alone to keep numerical scans running across the full selection and limit model use. CPU workers can set `VERIFY_FILTER=no-control-100` with `VERIFY=1` or `VERIFY=priority`.

The browser checks the selected category again using the downloaded observation. If a flag no longer matches, Listener releases that reservation and stops new launches. It sends no measurement or AI request for that window. Already assigned probes can finish. Check the refreshed network history before restarting.

Select **Auto scan** with Planets to screen unvisited catalog targets by priority, or choose Radio to submit available telescope windows to the selected network. Planet-only mode skips radio nodes so a local screen cannot publish a radio result. The fleet replenishes available probe slots until you stop, close the tab or exhaust eligible targets. **Stop auto** prevents new launches and allows ongoing numerical work to finish. Automatic scans use no model unless you separately enable AI and check Include enabled AI reviews. Curved, dotted flights start at Sol and disappear after research.

**Verify + radio** sends available probes to verification work first and fills remaining slots with new radio windows. When another pilot takes the last assignment at a star, the fleet refreshes and tries another target. Repeated misses or a network failure pause scheduling. New eligible flags appear on the map panel after a network refresh. Selecting Verify from an alert only changes the menu. Start Auto scan to send probes.

The home screen is centered on the Sun. Click a star to enqueue research, or use **Screen next 3** to sweep the current priorities. The map preserves direction under rotation, with log-compressed stellar distances, enlarged solar orbits and symbolic probes. Dotted routes appear only for active research. Teal stars have results. Select Sol or use Return to the Sun to recenter. Nothing is transmitted into space. The Log stores the latest result per system locally. Shared radio submissions remain in Network.

Catalog research screens 253 planetary systems using the [NASA composite parameter snapshot](https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=select+pl_name,pl_insol,pl_rade,pl_radelim,pl_insollim,pl_orbper,pl_rade_reflink+from+pscomppars+where+sy_dist%3C25&format=json) in planets.json joined by planet name. The exploratory screen uses radius up to 1.8 Earth radii and incident energy 0.25–1.75 times Earth's, excluding limits and missing values. The ranking in survey.tsx favors matches, values close to Earth, radii with literature references over calculated ones, multiple matching planets and nearby hosts. This is a scheduling heuristic, not a validated measure of habitability, signal detectability or life. Uncertainties are not propagated.

**AI setup** is off by default. Set your own daily token budget per provider. The share starts at 20%. A 25,000-token budget allocates 5,000 to Listener. Click Enable automatic reviews to have this tab interpret new results while you scan. Permission ends on stop, reload, local midnight, insufficient reserve or an error. A new day requires new consent. Separate evidence reviews require an explicit click. Remote evidence reviews share the same ledger. Local one-off Ollama reviews do not need an allocation.

If another tab is holding a review or budget lock, a waiting request leaves the queue at local midnight or when its ChatGPT session expires. Listener checks again when the tab wakes. Numerical scans can finish without waiting for the other tab. A review already sent before midnight can still report usage against the previous day's reserve. Your saved percentage carries over, and starting new automatic reviews requires fresh approval.

Automatic reviews stay disabled if the remaining allowance cannot cover even the instructions and output reserve. Each actual request also needs room for its measurement data. The budget panel shows reservations while requests are in progress. If reported usage exceeds the current allocation, the panel shows the difference and further reviews stop. Numerical scans can continue.

When a review estimate exceeds the daily allocation, the preview shows the minimum daily total that would cover it at your selected percentage. This includes today's reported usage and outstanding reservations, even after a budget reduction. For example, with 400 tokens reported, 100 reserved and a new estimate of 2,000, a 20% share would require a daily total of 12,500 tokens. Listener cannot check your ChatGPT balance. The calculation leaves your settings unchanged and grants no permission to spend. Run and batch limits still apply.

Listener reserves browser storage for the usage receipt before sending a request. If the reservation fails, no request is sent. If the receipt cannot be saved after a request, Listener keeps the estimated reserve and tries to clear that provider’s daily budget across tabs. The estimate can be lower than actual usage. Check other tabs, available browser storage and the provider’s usage records before setting a new budget. Numerical scans can continue.

In **AI setup**, choose **Stop [provider] reviews across tabs** to cancel budgeted reviews on this site in the same browser profile while keeping the daily amount, share and usage. This revokes existing approvals for the selected provider. Resuming requires fresh consent. Numerical scans continue. Requests already sent can still consume tokens.

Changing the amount or share also cancels that provider's budgeted reviews across tabs. To remove the allowance, stop reviews in this tab if active, then select **Clear [provider] budget across tabs**. Restoring the same amount requires fresh approval. Clearing a budget preserves today's reported usage and reservations. If an edit or stop request fails to save, Listener tries to remove the previous allowance. When browser storage is blocked completely, check and stop reviews in each tab.

If a budget edit fails to save, reviews for that provider pause in the affected tab. Check browser storage and edit the budget again. Other tabs and reloads still see the last saved preference. A usage record dated later than the device's current local day also pauses reviews to avoid granting a second allowance after a clock or time zone change. Numerical scans remain available.

Accounting applies only to this browser profile and origin. It cannot see the subscription balance, model-specific limits, usage elsewhere or monetary cost. Requests are serialized across tabs using Web Locks. Each reserves the UTF-8 byte length of the prompt plus 128 framing units and 400 output tokens, or 2,048 output tokens for ChatGPT. Usage reported by the provider replaces the estimate. Interrupted or unmetered calls retain their reserve for the day. The [ChatGPT preview](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) does not accept an output token limit. A request can exceed the estimate or incur charges even after stopping. Use provider-side controls for hard limits. Clearing site data removes the ledger. No keys are stored in it.

Choose one of the 17 radio nodes, including HIP 35136, for an automatic first-pass radio assignment, or open Missions for manual window selection. Register before deploying for a reusable account. Otherwise deploying creates a guest pilot on this server. Two browsers connected to one instance share the active queue, verification slots, public results and standings. Guest access requires the original cookie and ends on logout or after 30 days. Use Missions → Customize to switch between the six probes. Each hull remembers its own name, decal, paint and lighting on this device. The selected hull identifies subsequent map submissions. The ship log retains previous call signs. Visited systems and bookmarks are local.

In Missions choose a radio target and deploy. HIP 35136 offers 256 windows, each with 256 frequency bins and 273 timestamps. Each of the 16 other targets offers nine 100 MHz windows. The server assigns the next free primary window atomically when a map target is selected. Gray means unassigned, white active, teal complete and amber flagged. The server grants a 120-second exclusive first pass. Up to three additional accounts can repeat a flagged window. A repeat is a computational cross-check of the same data. Neither a repeat nor a high score independently confirms a celestial source. A fixed window limit applies, so this pilot campaign can run out of assignments.

Explore the resulting waterfall and download a row-major float32 little-endian slice. In HIP 35136 windows with multiple qualifying channels, use **Inspect channel** to compare their timing. The guide marks the selected frequency and its first longest stretch at or above 1.25 times the row median. In window 111, compare peak channel 28340 with intermittent channel 28327. This local comparison leaves the submitted peak, points and AI input unchanged.

Expand **Inspect power over time** under the waterfall to move through all 273 rows. Changing channels preserves the row so you can compare the same moment. **Download channel trace** saves raw power, the upper median of each 256-channel row, relative power and threshold status along with the campaign key and window checksum. Rows and channels start at zero. Window numbers start at one.

To verify a trace, also choose **Download samples** in the same window. Open **Research lab → Radio registry → Verify a channel trace** and select both files. The browser checks the archived window checksum and independently recalculates every row without uploading either file. You can also run `node verify-registry.mjs listener-channel-28327.json hip-110.f32` offline for displayed window 111. The samples filename uses the zero-based window ID. Agreement confirms the measurements only.

Network shows the public leaderboard, investigations, history and active probes. A pilot can hold up to three leases. The star cloud runs parallel radio analysis in Web Workers. Available slots are capped at three and reduced for devices with fewer logical cores. Set a lower count on the home map. Auto scan spreads probes across available stars first within each priority level. When fewer stars are available, probes can scan separate windows at the same star. Each probe follows its own dotted arc from Sol, which disappears when that task ends. Model reviews stay sequential. The server reprocesses each new result, caches reference values in memory and rejects mismatches. Scores are for validated matches. They cannot prove a person spent compute or prevent multiple identities.

The browser reuses up to three idle radio workers between measurements. Every window still has its own download, checksum verification and analysis. Cancelled or failed workers are discarded immediately. Idle workers close after ten seconds or when the tab is hidden. Reuse does not reserve a window or authorize a model request.

## Shared work

Network → Investigations lists threshold crossings validated by server recomputation. A different pilot can run a check directly there for 25 points. An ordinary first analysis earns 10. Checks repeat the same telescope data. No extraordinary discovery points or external announcements are issued automatically. Evidence panels link to machine-readable records at `/api/evidence/{id}`, using zero-based IDs and one-based window labels. The report includes measurement, method, source, public pilot attribution and replication count through its submissions.

In the local app, choose **Request an AI review → ChatGPT** on an evidence panel. If disconnected, **Open AI setup in a new tab** keeps the measurement open while you sign in. Return to the evidence and choose **Check ChatGPT connection** if the model list has not appeared. Check the prompt and token reserve before selecting **Send for review**. This one-off review does not require enabling automatic reviews.

Use **Archive comparison** with **Open to me** to find checks you can contribute to. **No close match** uses the same criteria as selective autonomous scans. Missing comparisons have their own category. Interference remains possible in all categories. **Download filtered registry** exports the visible windows and their repeat counts without pilot identities or AI reviews. Open the file in **Research lab → Radio registry** to reproduce those measurements. Filtering and exporting do not claim work or use tokens.

When two tabs start radio work as guests at the same time, browsers with Web Locks let the first tab establish a pilot before the second joins. Both tabs then use the same pilot cookie and share that pilot’s probe limit. Local and public networks coordinate separately.

Automatic radio scans count your pilot’s active reservations across tabs. If two slots are taken, the next tab can use one probe. If all three are busy, the run waits for the next network check with a free slot. Keep the tab visible to receive updates about every 18 seconds. The time limit keeps running, but waiting uses no AI tokens and consumes no scan slots. Another pilot’s reservations do not reduce your three-probe allowance.

Manual radio targets in the star cloud share those same three slots. With two slots already in use, a three-target batch runs one at a time. With all slots busy, targets wait for a network update. **Clear next** removes waiting targets. Switching away from a named pilot clears their pending radio targets. Planet screens can use available local probes while radio targets wait.

An anonymous manual batch stays with the guest who started it. If another tab takes the last slot during launch, Listener keeps the target queued only when the server explicitly declines the claim for lack of space and a fresh check confirms all three slots are occupied. One-off alert repeats and uncertain claim outcomes never trigger this retry.

When you register, sign in or sign out of a pilot account, Listener stops automatic radio work and revokes AI review permission. Other open tabs on the same site and network receive a signal through BroadcastChannel where supported. Each tab checks its own pilot identity with the server. Local planet scans can finish without AI. Sent reviews may still consume tokens, so their reservations remain. The pilot account and local ChatGPT connection are separate. Use **Disconnect ChatGPT** before handing the computer to someone else.

Use Network → Account to create or join a public group with a shared code. Group codes are case-insensitive, open to all and do not verify affiliations. Leaving or switching groups affects only future submissions. Filter the team and pilot boards by the last seven days, 30 days or all time.

## Check detector performance

Open Research lab → Calibration to plant synthetic carriers in local copies of real observations. Compare the standard detector with an experimental 91-sample screen, inspect a channel’s time history or download the trials as JSON. Run `node calibrate-radio.mjs` for the [full recovery benchmark](METHODS.md#calibration--injection-1). No account, AI, points or network submissions are involved.

Under **Check repeating channel spacing**, select a grid window and choose **Test window boundaries**. Listener checks two archived windows and measures the same channel in four comparison bands without injecting power. Try windows 3 and 75 to compare passing and failing scores. Download one result in the browser or run `node calibrate-radio.mjs --grid` for [all 64 positions](METHODS.md#changing-the-comparison-band). The CLI uses the verified HIP recording and downloads it if missing.

In **Research lab → Calibration → Compare three GBT pointings**, change frequency and band offset to compare HIP 35136 with HIP 28267 and its off-target observation. Download the [measurements and source metadata](METHODS.md#comparing-three-pointings) without a new telescope download. For a matching grid peak, optional AI reviews include the comparison counts and their limitations. These checks do not affect points.

## Compare a proposed radio detector

[Generate the five benchmark inputs](CONTRIBUTING.md#compare-radio-detectors) with Node 24 and compare your predictions against two reference detectors. Use **Research lab → Open research** to inspect a prediction file in your browser. The comparison separates synthetic injections and interference from a real observation of unknown origin. It uses no model tokens or pilot account.

After tuning, a reviewer can [generate a fresh offline trial](CONTRIBUTING.md#test-a-frozen-method-on-fresh-samples) and compare methods on the same 16 unlabeled inputs. The score separates recovered injections from interference flags. This works in the local ZIP without a telescope download.

In **Research lab → Archive**, select **Scan all nine bands** to check 144 radio windows across 16 stars automatically. Keep Archive open to pause and resume at the last complete band. The survey downloads about 12 MB, verifies each input and runs two cadence implementations locally. It uses no AI, public claims or points. The table shows how many retained hits have matches in other sequences’ control observations as you widen the frequency tolerance. Select a window for the evidence or download the completed comparison as JSON. Repeat the same survey offline with `node audit-cadence.mjs`.

After all nine bands finish, open **Verify a full comparison** and choose a shared `interference-all.json` file up to 1 MiB. Listener compares every retained window in order, including input hashes, hits and control counts. A mismatch leaves your survey unchanged. To run the check offline from the source or local app folder, use `node audit-cadence.mjs --verify interference-all.json`. A match reproduces the calculation using the same observations. Independent confirmation requires new evidence.

To check a single browser download, use `node audit-cadence.mjs --verify-single interference-263.json` for window 263 or `node audit-cadence.mjs --verify-single ideal-repeats-1626.json` for its simulated control test. Substitute your downloaded filename. Listener checks all 16 bundled observations in that band by digest and with two cadence algorithms, then compares the complete report. Success prints a JSON summary. A mismatch exits with code 1. This command accepts one report up to 1 MiB, uses no network and grants no points. Simulated rejections describe how the control filter behaves under ideal repeats.

## Split a calibration run across machines

Research lab → Calibration → Test detector → Does the start time matter? shows the 138 possible starts of a synthetic carrier lasting 136 samples. To reproduce the [full timing experiment](METHODS.md#arrival-time-sweep--onset-1) across the 256 HIP 35136 windows, run the same code revision on each machine with Node 24. The first run retrieves the public filterbank if `hip.fil` is absent. For offline work, place a verified copy of that file in each working directory first.

### Let machines take the next available task

On each trusted machine with access to the same writable results directory, run the same command. The example splits 256 windows into 32 tasks of eight windows each. Any number of workers can join. A faster machine can take more tasks as it finishes.

```sh
node timing-cluster.mjs fill 32 results
```

Each process reserves one task at a time, verifies its measurements against the published hashes and saves the result without replacing an existing file. To contribute at most four tasks, run `node timing-cluster.mjs fill 32 results 4`. Press Ctrl+C once to finish the current task and stop. For Lighthouse, use `pulse-fill` and `pulse-merge`.

Workers exit when no unclaimed tasks remain or they reach their limit. The JSON report shows what this worker completed and which ranks were reserved during its final check. After all workers exit, run `node timing-cluster.mjs status 32 results` and then `node timing-cluster.mjs merge 32 results`. Repeat the fill command to pick up unclaimed work. Existing invalid files and abandoned `.working` directories are preserved. After a crash use the recovery procedure below in a fresh directory.

Use a shared filesystem that supports exclusive directory and file creation. Separate cloud-synced copies can assign the same work twice. This mode uses local CPU time and the public recording only. It never starts cloud instances or sends model requests.

### Assign specific tasks without shared storage

For a four-machine job, assign each machine one command. The arguments are its one-based number, total number of machines and output directory.

```sh
node timing-cluster.mjs run 1 4 results
node timing-cluster.mjs run 2 4 results
node timing-cluster.mjs run 3 4 results
node timing-cluster.mjs run 4 4 results
```

Collect the four `onset-1-*-of-4.json` files in one directory named `results`, then run `node timing-cluster.mjs merge 4 results`. The merge prints JSON only after checking coverage, input version and the expected digest for the complete ordered experiment. A machine that stops before finishing can rerun its assignment. Existing files are never overwritten. Use a fresh directory if a previous file is incomplete. A single computer can use `run 1 1 results` followed by `merge 1 results`. Up to 256 machines can participate. In Docker use a writable mounted directory such as /state/results.

This is an unscored, offline calibration exercise for a trusted research group. It needs no pilot sessions, AI accounts or keys. It neither provisions machines nor sends results to the public network. Use the volunteer worker below for credited radio analysis.

### Recover interrupted cluster runs

Check the collected files without downloading telescope data. The status report lists missing and invalid machine numbers and counts the windows in verified files. Each window must match the published calculation even when a machine has recomputed its own file checksum.

```sh
node timing-cluster.mjs status 4 results
node timing-cluster.mjs recover 4 results repaired
node timing-cluster.mjs merge 4 repaired
```

Recovery requires at least one valid machine file and a new destination directory. It copies verified measurements, recomputes only the missing or invalid machine assignments locally and checks the complete experiment digest. It leaves the original files untouched. Place the verified recording in the working directory first for offline recovery. Use `pulse-status`, `pulse-recover` and `pulse-merge` for Lighthouse, with the original machine count. Matching hashes show reproducibility and cannot establish who performed the work.

## Distribute Lighthouse pulse checks

Use the portable ZIP or the source checkout with Node 24. In a private writable folder run the following commands, assigning the first two to different machines if available. Each machine needs the same verified HIP 35136 recording. The first run downloads about 72 MB if the file is absent.

```sh
node timing-cluster.mjs pulse-run 1 2 results
node timing-cluster.mjs pulse-run 2 2 results
```

Collect just the two `pulse-omission-1-*-of-2.json` files in one results folder. Run `node timing-cluster.mjs pulse-merge 2 results` to verify the combined digest and find simultaneous crossings across machines. This local experiment awards no points. See [Lighthouse](METHODS.md#lighthouse) for the thresholds and limitations.

## Choose a radio campaign

In the star cloud select Radio, Verify or Verify + radio, choose a campaign and start Auto scan. All radio data is the default. Radio requests new work, Verify repeats eligible flagged windows and Verify + radio starts with repeats. The filter applies to automatic work only. Selecting an individual star still targets that star. Automatic AI reviews require separate consent.

| Campaign | Displayed windows | Work |
| --- | --- | --- |
| `hip35136-v1` | 1–256 | Search HIP 35136 power samples with persistent-1 |
| `cadence-v1` | 257–400 | Compare target and control pointings across 16 stars with cadence-1 |

Download `/campaigns.json` to map a window to a stable key, target, frequency band, input path and SHA-256 digest. The key combines the campaign, method and zero-based offset within that campaign. For example, displayed window 263 is `cadence-v1/cadence-1/6`. The manifest contains no participant information. Evidence replay checks release metadata when present and continues to support older records using their original IDs, provenance, measurements and verified input bytes.

## Reproduce an entire radio campaign offline

Use the same Listener release and Node 24 on each machine. Give each worker a different rank, starting at 1. For example, split the 144 cadence windows evenly between two computers. Each runs one command in the extracted local app or source directory.

```sh
node radio-cluster.mjs run cadence-v1 2 results 1
node radio-cluster.mjs run cadence-v1 2 results 2
```

Copy both `radio-audit-1-cadence-v1-*-of-2.json` files into one `results` folder. The coordinator runs the following command without needing the recording.

```sh
node radio-cluster.mjs merge cadence-v1 2 results
```

The merge reports 144 matched windows only if every rank's assigned IDs and the combined SHA-256 digest match this release. Missing or malformed parts are listed by rank. Rerun missing ranks directly. For a damaged file use a fresh directory and copy in the good parts. Existing files are never replaced. If the digest differs, repeat the campaign in a clean directory.

For the other 256 windows, substitute `hip35136-v1` throughout. Each computing worker needs a verified local `hip.fil` or `LISTENER_RECORDING` path. Neither command downloads data. Choose any worker count from one through the number of windows and keep that count fixed for the merge.

Workers check the input bytes and compare two calculations. They exchange window IDs, digests and assignment metadata. The beta build checks the combined digest against the frozen campaign measurements. This tests numerical reproducibility on archived data. Results can be copied, so a matching digest cannot authenticate contributors or establish an independent observation. The audit uses no AI and awards no leaderboard points.

### Share an offline radio audit automatically

On each trusted computer with the same Listener release and a shared writable results folder, run the first command below. The number 24 sets the number of parts, independent of how many computers participate. Each worker takes one free part at a time. Add a final number such as `3` to limit that worker to three parts. Press Ctrl+C once to finish the current part and stop.

```sh
node radio-cluster.mjs fill cadence-v1 24 results
node radio-cluster.mjs status cadence-v1 24 results
node radio-cluster.mjs merge cadence-v1 24 results
```

Use **status** to see missing, reserved or malformed parts. Listener compares each window’s measurement digest with the release, even when other parts are missing. The `mismatchedWindows` list uses the same one-based numbers as the evidence viewer. Only parts that pass all checks count toward `presentWindows`. Run **merge** after all workers finish to check the complete campaign digest. For HIP 35136, use `hip35136-v1` and supply the local recording on each computing machine.

Use a shared filesystem that supports exclusive directory creation. Workers skip existing results and reservations, including abandoned `.working` directories. If a worker crashes or a part fails verification, stop the other workers before recovery. Use the same campaign and part count and a destination that does not exist yet.

```sh
node radio-cluster.mjs recover cadence-v1 24 results recovered
node radio-cluster.mjs fill cadence-v1 24 recovered
node radio-cluster.mjs merge cadence-v1 24 recovered
```

Recovery copies only checked parts and lists the remaining part numbers under `pending`. The original files and reservations stay intact. A worker recomputes the entire part if any of its windows failed. Matching digests cannot establish who performed a calculation or confirm a signal’s origin. This offline audit uses no pilot account, model or network service and awards no points.

## Volunteer CPU worker

To test a fleet privately, run `node benchmark-fleet.mjs` from the local app or source folder. This starts four worker processes with three probes each on one computer. They share a temporary in-memory server and divide all 144 cadence windows. The benchmark checks the priority forecast against archived controls. Workers compete for the first repeat of two registry flags and fill ordinary repeat slots for that shortlist. Each worker then checks outstanding flags without close matches from the next team in sequence. The benchmark verifies which team received each first repeat before workers complete the remaining checks. It checks for missing results, duplicate credits, identity changes and leftover reservations. It cleans up its temporary sessions on exit. No model, public submissions, external server or HIP recording are needed. This measures local coordination only.

Radio probes now compute each measurement twice using separate implementations before submission. If the calculations disagree, the probe stops. See [radio measurement checks](METHODS.md#radio-measurement-checks). The portable app also includes the offline evidence verifier.

The portable ZIP includes the CPU worker. Run `node listener.mjs --check` to validate two separate archived windows in parallel using a temporary in-memory server. This also tests the local sign-in cookie exchange. The check leaves no pilot session or persistent scores and never posts to the public beta.

For a cluster dashboard, use `node worker.mjs --jsonl` to **run the worker** and stream one JSON object per line on standard output. Use `--plan` separately for a read-only preview. Keep a separate stream per process. Version 1 omits pilot and team names, session details, file paths and raw errors. Keep standard error separate for local troubleshooting.

Save each invocation to its own file, for example `node worker.mjs --jsonl > one.jsonl`. Combine up to 256 files from the same research network offline with `node fleet-report.mjs one.jsonl two.jsonl`. Each file can be up to 1 MiB in UTF-8 or UTF-16LE with a byte order mark. The summary counts each window once across files and lists flags without a repeat in those logs. Stream counts include duplicate files. Logs cannot establish distinct contributors, credit or whether someone outside the fleet already checked a flag. Confirm the current state in the registry before assigning follow-up work.

For a numerical check before sharing the summary, run `node fleet-report.mjs --replay one.jsonl two.jsonl`. Listener checks the input hashes and recalculates each distinct observation once, including quiet windows and repeat checks. Cadence observations ship with the app. HIP windows require a local `hip.fil` or `LISTENER_RECORDING`. No download is attempted. The check compares hit counts only. It cannot verify contributor identities, credits or the origin of a signal.

Replay diagnostics go to standard error. Standard output keeps the same JSON format for **Verify registry** and `VERIFY_FLEET`. A mismatch lists the affected window numbers and withholds the entire summary.

The summary exits with code 0 for normal or drained runs. Code 2 still provides a summary but includes failed, cancelled or unfinished runs. Code 1 means no summary was produced. Check for a partially written line, conflicting measurements or incorrect receipt totals. Reporting never starts workers or submits research.

### Schedule outstanding fleet checks

In the star cloud on the same research network, choose **Verify registry** and open the JSON summary from `fleet-report.mjs` under **Registry or fleet logs**. You can also select multiple `.jsonl` worker logs directly, up to 256 files of at most 1 MiB each and 8 MiB combined. The browser merges them locally, warns about unfinished runs and offers **Download fleet summary**. The summary omits file names and pilot identities.

When you open raw logs, Listener checks every distinct window against the network snapshot, including quiet windows and those with logged repeats. The hit count and each reported pass type must match. A pending reservation does not count as a completed repeat. **Windows to check** lists discrepancies by star and window number. Refresh Network and reopen the logs if the snapshot was out of date. Anonymous logs cannot establish individual credit.

To recalculate hit counts in your browser, open **Check logs against observations** and choose **Replay logged windows**. Listener fetches each distinct window once, checks its input hash and runs two numerical calculations on your device. The local app may need to download the 72 MB HIP recording on first use. **Stop fleet replay** or closing the comparison stops the check. Restarting begins with the first window.

Replay shows any difference between logged and recalculated counts, even when the network snapshot is missing a measurement. It makes no claims, awards no points and sends no AI requests. A successful replay cannot override a conflict with network history. The downloadable summary still describes the supplied logs.

The portable summary omits details for quiet and repeated windows, so only its outstanding flags can be checked against the network. A missing window or mismatched count blocks the scan selection. Listener keeps the matching measurements in the tab and enables **First repeats only**. Existing campaign and target filters still apply. Check **Eligible windows** and choose **Auto scan** to start. Opening files sends no model requests, uploads no logs and claims no work.

On a worker connected to the same network, use the summary to select first repeats. This PowerShell example previews up to ten checks without claiming a window.

```powershell
node fleet-report.mjs one.jsonl two.jsonl > fleet.json
if ($LASTEXITCODE -ne 0) { throw "Check the fleet logs before continuing." }
$env:VERIFY_FLEET = ".\fleet.json"
$env:VERIFY = "1"
$env:FIRST_REPEAT_ONLY = "1"
$env:WINDOWS = "10"
node worker.mjs --plan
```

Run `node worker.mjs --jsonl > checks.jsonl` to launch the eligible work. Keep each worker's session and output separate. Include the new log when rebuilding the summary. Remove the settings or close that terminal when finished.

The file supplies window numbers and expected hit counts only. Listener checks those counts against network history and the local recomputation. Exclusive first-repeat leases skip windows already checked, claimed or measured by this pilot. An empty shortlist never falls back to new observations. Campaign, target and archive filters can narrow it further. Leave `VERIFY_WINDOW`, `VERIFY_REGISTRY` and `WAIT_FOR_WORK` unset. Use a registry when you need to compare full measurements. Repeating the same archive data checks reproducibility and cannot confirm an extraterrestrial source.

- Each `validated` event records the one-based window number, host, points, hits and whether this result triggered the flag stop. The worker emits it after checking the receipt, before optional local exports.
- `watch`, `busy`, `observation-limit` and `registry` describe scheduling and export activity. An observation limit can stop a worker before any windows are processed.
- The last event reports `validatedWindows`, `firstPasses`, `repeatChecks` and `points` for this invocation. `finished` means the worker exited normally, even if fewer windows were available than requested. `drained` follows a graceful stop. `failed` and `cancelled` preserve counts for checked receipts and return a nonzero exit code. A missing terminal event means the stream is incomplete. Use the research registry to confirm credit after an interruption.

For ongoing local work, start `node listener.mjs` and run `node worker.mjs` from another terminal in the extracted Listener folder. The default is one local window. Keep the worker session file private. The worker pilot is separate from your browser pilot. Set a different `WORKER_SESSION` filename when changing networks.

To preview parallel work, set `PROBES=3` and `WINDOWS=3` and run `node worker.mjs --plan`. The `firstWave` list shows each available probe’s predicted window, star and task. With `VERIFY=priority`, eligible repeats come first and unsearched windows fill the remaining slots. The preview counts each predicted first pass toward that star’s coverage. If your pilot is already fully occupied, `firstWave` is empty and `next` can still suggest a target for later.

To plan a larger contribution, set `WINDOWS` to your desired run limit, up to 400. Check `forecast.systems` for each star’s predicted one-based `firstPassWindows` and `repeatWindows`. The forecast assumes a probe slot becomes available and uses only work eligible in the current snapshot. It can include later assignments even when all slots are busy. Other pilots, timers, stop conditions and new work can change the actual run.

`forecast.observationBytes` estimates the combined uncompressed size of the observation payloads. Each forecast system also has its own byte count. The estimate uses the bundled cadence data and the size of HIP 35136 power arrays. It excludes headers, polling, submissions and retries.

**Limit observation downloads.** Set `OBSERVATION_BYTES` to a positive whole number to share one allowance across all probes in a worker process. For example, `$env:OBSERVATION_BYTES = "10485760"` sets 10 MiB in PowerShell. Run `node worker.mjs --plan` to see how many predicted windows fit in order (`withinBudget`) and their combined size (`budgetedBytes`). The full forecast and first wave still describe available assignments before the byte limit.

Check `budgetedFirstWave` for the probes that could launch now with the available slots and bytes. The longer `budgetedWindows` list gives each planned star, window, task and download size in order. If all probes are busy, the first list can be empty even when the second contains work. `remainingBytes` shows the projected balance. If a window would exceed it, `firstOverBudget` identifies that window and its shortfall in `shortByBytes`. Otherwise it is null. Planning never downloads observations or reserves work.

Before joining the network, the worker checks the smallest observation in your selected campaign, star, target list, registry or specific window. If even that observation cannot fit, the worker reports `minimumObservationBytes` and exits without creating a pilot, changing teams or waiting for work. It also uses this minimum to limit the number of probes it starts. Actual eligibility depends on the network and your filters.

The worker charges the expected uncompressed size before each observation request, including retries. If the next request would exceed the allowance, it stops taking assignments, releases unstarted work and lets downloads already underway finish. Logs show the cumulative `chargedBytes`. Parallel claim order can change which windows fit. This limits estimated observation payloads only. Actual network traffic can differ due to compression, other requests and server responses. Each process starts with a fresh allowance. Run `Remove-Item Env:OBSERVATION_BYTES` to clear the setting in PowerShell.

The `systems` array gives the same per-star breakdown as **Compare systems** in the browser. Coverage includes all distinct windows for the chosen campaign and target. The counts in `firstPasses` and `repeatChecks` reflect your verification mode, pilot eligibility and filters before the run limit. Active first passes and repeat probes are counted separately. You can set `TARGET_STAR` to a listed host to focus the next run.

**Preview available work** with `node worker.mjs --plan` before launching. The worker reads the network snapshot using your existing session if present. It creates no account or file, reserves no windows and runs no inference. The JSON shows first passes, eligible repeats, available launch slots and the next suggested one-based window and star. It respects the campaign, target, verification filters, registry, probe count and window limit. The preview never waits for future work, even with `WAIT_FOR_WORK=1`. Availability can change between the preview and launch. Run without `--plan` to contribute.

**Move a bookmarked radio selection to a CPU worker.** Choose **Radio system → Bookmarked systems → Send targets to a CPU worker → Download radio targets**. Save the file beside the worker. It contains only a format version and the selected campaign’s bookmarked radio names. It does not carry the browser pilot, AI approval, scan limits, registry or repeat filters. The following PowerShell example previews two probes and up to six windows on the configured server.

```powershell
$env:TARGET_PLAN = ".\listener-radio-targets.json"
$env:PROBES = "2"
$env:WINDOWS = "6"
node worker.mjs --plan
```

Check the listed systems before running `node worker.mjs`. Leave `TARGET_STAR` unset when using a plan. The worker reads the file once at startup. Campaign and verification filters can narrow the list. Even priority fallback stays within the listed stars. A campaign with no matching stars yields no work. An invalid file stops the worker before network access. To clear the selection in PowerShell, run `Remove-Item Env:TARGET_PLAN`.

Use `npm run worker` to claim, analyze and submit one real observation on the local server as a persistent guest. It runs the bundled CPU algorithms, with no AI credentials or inference. This adds to the server's leaderboard. For testing, use an isolated server with LISTENER_DB set to `:memory:`. The worker can run from the same Docker image with the command `node worker.mjs`. Set LISTENER_ORIGIN to the trusted server's HTTPS origin or an HTTP loopback address. No remote code is accepted.

- WINDOWS sets a shared limit of 1 to 400 windows. PROBES sets 1–3 concurrent assignments under the same pilot. Each probe can take another window one second after its own validated result, even if another probe is still downloading. In-flight assignments count toward the limit. An empty claim releases its slot and the probe waits for the rest of the fleet to finish. On a failed task, new launches stop while existing reservations finish or are released. With multiple probes, each probe starts one Node worker thread on its first measurement and reuses it for consecutive windows. The thread checks every input checksum before numerical analysis. Threads close when their probe finishes, including before a continuous worker waits for new work. Only the coordinator handles the pilot session. TEAM_CODE assigns future work to a public group. Use a separate private session path for each independent volunteer machine. Do not multiply identities to claim verification credit.
- WAIT_FOR_WORK=1 polls an empty queue every 60 seconds until the window limit, time limit or Ctrl+C. It requires a persistent session. A returning worker checks for matching work in the same read that confirms its pilot. Idle probes share one conditional network read per minute and skip claims while the queue is empty. The server checks availability again when assigning each window. Without this option the worker stops early when no windows are available.
- Worker scheduling polls keep the last network snapshot in process memory. The local server and shared beta send only new measurements, current reservations and pilot context when the worker supplies a matching history cursor. The worker requests this view with `X-Listener-View: worker`. Changes to follow-up votes alone leave its validator unchanged. Browser polls still receive public reviews. When a busy pilot regains capacity, all probes use that same poll to select repeats. Joining as a new guest discards the anonymous snapshot. Receipt recovery and final registry checks still request complete history.
- Set `NEW_FLAGS_ONLY=1` with `VERIFY=1`, `WAIT_FOR_WORK=1` and `RUN_MINUTES` between 2 and 1440 to watch for new radio flags. The worker skips every window measured in its starting snapshot, even if an old flag later receives a repeat or a lease expires. The first poll is one minute later. Campaign, star and repeat filters still apply. Each launch requests an exact window. Fixed registries and individual window numbers are incompatible with this mode.
- RUN_MINUTES optionally limits new assignments to 1–1440 minutes from worker startup. For example, WINDOWS=100 and RUN_MINUTES=30 allow up to 100 windows with no new claims after 30 minutes. Time asleep counts toward the limit. Moving the system clock backward cannot extend the elapsed-time limit. Already assigned windows finish and can take the run past the deadline.
- Ctrl+C requests immediate cancellation by default. Set `FINISH_ON_STOP=1` to finish assigned windows and save requested exports before exiting. The first Ctrl+C or SIGTERM stops new claims and wakes an idle worker. Claims already sent can still complete and earn credit. Press Ctrl+C again to cancel immediately. Allow the worker to exit before closing the terminal or shutting down a container.
- Set CAMPAIGN to `hip35136-v1` or `cadence-v1` to dedicate a machine to that dataset. Leave it unset to accept either. TARGET_STAR must belong to the selected campaign. The filter also applies to independent repeats and priority fallback. The worker checks the assignment before downloading data and logs the campaign key for each validated submission.
- The worker retries transient read failures and write conflicts twice with increasing delays. Each assignment carries a random public probe suffix. If a reply is lost, the worker checks the pilot and suffix against the server's active leases and validated measurements. It resends a measurement once only if its own lease is still listed and checks the returned result before counting credit. If an assignment cannot be identified safely, the worker stops and the lease expires. Restart with the same private session file to continue with available work.
- TARGET_STAR restricts work to one exact radio hostname. Otherwise first passes favor stars with fewer distinct windows already measured or reserved. In an empty campaign, the first 17 sequential unrestricted assignments cover all 17 hosts. VERIFY=1 requests only other pilots' flagged windows. VERIFY=priority tries a repeat first and falls back to a new window when no eligible checks remain. VERIFY=0 is the default and requests first passes only. Repeat scheduling favors windows with fewer submissions and pending checks, then older flags. Never use additional identities to verify your own work.
- WORKER_SESSION names a private session file. The default is listener-worker.session in the working directory. Use a persistent private path such as /state/listener-worker.session for Docker and keep the file out of shared directories. The cookie is scoped to the configured server. Interrupted leases also expire automatically.
- On first launch, the worker reserves the session path before registering a pilot. If two copies start together, the second can stop with a setup warning. Wait for the first to finish setup and restart with the same path to resume its pilot. If setup was interrupted, check that all workers using the path have stopped. A leftover `.tmp` may contain a private session. Preserve it privately and check for an existing session before restarting. Never publish either file.
- When restarting with a saved session, the worker counts existing reservations against the pilot’s three-probe limit. With two reservations it can process new windows one at a time. With all three busy it exits without claiming work, or rechecks capacity every minute when `WAIT_FOR_WORK=1`. It leaves existing reservations untouched.
- If another process fills the last pilot slot during a claim, a continuous worker checks the network snapshot before waiting. Once it confirms all three slots are busy, it finishes assigned work and checks capacity once a minute. A rejected assignment leaves the window budget available. After a slot opens, filtered repeats are reconsidered under the original selection rules. An unexpected pilot change stops the worker.

When a worker restarts, it checks the saved session with a read-only request before joining a team or claiming work. An expired session or a different pilot in a newly saved session stops the worker and leaves the file intact. Older session files still work when the server recognizes the cookie. Check the server and session path before restarting. A new guest cannot recover an expired guest's identity and must never repeat that participant's own work.

To keep two CPU probes available for up to five new flags over 15 minutes, use a fresh PowerShell terminal in the worker folder with your local Listener server running.

```powershell
$env:VERIFY = "1"
$env:WAIT_FOR_WORK = "1"
$env:NEW_FLAGS_ONLY = "1"
$env:RUN_MINUTES = "15"
$env:PROBES = "2"
$env:WINDOWS = "5"
node worker.mjs --plan
node worker.mjs
```

The preview shows `excludedWindows` and an empty first wave. The actual run takes its own starting snapshot. Restarting excludes any flags that appeared while the worker was stopped. Set `NEW_FLAGS_ONLY=0` to include existing flags again. This numerical worker uses no model tokens.

### Select which flags to repeat

With `VERIFY=1`, set `VERIFY_FILTER=unmatched` to automatically repeat only flags without close archive matches. Set `VERIFY_FILTER=matched` to investigate recurrence or `VERIFY_FILTER=unknown` to check flags without a usable comparison. The default is `all`. Campaign and star filters still apply. With `VERIFY=priority`, a probe can start a first pass when no eligible repeat fits. Use `VERIFY=1` to avoid first passes.

To follow a team's work, set `VERIFY=1` and `VERIFY_TEAM` to the exact public team code. Preview with `node worker.mjs --plan`. Only flags whose original first pass credited that team qualify. Later repeats by team members do not expand the list. This filter leaves your own team unchanged. Use `TEAM_CODE` separately to assign your contributions. Leave `VERIFY_WINDOW` unset. Combine with `FIRST_REPEAT_ONLY=1` to focus on unchecked flags or use the bounded watch settings to wait for new observations. The worker never falls back to first passes in this mode.

Each filtered selection reads network history. Concurrent probes share an in-flight read and choose different windows. The worker checks the classification again from the downloaded observation before submitting. A mismatch stops new work and releases the assignment. Missing comparisons stay separate from unmatched results. Neither classification rules out interference. For one specific window, unset `VERIFY_FILTER` and use the exact selection below.

If other pilots fill a flag between selection and reservation, a filtered or registry worker checks fresh network history before trying up to two alternate windows within the same selection. A rejected claim uses none of the scan limit. A pilot change or unexplained rejection stops the run. Exact `VERIFY_WINDOW` requests never switch targets. Continuous workers reconsider contested flags on the next idle poll in case another pilot’s lease expired.

### Repeat only the flags in a shared registry

For a list already open in **Network → Investigations**, filter the results and choose **Plan repeats in star cloud**. Listener selects only the visible flags open to you at that moment. It clears prior campaign, system and repeat filters and unchecks AI for this run. Your scan and time limits stay in place. Expand **Eligible windows** to inspect the systems and window numbers, then select **Auto scan**. Later flags outside the selection stay out of the run. No download is needed.

In the star cloud, select **Verify registry** under autonomous scan targets. Choose a registry exported from Network history or an investigation. Listener shows how many flags the file contains and how many are eligible for your pilot with the selected campaign, star and repeat filters. Select **Auto scan** to claim only those windows. A replacement file clears the previous selection immediately. Changing modes or reloading clears it too. The file stays in the tab and is excluded from presets. Claims and validated results go to the selected network. No AI is needed.

Choose **Download filtered registry** in an investigation, or use a registry from a team member. Save it as `selected.json` in the worker folder. In a fresh PowerShell terminal configured for the same network and your existing worker session, run the following to repeat up to ten eligible flagged windows with two probes.

```powershell
$env:VERIFY = "1"
$env:VERIFY_REGISTRY = ".\selected.json"
$env:WINDOWS = "10"
$env:PROBES = "2"
node worker.mjs
```

The worker checks the file structure and release metadata before contacting the server. The file must be at most 2 MiB. Only flagged windows in the file can be claimed. Live network history determines eligibility and scheduling. The worker skips your own results, busy or completed verification slots and windows absent from the network. It checks selected measurements against network history and recalculates each claimed result before submitting. A disagreement stops new work. The worker never follows URLs from the file or uploads the registry.

`CAMPAIGN`, `TARGET_STAR` and `VERIFY_FILTER` can narrow the list. Leave `VERIFY_WINDOW` unset and `WAIT_FOR_WORK` off. An empty selection ends the run without a fallback. Unset `VERIFY_REGISTRY` before returning to unrestricted work. To reproduce measurements privately without claiming work, use `node verify-registry.mjs selected.json` instead.

### Repeat one flagged window

Use the number shown in an investigation or review worksheet. For example, set `VERIFY=1` and `VERIFY_WINDOW=263` with `WINDOWS=1` and `WAIT_FOR_WORK=0`, then run `node worker.mjs`. The number is one-based. The worker checks the current pilot, the original threshold crossing and remaining verification slots before claiming that exact window. It returns zero if there is no eligible repeat and stops if the server rejects a competing claim. It never picks another window. Campaign and target restrictions still apply. Clear `VERIFY_WINDOW` before returning to automatic assignments.

This repeats the archived analysis and does not supply an independent telescope observation. Use the same private session for subsequent work. No AI tokens are required.

### Stop on new flags and save offline evidence

Set `STOP_ON_FLAG=1` to stop new launches on this worker when a validated first pass crosses the detector threshold. Assigned probes finish, even with `WAIT_FOR_WORK=1`. The triggering result includes `stoppedOnFlag`. This works with `VERIFY=0` and `VERIFY=priority`. A repeat alone never triggers the stop.

Use `STOP_ON_FLAG=unmatched` for the same selective stop as the browser. The worker logs `archiveMatch` for each completed window and continues past `quiet`, `matched` and `unknown` results. A new `unmatched` flag stops launches. HIP 35136 needs a peak with no passes in either earlier HIP 28267 pointing. Cadence needs at least one retained hit without another control match within ±10 Hz. The comparison runs locally without AI. Interference remains possible. All flags still count and remain eligible for replay export.

Independently, set `FLAG_REPLAY_DIR` to an existing writable folder. For every flagged result, including repeats, the worker fetches the published evidence, checks the original bytes and measurement, then writes a uniquely named JSON replay. Each file is at most 2 MiB. If the check or save fails, the worker stops new launches and reports the credited window. The server keeps the validated submission. Both options default off.

Set `REGISTRY_DIR` to an existing writable folder to export a CPU run, including quiet windows. After a nonempty run, the worker reads Network history once more and checks every credited probe against its local measurement. It prints the unique registry filename and validated window count. The JSON contains only windows from this run, with network-wide repeat counts. It excludes pilot names, teams and session details. Verify it in **Research lab → Radio registry** or with `node verify-registry.mjs FILE.json`.

If a probe fails, the worker stops launching new probes and lets assigned probes finish. When it can verify all confirmed receipts, it saves those results in `listener-partial-*.json`, prints `partial: true` and still exits with an error. You can verify or merge the file like a completed registry. Check Network for work whose submission could not be confirmed. Immediate cancellation skips the export. Use `FINISH_ON_STOP=1` for a planned shutdown. Credits remain recorded even if the history check or file write fails.

For example, with the local app running, use this in a second PowerShell terminal in the extracted folder. It processes up to nine windows for 51 Peg on the local server.

```powershell
New-Item -ItemType Directory -Force -Path .\replays
$env:LISTENER_ORIGIN = "http://127.0.0.1:5190"
$env:TARGET_STAR = "51 Peg"
$env:WINDOWS = "9"
$env:PROBES = "2"
$env:STOP_ON_FLAG = "1"
$env:FLAG_REPLAY_DIR = ".\replays"
node worker.mjs
```

Open a saved file in **Research lab → Replay file** or run `node verify-evidence.mjs PATH_TO_FILE`. Share only the replay JSON. It omits pilot identities, sessions and reviews. Replaying a flag checks the calculation on the same observation. Interference remains possible.

If cancellation interrupts a claim, the CPU worker checks for a matching reservation under its pilot and unique probe tag. It attempts to release only that reservation. The status check and release each have a five-second timeout. A claim that commits after the check or during an outage can remain busy until the two-minute lease expires.

The local server checks the pilot after receiving the complete request. A slow upload does not shorten the two-minute reservation. Before recording a measurement, Listener checks the pilot and reservation again in the same database transaction that awards credit. If you sign out while data is loading, the previous session cannot submit the result.

Updated clients echo the claim's expiry and probe name when submitting or releasing a window. An updated server ignores a stale release and rejects a stale submission if either field differs from the current reservation. These fields supplement the pilot session. Older clients that omit the expiry retain the previous pilot-and-window behavior.

## Lighthouse · Simultaneous pulse checks

In **Research lab → Lighthouse**, select **209–212** and scan the four windows. Sample 75 crosses the threshold in all four. Inspect each frequency window and download the numerical results. You can also choose a different starting window and compare up to 16 consecutive windows. Each run stays local and unscored. See [the detector and its limits](METHODS.md#lighthouse).

For a second look at a window, open **Request an AI review** and **Preview review prompt**. The prompt describes the selected window, the effect of omitting channel blocks and simultaneous crossings in other windows from the same sweep. It asks for an interference explanation and a follow-up test. Only **Send for review** requests inference. Remote reviews share the provider’s daily allocation with star scans. The reply is unverified and disappears when you change windows or close the panel. Lighthouse keeps AI replies out of downloads, votes and scores.

To check another pilot’s download, open **Reproduce a pulse report**, choose their JSON file and review the window count and transfer size. **Reproduce with CPU** fetches those telescope windows from Listener and compares the measurements locally. The file stays in your tab. A stopped or failed replay leaves the previous results visible.

For an offline check, run `node verify-evidence.mjs --lighthouse lighthouse-209-212.json` in the source or extracted app folder. Supply the original HIP 35136 recording as `hip.fil` or set `LISTENER_RECORDING` to its path. This command never downloads a missing recording. Success prints the event list and number of samples shared across windows. A mismatch or missing input returns a nonzero exit code.

**Compare reports from several pilots.** Select multiple Lighthouse downloads together or supply several filenames after `--lighthouse`. You can combine up to 256 files, each at most 512 KiB and 4 MiB total. The browser shows the transfer size before you start. Listener checks each distinct window once and rejects conflicting measurements. For example, separate single-window reports for windows 209 and 212 reveal a shared crossing at sample 75 when combined. This is still one telescope recording.

**Download verified pulse comparison** saves the window numbers, duplicate count and event list without file names. Keep the input reports to reproduce the comparison. The summary alone cannot be used as a measurement file.

## Afterglow · Infrared color

Open **Research lab → Afterglow → Test correlated errors** to see which AllWISE sources keep a positive color lower bound across all possible correlations between W3 and W4 errors. The HD 69830 example stays positive from 0.278 to 0.368 mag. Import a local CSV to rank up to 5,000 sources by their lowest bound and compare their ranks with the independent-error screen. A red color alone cannot identify technology.

**Download all correlation checks** includes every accepted designation and its measurements, even with a filter active. The file omits coordinate columns, rejected rows and the input filename. See the [calculation and limitations](METHODS.md#afterglow-correlation-sensitivity).

For an optional AI interpretation of your CSV, choose one accepted source under **Infrared review source**. Open **Request an AI review** and **Preview review prompt** to inspect its W3 and W4 measurements, errors and color bounds. **Send for review** shares those numbers with the selected provider using your daily allocation. The prompt omits the designation, coordinates, filename and other rows. Measurements alone may still identify a source. Changing the selection clears the reply. Downloads exclude AI text.

To reproduce either Afterglow download, load the original CSV first, then open **Reproduce an Afterglow report** and choose the JSON file. For the built-in example, restore HD 69830 first. Both files stay in your browser.

For offline checks, run `node verify-evidence.mjs --afterglow afterglow-correlation-1.json original.csv` in the source or extracted app folder. Use `afterglow-color-1.json` for the independent-error screen. Omit the CSV for the HD 69830 example. The command prints the method and accepted count on success and exits with a nonzero status on mismatch. Limits are 8 MiB for JSON and 1 MiB for CSV.

## Atmosphere · Spectral checks

Open **Research lab → Atmosphere** to compare the known WASP-39 b feature across three band widths. Check how the contrast changes when one sample is left out. Download the original 120 measurements and all 135 omission checks as JSON. The [method and limitations](METHODS.md#atmosphere) explain the uncertainty calculation. The calculation runs locally without AI or public submissions. For each width, Listener identifies the sample whose removal changes the contrast most. At 100 nm, omitting the 4.2548 µm sample raises the contrast by 44.7 ppm.

For an optional interpretation, open **Request an AI review** and **Preview review prompt**. Only **Send for review** submits the selected band measurements and a summary across the three widths. Imported reports stay private. Remote reviews share your daily provider budget. Changing the width clears the unverified reply. Downloads and scores exclude AI interpretations.

To check another participant’s download, choose **Reproduce an Atmosphere report** and open the JSON file. The browser compares the 120 samples with the spectrum bundled in this release and recalculates all three band widths and 135 omission checks. The file stays on your device.

For an offline check in the source or extracted local app folder, run `node verify-evidence.mjs --atmosphere wasp39-contrast-1.json`. A successful check prints the contrasts and propagated errors in parts per million. A disagreement returns a nonzero exit code. The verifier accepts one file up to 128 KiB and allows a rounding difference of up to 0.0000000001 ppm in the three propagated contrast errors. Reproducing the calculation uses the same telescope observation. It provides no independent evidence of life.

## Drifter · Orbit geometry

Open **Research lab → Drifter** to compare the published orbit of 1I / ‘Oumuamua with two hypothetical paths at a chosen angle. **Download orbit checks** saves the calculations. To check a shared JSON file up to 32 KiB, choose **Reproduce a Drifter report**. A match opens the saved angle. Failed checks leave the current geometry unchanged.

For an optional interpretation, choose a path, then open **Request an AI review → Preview review prompt**. Only **Send for review** sends the locally calculated geometry and sensitivity ranges to the selected provider. The file and its name stay local. Changing the angle or path clears the private reply. These checks cannot establish composition or artificial origin.

Select several reports together to compare up to 241 angles. Listener verifies each report before counting distinct angles, pairs on opposite sides of perihelion and the range of nominal radii. Use **Verified angle** to revisit an angle. Moving the slider leaves the comparison. The same check runs offline with `node verify-evidence.mjs --drifter inbound.json outbound.json`. A failed file prevents a partial summary. All angles describe the same JPL solution.

## Eclipse · Stellar dimming

Choose **TESS** in the star cloud and select **Auto scan** to check systems missing TESS measurements. Each probe tests a known planet across three observing sectors. The counter shows how many stars remain on this device. Open **Log** to inspect the measurements. To revisit a target without changing saved work, use **Research lab → Eclipse**. The scan needs no model or radio assignment.

After probes finish, expand **TESS run** to see how often the reference dip was deeper than the half-orbit control across all paired visits. Select a planet to inspect its measurements. **Download TESS run** recalculates and exports only the systems measured in that run. Save the report before starting another run or reloading. The private Log keeps individual results.

Open **Omit one paired visit** in a sector to see how much the median changes when you leave out one orbit pair. Choose a cycle to inspect both measurements and the median of the remaining pairs. This local check keeps the reference phase fixed and changes neither the saved measurements nor the exported report. It uses no AI tokens.

For a private second look, open **AI setup → Review completed scans** and choose **TESS transits**. Pick one star or set a maximum batch size. Listener replays all three sectors locally and blocks a review if the saved measurements disagree. Preview the next prompt and estimated reserve before choosing **Review TESS transits**. The prompt includes reference depths, half-orbit controls and paired visit statistics from the replay, plus public catalog context. The model is asked to assess uncertainty in a known transit. Saved summaries and raw light curves stay on your device. This uses the same daily allocation as other reviews and leaves automatic reviews off.

For a TESS batch, Listener checks every selected star before enabling the first review. Expand **planned reviews** to see each star’s estimated token reserve and the combined total. If any measurement differs, the preview identifies the affected star. Select a verified star individually to continue. The checks use no model tokens. Each request still needs enough remaining daily and batch allowance when sent.

In **Compare deepest phase**, the half-orbit background chart compares the reference difference with the median and largest differences for other opposite phases. Switch sectors to see how the background changes. For π Men c in sector 27, four other pairs have differences at least as large as the reference. These comparisons help identify variability elsewhere in the light curve and cannot measure the probability of life.

**Does the dip repeat?** fixes the phase selected in sector 1 and uses only sectors 27 and 28 for the comparison. In each sector, subtract the half-orbit control depth from the depth at that phase. The smaller signed difference sets the threshold. A deep dip in one sector cannot offset a reversed difference in the other. Count other phases that meet or exceed this threshold in both sectors, skipping incomplete comparisons and excluding the reference, its opposite and five bins on either side of each. Each direction of a pair is counted separately.

In the bundled curves, the smaller difference is 205.0 ppm for π Men c and 2,775.6 ppm for LHS 3844 b. None of the 98 and 22 alternative phases respectively reach those thresholds in both follow-ups. The phases share samples and controls, so these counts do not give a false-alarm probability. This check uses existing measurements of known transits and leaves the exported measurement format unchanged.

The replay checks every saved phase bin and orbit pair against fresh calculations, including changes that leave the median unchanged. Each sector’s AI prompt includes the half-orbit background summary and the range of medians obtained by omitting one pair at a time. This range shows sensitivity to individual visits. The phase bins, individual pairs and source URLs stay on the device. The estimated reserve includes the additional prompt text.

The paired comparison asks whether a dip repeats across distinct orbits. It compares each visit at the reference phase with the next visit half an orbit later and skips incomplete pairs. Results measure recovery of known transits. They do not establish a new planet or evidence of life.

Select π Mensae or LHS 3844 under Stellar dimming to run the local browser analysis. The light curves are downloaded on demand from the app. This is a benchmark on known planets. No points are awarded. The folded period is supplied from planets.json. A dip alone cannot distinguish a transit from stellar or instrumental variation.

The project uses NASA TESS observations from MAST, processed by SPOC. Run `node import-tess.mjs` to retrieve missing FITS files, verify all six pinned SHA-256 digests and recreate the derived JSON light curves for sectors 1, 27 and 28. The [comparison protocol](METHODS.md#eclipse) lists the source observations. The importer retains positive finite PDCSAP_FLUX with finite TIME and QUALITY equal to zero. Time is BJD TDB minus 2,457,000 days rounded to seven decimal places. See [π Men c discovery](https://pmc.ncbi.nlm.nih.gov/articles/PMC6662726/) and [NASA LHS 3844](https://exoplanetarchive.ipac.caltech.edu/overview/LHS-3844).

The local contrast compares a centered box of duration D with equally weighted mean flux in two flanking boxes at offsets −2D to −D and D to 2D. Each box requires 80% of expected two-minute samples. D is 150 minutes for π Men and 30 for LHS 3844. Flag positive deficits with robust score ≥5 relative to all valid contrasts using median and 1.4826 times median absolute deviation with a 1 ppm floor. Keep the deepest first and exclude neighbors within 2D. For sector 1 this yields five isolated dips for π Men and one for LHS 3844. The threshold is descriptive. Overlapping samples are correlated.

Fold all valid contrasts at the catalog period in roughly half-duration phase bins. Show median contrast in bins with at least three measurements. In sector 1 the largest median contrast is 273 ppm over five sampled cycles and 3,188 ppm over 53 respectively. These counts describe sampled cycles in the peak bin. Some cycles may lack detectable transits. Window selection and phase maximization bias these estimates. No planet radius or life likelihood is inferred.

Choose a sector in the Eclipse view to compare the same phase against later observations with a common vertical scale. The opposite phase provides a control. Download the three-sector JSON for the folded bins and source digests. Listener recalculates the observations before exporting. Earlier logs retain their original results and offer an on-demand comparison.

In **Research lab → Eclipse**, choose a sector and open **Request an AI review** to interpret that sector alongside the other two. **Preview review prompt** shows the measurements, paired controls and sensitivity summaries. **Send for review** uses your daily provider allocation. A verified file selects data recalculated from the bundled observations. The prompt excludes filenames, archive links and raw samples. Changing sectors clears the interpretation. The downloadable measurements exclude AI replies.

**Compare deepest phase** marks the first bin with the largest sampled median in each sector. Bin numbers start at zero. Separation uses the shorter path around the orbit. For LHS 3844 in sector 28, choosing bin 33 instead of the original bin 34 increases the measured depth by 261.7 ppm. Selecting a peak anew favors deeper dips. This comparison alone cannot establish a change in transit timing. The benchmark and export keep the original phase. Optional AI reviews include the comparison alongside the fixed measurements.

To check a shared file, open **Research lab → Eclipse → Verify three-sector JSON**. Choose a `tess-phase-2` comparison or a `listener-tess-run-1` report up to 1 MB. Listener reruns the bundled light curves and compares every listed system, including paired visits, control depths, source metadata and every phase bin. If any system differs or appears twice, the whole file fails. Use **Verified system** to switch between successful results. Listener never follows links in the file, uploads the report or saves a scan to your Log. A match reproduces the same analysis of the same data. It cannot establish that a participant included all their work or independently confirm a discovery.

## Radio data and method

The [Breakthrough Listen GBT filterbank tutorial](https://github.com/UCBerkeleySETI/breakthrough/tree/9fbb457da1c1404495927c2527542b25d788a616/GBT/filterbank_tutorial) supplies one HIP 35136 observation, MJD 57563.808587962965. See science.mjs for the pinned original and digest. HIP 35136 is added separately using the [NASA target list](https://nexsci.caltech.edu/missions/EXEP/EXEPstarlist.html). The other 16 radio targets use the hit-list method below. Catalog ranks cover only the original 253 planetary hosts.

The persistent-1 method divides each power sample by its row's upper median, then averages normalized power per channel. Subtract the upper median across those averages and divide by max(0.001, 1.4826 × median absolute deviation). A score of 8 or more and power at least 1.25 times row median in 60% or more of rows flags a channel. Report the highest scoring qualifying channel, otherwise the highest score. Score units are descriptive and do not imply a Gaussian significance. The first frequency is 1501.4634132385254 MHz, step −0.00286102294921875 MHz and integration 1.073741824 seconds. No off-source control, RFI excision or high-resolution drift search is included. Instrumental lines, band edges and terrestrial emitters can easily trigger this screen. The archived benchmark flags 63 out of 256 windows, which is not a detection count for alien technology.

## Six-pointing radio search

The 400-window campaign adds 144 windows of published Green Bank Telescope turboSETI hit lists. Source data adapted from [Danny C. Price, Breakthrough Listen 1327-star archive, v2](https://doi.org/10.5281/zenodo.7600403), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [original study](https://doi.org/10.3847/1538-3881/ab65f1). This exploratory reanalysis uses a subset and different thresholds. It does not reproduce the authors' pipeline or their candidate classifications.

The files are hit lists, not raw spectra. The importer keeps [uncorrected MHz, drift in Hz/s, S/N] triples, source identifiers, observation coordinates, times and original file hashes. The archive filename is sband2019.tar.gz, but these entries span approximately 1026–1926 MHz. The displayed range comes from file contents. Each 100 MHz interval is lower-inclusive and upper-exclusive, with a 20 kHz comparison margin. A full recording or clean frequency coverage is not implied.

The cadence-1 filter starts from a first-pointing S/N of at least 10 and absolute drift between 0.01 and 4 Hz/s. Two later target scans must have an S/N ≥10 hit within 200 Hz of the linearly predicted frequency and within 0.15 Hz/s of the first drift. Any control hit within 600 Hz of the original or predicted frequency rejects that track. The drift chart checks the sign of the measured offsets against that prediction. Alternate pointings are interference checks, not proof of origin. No correction for multiple comparisons, receiver artifacts or astrophysical contaminants is applied. Surviving tracks are not detections of life.

Open **Track check** in cadence evidence to see which of the six pointings contributed repeat or veto hits for the selected frequency. **Align to predicted drift** subtracts the expected offset at each pointing. A hit following that prediction sits at zero. Narrowing the plot hides distant dots without changing the counts. A control hit may still veto the track near the original frequency, even when it falls outside the aligned plot. The archived interference check separately compares other sequences.

The synthetic benchmark checks an injected drifting track, an off-target veto and missing recurrence. Running the local algorithm over the entire included subset yields 24 retained first-scan hits across 15 windows. These fixture expectations do not award public points. In window 263, both 51 Peg hits have a direction mismatch. Several systems show hits around 1307 MHz. These observations motivate interference review.

Use **Research lab → Archive → Compare 16 targets → Test ideal repeats** to see how many first hits the recorded controls would reject even if every hit repeated perfectly. The [control check](METHODS.md#ideal-repeat-control-check) also runs offline with `node audit-cadence.mjs --recovery`.

### Reproduce the subset

The app ships with cadences.json and radio-stars.json. To regenerate them from the checked-in NASA HEASARC Hipparcos VOTable and a 16 MiB prefix of the Zenodo file, run the following in the project directory.

```powershell
curl.exe -fsSL --range 0-16777215 --max-filesize 16777216 https://zenodo.org/records/7600403/files/sband2019.tar.gz -o listen-prefix.gz
node import-radio.mjs
npm test
```

The importer verifies the prefix SHA-256, only reads complete archive entries and never extracts paths. The first two sequences are fixed to HIP 113357 (51 Peg) and HIP 4872 (Gl 49). The remaining sequences require six alternating pointings, nominal 335-second spacing with a 90-second cumulative tolerance, target coordinates within 0.04° and comparison pointings between 0.5° and 15° away. The Hipparcos data come from [NASA HEASARC](https://heasarc.gsfc.nasa.gov/W3Browse/star-catalog/hipparcos.html). The query is embedded in hipparcos.xml. The 14 added stars use catalog positions and inverse parallax distances. Missing planetary data for these targets is not evidence of absent planets.

Keep window IDs stable. The SQLite server rejects an unexpected hit archive digest. Do not reorder campaigns or change scoring thresholds without versioning and migrating the dataset.

### Radio coverage on the map

Under **Cadence signal strength**, choose **Exclude control matches within ±100 Hz** to rank individual retained hits against control pointings in other archived sequences. A weaker hit can replace the strongest one. For example, in window 289 the displayed S/N changes from 24.20 to 23.76. The selected hit at 1559.472600 MHz still has control matches in three sequences within ±600 Hz. Different epochs and interference limit interpretation.

Choose **Plan peak repeats** to prepare the displayed windows you can verify, at most one per star. The plan preserves the chosen control filter and any **First repeats only** setting. Later map changes leave that list intact. Planning clears automatic AI consent. Start **Auto scan** separately to repeat the full windows.

Choose **Map layers → Cadence signal strength** to rank stars by the highest retained signal-to-noise ratio (S/N) in their analyzed cadence windows. A gold bar marks each star with a retained hit. Center on a star and choose **Inspect peak** to open the corresponding window and its controls without launching a scan. The S/N comes from the first target pointing. Repeats add no weight. This view excludes rejected hits and the separate HIP 35136 analysis. Strong interference can survive the controls, so high S/N does not establish the source.

On networks with exclusive first repeats, select a radio star and choose **First repeat #… · No AI** to check the oldest eligible flag there. This numerical scan requests only the displayed window and uses no model tokens. If another pilot claims it first, Listener refreshes coverage without substituting another window. A repeat checks the original data for reproducibility.

Map layers → Radio window coverage shows the fraction of archived windows analyzed at each radio target. An amber glow marks active windows. Violet dots mark targets with checks available to your pilot. Select a target to start a free primary window if one remains. Choose **Verify one** to request one repeat on that star. You can inspect evidence even when no work remains. Coverage counts each window once, regardless of the number of pilots who repeat it. A full ring covers this campaign's data only.

Choose **Network → Active** to see the busiest radio systems first. Each system lists the probes working there, how many distinct windows they occupy and which probes are verifying earlier results. **Center on** brings that star into view without starting a scan or using tokens. Activity refreshes about every 18 seconds while the tab is visible.

Each browser radio launch adds a random public tag to the probe name in the network record. The map and flight history show the chosen name. If an assignment reply goes missing, Listener checks the pilot's active reservations for that tag and verifies the target and campaign before continuing. When it cannot identify one matching reservation, it pauses without making another claim. Check **Network** to resume outstanding work or let the two-minute reservation expire.

If a radio submission loses its reply, the browser checks the current pilot's server history for that window and probe. It accepts a recorded result only when the measurements match and the credit is valid. If the server still lists the original reservation with the same expiry, the browser can resend the measurement once. A changed pilot or replacement lease stops recovery. This recovery does not repeat model requests.

The star panel keeps earlier radio windows and their AI reviews under **Previous windows**. Open **Log → Download private log** to save a JSON copy for the current network. Each system's latest measurement is followed by earlier distinct windows, newest first. Window IDs start at zero internally. The UI shows ID plus one. The log may contain private AI text. It is separate from public evidence downloads. Earlier versions kept only the last window per system, so older overwritten reviews cannot be recovered.

### Reproduce a measurement

Open **Research lab → Archive** to compare any of nine frequency bands across 16 stars without a pilot account. Choose **1626–1726 MHz**, click **Compare 16 targets**, then select **51 Peg** to examine window 263. For windows with retained hits, **Compare other pointings** checks each frequency against 90 other pointings in the same band. Download the comparison JSON to inspect the source fingerprints, matching offsets, times, drift, signal-to-noise and nearby frequencies. The [method and limitations](METHODS.md#cross-pointing-interference-check) include instructions for repeating this locally without an account, model or network connection.

Open Network → Investigations to find flagged windows awaiting their first repeat, windows already repeated, or checks available to your account. Open a window and select **Replay measurement**. Listener downloads the input again, checks its SHA-256 fingerprint against the release manifest, verifies the telescope, target, frequency range and input provenance, then recalculates every measurement field. The check uses no model, sends no result and awards no points.

After a successful check, choose **Download replay file**. This JSON combines the verified input bytes, public source metadata and measurement without pilot names, submissions or AI text. In **Research lab → Replay file**, select the saved file to check it locally against this release. The check uses the embedded observation and never follows links in the file. The 2 MiB limit covers both campaigns. Normal multiplayer status polling can continue independently.

To audit a team’s results, select multiple files in **Replay file** or run `node verify-evidence.mjs --batch first.json second.json` with up to 400 paths. Each file is checked separately, including duplicates. The JSON summary counts each verified campaign window once and lists failed file positions starting at 1 in selection or argument order. It excludes filenames, raw observations and pilot details. The CLI exits with code 1 if any file failed. Stopping a browser batch discards its partial report. Duplicate files cannot establish independent confirmation or earn points.

For a fleet review, select multiple replay files in **Research lab → Replay file** and choose **Download flagged worksheets**. The Markdown file includes one worksheet per distinct verified window with a threshold crossing, ordered by window number. Every duplicate is checked. Rejected files are excluded and counted. Use the replay audit to find their positions. The equivalent command is `node verify-evidence.mjs --worksheets first.json second.json`. It writes Markdown to standard output and exits with status 1 if any inputs failed verification. No worksheets are produced if there are no verified crossings.

For a flagged window, open its single replay in **Research lab → Replay file** and choose **Download review worksheet**. The same Markdown is available from the evidence viewer after replay, or with `node verify-evidence.mjs --worksheet listener-replay-263.json`. The worksheet includes verified measurements and prompts for follow-up. HIP 35136 shows every qualifying channel and the peak’s stability over three time intervals. Cadence worksheets add comparisons from the release’s other archived sequences at three frequency tolerances. These comparisons reuse archival data and cannot determine origin. The worksheet excludes pilot identities, AI output and private annotations. Nothing is published automatically.

For an offline check, use a trusted copy of this release and Node 24. Supply either the single replay file or the evidence JSON and corresponding unmodified samples or hit lists. Run one of the following commands from the project directory, substituting your actual filenames.

```sh
node verify-evidence.mjs listener-replay-263.json
node verify-evidence.mjs evidence-3.json hip-2.f32
node verify-evidence.mjs evidence-263.json window-262.json
```

Evidence filenames use the displayed window number. Raw filenames use the zero-based ID. Exit code 0 means the campaign input, provenance and measurement matched. A mismatch exits with 1. The offline tool never fetches links in evidence files. JSON reformatting changes the observation fingerprint. The manifest in window-hashes.json covers the exact served bytes for each archived window. The beta build checks all 400 entries against the pinned datasets. Replays use the same algorithm and observations. They cannot authenticate contributors, confirm the origin of a signal or replace an independent observation.

## Research leaderboard

Choose **Network → Leaderboard → Rank by → Distinct stars** to see how many radio targets each pilot or team has worked on. First passes and repeat checks count, with each star counted once in the selected campaign and period. Open **View windows** to see how many distinct windows contributed at each star. **Center on** takes you to that star without launching a probe. A ranking measures participation and does not imply a complete search of a system.

Expand your **Game rank** in **Network → Leaderboard** for lifetime progress on this network. Use **View windows** on another pilot to see their patches. Changing the time period or campaign filters the leaderboard while lifetime progress stays the same. Game titles are cosmetic. They confer no scientific authority, extra points or compute privileges.

| Game rank | Lifetime points | Game rank | Lifetime points |
| --- | ---: | --- | ---: |
| Observer | 0 | Pathfinder | 200 |
| Listener | 10 | Expedition Commander | 400 |
| Operator | 25 | Principal Investigator | 800 |
| Navigator | 50 | Vanguard | 1,600 |
| Analyst | 100 | Pioneer | 3,200 |

Six patches recognize a first pass, a repeat check, another account repeating your first pass, participation in both radio campaigns, coverage of five stars and 25 distinct radio windows. Select an earned patch to open its evidence. Guest pilots should keep their browser session to retain access. A repeat reproduces a calculation on existing data and cannot identify a signal's source.

In **Network → Leaderboard**, rank pilots or teams by points, first passes, repeat checks, distinct windows or reproduced first passes. Choose a radio campaign and a rolling 7-day, 30-day or all-time period. Each first pass covers a previously unmeasured window. A repeat checks the same data and adds no new sky coverage. Team scores use membership at submission time. Only contributors with a positive score in the selected category appear. Equal scores share a rank, so two pilots tied for first are followed by third place. Your position appears above the first 25 entries even when you rank lower. Local screens and private AI reviews earn no public points.

**Distinct windows** counts each observation window once for a pilot or team, including when several teammates checked the same data. **Reproduced first passes** credits the original pilot and their team at submission time once a different account has repeated the calculation. Both submissions must fall in the selected period. A repeat confirms the calculation on the same data. It supplies no independent telescope observation or additional points for the original pilot.

**First repeat checks** recognizes the earliest accepted repeat by a different pilot for each window. The repeat date determines the period even when the original measurement is older. Equal timestamps share credit, with each team counted once per window. No extra points are awarded. Choose **Plan first repeats** to bring unclaimed flags from that campaign into the star cloud. This includes older flags regardless of the leaderboard period. The plan enables **First repeats only** on supported networks. Review the selection and choose **Auto scan** to start.

To help a specific pilot or team, open **View windows** on their leaderboard row. **Plan first repeats for** appears when that row has unclaimed flags you can check. This selection respects the leaderboard period, campaign and ranking metric. It skips your own observations, active assignments and windows with a completed repeat. Opening the plan leaves probes idle until you choose **Auto scan**.

Choose **View windows** on a ranking to inspect its contributing evidence. A team can receive credit for several checks on a window, which appears only once in this list. Select the host and window number to see the underlying observation, replay it or download its provenance.

## ChatGPT plan access

Disconnecting or starting another sign-in cancels pending model lookups and reviews for the previous local session, including work from other tabs. Listener discards late responses from that session. A review that already reached the provider may still consume tokens, so its estimate stays reserved for the day. If a saved review stops because the connection ended, reconnect and check your remaining allocation before starting another batch. Completed scans stay in your private Log.

AI approval in a tab applies only to the ChatGPT connection active when you enabled it. Reconnecting in another tab invalidates the old approval even when the model name stays the same. Open AI setup again to review your allocation and opt in. A rejected request can leave a conservative reserve in today's local ledger.

On browsers with BroadcastChannel, local tabs send an empty notification when you start sign-in, return connected or disconnect. Other tabs stop automatic ChatGPT reviews and clear the previous model selection. Your saved daily budget and usage remain in place. If two sign-ins overlap, finish the latest one. An earlier callback can expire while verification is underway.

To contribute from the local app, open Network → Join public beta before enabling reviews. This reloads the tab. Sign in with a public pilot account or let the first radio task create a guest. Use Auto scan → Radio or Verify for shared work. Planet screens remain on this computer. Switch back through Public beta → Return to local. No prior results or ship settings are imported. The local app remembers the network in session storage for this tab, including through sign-in redirects. The public pilot cookie is shared by local tabs and separate from the website login.

The local server relays network requests to https://listener-1379.netlify.app. Only public pilot account operations, radio tasks, evidence, standings and explicitly submitted review metadata use this connection. Model credentials and review text stay out of the relay. Both modes share the browser's daily allowance. Switching turns reviews off and clears in-memory API keys. Disconnect ChatGPT separately to end its local session.

Open the loopback URL on this computer, select AI setup and Continue with ChatGPT. Approve the connection in the browser, select an available model and explicitly enable reviews. The discovery session is separate from pilot authentication. Listener uses the [local OAuth registration flow](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) and [streaming Responses API](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference). Access depends on plan and workspace permissions. Requests may consume plan allowance or credits.

Chrome tests cover simulated approval with signed test credentials, reconnecting, removing a registration and starting fresh. A real account must still approve a live session to confirm eligibility. The callback is http://127.0.0.1:5190/auth/callback by default. Only same-machine IPv4 loopback requests are supported. The SQLite database retains the installation ID, registration ID, issued client ID and hashed subject. The access token stays in server memory until disconnect, expiry or restart, for at most one hour. Refresh and ID tokens are discarded. Reconnect to renew. The local flow is disabled on remote deployments.

**Disconnect ChatGPT** ends the session and keeps the local registration for next time. If sign-in keeps failing with the saved account, open **AI setup → Saved ChatGPT registration → Forget local registration** in the same browser. This ends the local session, cancels a pending sign-in and deletes the registration linked to this browser's current cookie. Choose **Continue with ChatGPT** to start a fresh registration. The pilot account, observations, usage ledger and budget remain intact. This does not remove older unlinked records or revoke access at the provider. Manage provider authorization in ChatGPT settings.

## Model reviews

In a radio evidence view, expand **Request an AI review → Preview review prompt** to inspect the exact measurement and instructions before sending. For ChatGPT and key-based providers, Listener displays the token reserve calculated from that prompt and any shortfall against your daily share. This reserve is an estimate. **Check ChatGPT connection** can pick up a local sign-in from another tab without leaving the evidence view. After an account change you must send the request again yourself. Changing providers, switching pilots or closing the review panel clears the prior suggestion and any unsent provider key. A ChatGPT session change or expiry also clears its suggestion and the option to share it. Closing the panel cancels pending reviews. Sent requests may still consume tokens and leave a reserve.

For retained radio hits, Listener shows **Control matches** in the star log and investigation view. Expand the comparison for counts at three frequency tolerances and the errors under three drift predictions. The release build checks these summaries against the archived data. If you enable model reviews, the same numbers accompany the radio measurement. No extra model call is needed. These checks add context without changing scores or candidate status.

If a provider returns an HTTP error with a positive integer in `usage.total_tokens`, Listener counts that usage against the applicable budget. Missing or invalid usage leaves the reserve in place. A failed response cannot supply a review, even if it includes a plausible answer.

The local app checks that the browser returned its sign-in cookie before opening ChatGPT. If that check fails, allow cookies for 127.0.0.1 and retry from a single tab. AI setup shows the local session expiry time. When the session expires, sign in and enable reviews again. A review rejected locally before the request leaves your computer releases its token reserve. When a provider reports usage on an incomplete review, Listener records valid token counts and discards partial text. For ChatGPT, Listener uses the final assistant message when supplied and excludes reasoning and refusal content. Reviews marked incomplete or refused cannot become saved suggestions or follow-up votes. Automatic reviews stop and numerical scans can continue. If usage is unknown, the reserve stays in place.

In **AI setup → Review completed scans**, you can ask for follow-up suggestions on previously screened planet matches without launching new probes. **Published radii** and **Estimated radii** run separately, with the highest-priority systems first. Choose **Planet system** to inspect one system and restrict the request to that target. With **All unreviewed** selected, set **Maximum reviews** above one to preview the ranked list and estimated token reserve for each system. The total is a planning estimate. Each request checks the remaining allocation separately and uses public catalog fields for one system. The provider learns which target you selected. Your private summaries and previous AI reviews stay on this device. The results are suggestions for further measurement and do not estimate the probability of life.

If you select an individual planet system or TESS target before local ChatGPT sign-in, this tab keeps the system name and review type for up to ten minutes. A successful return limits the review to that selection. If it is no longer eligible, the queue stays empty. Choose **Show all review targets** to release the selection. Returning from sign-in sends no review.

From **Log**, select a reviewed system and expand **View original AI prompt** to see the message Listener sent, the completion time on your device and the initial token reserve. For older radio observations, expand **Previous windows** first. The private log download includes this information alongside the requested model, response and any reported usage. Reviews created before this feature retain their original contents. Viewing a saved prompt does not contact the model.

**Radio windows** lets you revisit your validated radio windows that have no private AI review on this device. Choose a maximum count (one by default) and click **Review saved windows**. Flagged windows come first, then the newest. Listener rechecks the archive and reproduces the measurement before each request. It sends public target and measurement details and keeps your pilot name and private log text out of the prompt. Reviews preserve the original log entries and award no extra points.

Under **AI setup → Radio review scope**, choose **This run only** to revisit windows from the latest automatic run in this tab. **This run · No close match** keeps just its flags without close archive matches. Missing comparisons are excluded. Interference remains possible. You can also filter your entire radio history to flags or unmatched flags. Changing scope resets the maximum to one and sends no request. An empty selection stays empty until you change scope or new eligible data arrives. Choose **All windows** to restore the other review targets.

Choose **No control within ±100 Hz** for your whole history or **This run · No control within ±100 Hz** for the latest automated scan. Both keep only cadence windows with at least one retained hit that has no control match within ±100 Hz in the other sequences. You can run the numerical scan with AI off, replay just these windows and inspect the token estimate before deciding whether to send a review. This filter does not rule out interference.

Signing in to ChatGPT locally with a radio filter or an individual window selected saves just the selected window numbers and timestamp in this tab's session storage. Return within ten minutes to see **Selected before sign-in**. That list includes only windows still awaiting review for the current pilot. It excludes new arrivals. The batch maximum resets to one, and automatic reviews stay disabled while this filter is active. Starting a new run or reloading clears it.

If ChatGPT rejects a saved registration, Listener also restores your selection on the retry screen. Check the targets before choosing **Continue with ChatGPT** to register again. This preserves the selection across the retry without authorizing a review. Cancelling authorization discards the saved review selection.

To inspect one observation, select its number under **Window** and click **Replay and preview prompt**. This downloads the archived window, verifies the checksum, compares two numerical implementations and checks the result against your submission. The preview shows the exact next prompt and estimated token reserve without contacting a model. A failed check or insufficient allocation blocks that request. Choose **Flagged first** to return to the full queue. Sending a review repeats the measurement check and requires a separate click.

For multiple windows, set **Maximum reviews** and choose **Replay and estimate batch**. Listener checks each selected window in order and shows the first prompt, individual token reserves and their sum. Cancel at any time. A failed replay identifies the window and blocks that batch until you retry or change the selection. Estimates use no AI tokens. Sending reviews checks each measurement and remaining budget again, so the batch may stop early.

This one-time batch uses your daily allocation (initially 20% of the total you enter). Set **Batch token budget** to give this batch a smaller allowance. Each request must fit both remaining allowances using its estimated reserve. Actual usage can exceed the estimate. Listener stops after an overrun and shows the tokens the provider reported. Provider charges may apply. **Stop reviews** or close the panel to cancel. An interrupted request can retain its token reserve. Future scans still require separate AI approval.

If only part of a previewed batch fits, **Reduce to … reviews** sets the maximum to the number of consecutive targets that fit both estimates, starting at the top of the list. It preserves priority order and sends no AI requests. For radio windows, replay the shorter selection to see its updated estimate. Review the selection before starting.

In **AI setup** or an evidence review, select **Ollama** and choose **List Ollama models** to check the [Ollama model list](https://docs.ollama.com/api/tags) on localhost port 11434. The check sends no measurements, credentials or inference requests. Choose a model explicitly or type its ID. Listener skips entries marked with cloud tags or remote metadata. Confirm the model supports chat and runs locally before sending data. Custom aliases can still route to another service. If the check fails, confirm Ollama is running and permits requests from the Listener origin.

Open an evidence report, expand AI review and supply a model ID. The browser sends the review prompt only after Send. Provider support depends on local CORS configuration, credentials and compatibility with chat completions. The app does not store keys. Reviewers can explicitly share an allowed follow-up category with model ID and provider. These self-reported suggestions are separate from scoring. Never paste secrets into public fields. Provider spending and availability are not verified by the server.

## Hosting status

Run `npm run benchmark` to validate 144 real radio analyses with 24 simulated pilots and check 1,000 conditional status requests with 40 concurrent readers on loopback. The benchmark always uses an in-memory database. The browser schedules its next poll 18 seconds after a successful network read, refreshes on return and uses a pilot-specific ETag. Changes to the network or account invalidate the previous snapshot. This test measures local polling overhead under a fixed workload. It does not establish production capacity.

During an outage, visible tabs space out network checks with randomized delays up to 150 seconds. Hidden tabs skip scheduled checks. Returning to the tab, reconnecting to the internet or choosing **Retry research network** in a radio mode requests fresh state. This check does not restart stopped scans, send a model prompt or reserve a radio window.

After `npm run build:beta`, run `npm run benchmark:shared` for a simulation with 5,000 pilot sessions, 400 first passes and 50 concurrent readers. Add `-- --staggered` to spread a second set of 5,000 polls over 18 seconds across four simulated warm instances. Both tests use an in-memory store and exclude network latency, provider quotas and cold starts.

Up to 64 polls arriving within a 4 ms collection period on one warm instance can share one strongly consistent version check. A poll arriving after a read starts gets a new check. Sessions, history cursors and response headers are evaluated separately for each pilot. When the store confirms the version is unchanged, the instance removes expired reservations locally without downloading the full campaign again. History cursors remain valid. Spaced-out polls may see little reduction in storage requests. Concurrent writes still contend for a single document.

Run `npm run benchmark:writes` after the same build to exercise simultaneous reservations and submissions against an isolated, versioned in-memory store. The benchmark compares 32 overlapping pilots with and without grouping, then processes all 400 windows with four simulated instances and up to 64 concurrent requests. It checks for duplicate credits, missing results and leaked leases. The delay per attempted write is 2 ms. Store traffic counts uncompressed JSON for reads and attempted writes. These measurements do not establish hosting capacity.

After the 400 first passes, 128 simulated pilots compete for the first repeat of one flagged window. The benchmark requires exactly one winner, cancels that lease and checks that a late submission cannot consume a replacement. Three waves of independent pilots then verify every flagged window. Each wave must cover each flag exactly once. The benchmark checks credits, distinct pilots, lease cleanup and the absence of extra work after all repeat slots fill.

The final write benchmark starts with 4,872 sessions and adds 128 simultaneous guests from four simulated addresses. Each guest claims a distinct observation and submits a validated measurement. The test checks that every cookie identifies its intended pilot and that the final store contains 5,000 unique pilots and session hashes.

On the shared beta, up to 32 overlapping requests can share one conditional write during a 4 ms collection period. This covers guest pilot creation without an existing session cookie and established pilots claiming, submitting or stopping work. Guest limits still apply per address and across the entire campaign. Only the requesting browser receives its guest cookie, after the write succeeds. A version conflict discards tentative sessions and results and reruns the group against fresh state. Named account registration and sign-in remain separate. Grouping depends on requests reaching the same warm function instance concurrently. Deployments processing one request per instance still contend on every write. The browser retries explicit write conflicts up to twice for claim, submit and stop. Inference requests are never retried by this mechanism.

The browser asks the shared store for incremental updates with the `X-Listener-Runs` header. It starts with `start` and returns the last cursor on subsequent polls. A cursor identifies an ordered prefix of submitted measurements. When that prefix matches, the server sends only newer submissions along with current reservations, review metadata and pilot identity. The browser computes rankings from the complete list. If earlier data changed, the server sends the full history. Clients without this header still receive the original snapshot and leaderboard.

The browser also sends `X-Listener-Reviews`, initially `start`, then the last `reviewCursor`. A matching cursor lets the browser keep its public follow-up votes when other pilots launch probes. A response with `reviews: null` reuses that exact list. Any edit or removal sends a complete replacement array, including an empty array when the last vote disappears. The browser restarts both lists if a response requests reuse without a matching local copy.

Run `npm run test:browser` after the same build to exercise desktop and mobile views using an installed Chrome browser. Set `LISTENER_BROWSER=msedge` for Edge. The tests start an isolated in-memory server, intercept model requests, block external and public relay traffic, and exercise consent, stop controls, verification and numerical replay. They use the downloaded archive and a temporary browser profile.

The sign-in test follows a simulated signed return through the first autonomous review. It checks that reconnecting sends no review, then opts in with a 25,000-token daily estimate at the default 20% share. A simulated 91-token receipt leaves 4,909 tokens available and releases the reservation. This tests local accounting without using a participant’s account. Live plan access still requires a successful sign-in.

The public pilot campaign uses Netlify Functions and a strongly consistent Netlify Blobs store. The shared campaign uses conditional writes with retries. Production and draft stores are separate. This is intended for a finite campaign, up to 5,000 pilot records and 400 primary windows. The free hosting quota can pause the service. This setup has not been load-tested for large events. Backups, account recovery and abuse moderation need additional work before scaling.

At capacity, the shared beta can replace unused guest records to admit new pilots. A record qualifies only when it contains just a generated guest name, has no live session or probe, and has never submitted a measurement or review in the campaign. Accounts, teams and other profile fields are preserved. Each conditional write rechecks eligibility after a conflict and replaces only as many empty records as the successful arrivals require. When all slots are in use, new arrivals still receive a capacity error.

Run `npm run build:beta` for the static observations, source archive and private measurement references. Run `npm run test:beta` for collision and database tests. The generated .generated directory stays outside the public static directory. The site deploy uses netlify.toml. Forks should change the production hostname check in netlify/functions/network.mjs, the GitHub links and privacy contact. Never upload local databases, worker sessions or API keys. Use pseudonyms. Review hosted privacy terms before inviting participants.

For the alternate PostgreSQL service, apply postgres.sql once to a new, isolated database and configure LISTENER_POSTGRES_URL as a private function environment variable. Use a different database for each preview and production. Do not switch a live campaign without migrating its data. The local PostgreSQL tests use PGlite. No managed database is required for the default beta.

The local Node preview uses SQLite WAL (listener.sqlite). HOST, PORT and LISTENER_DB are configurable. Keep the listener private. ChatGPT plan sign-in requires the local IPv4 loopback installation. Pilot names, observations and sessions are independent between local and hosted servers. Set LISTENER_ORIGIN to the beta HTTPS URL in the CPU worker to contribute to the public leaderboard.

### Back up and recover a local research network

Run `node backup.mjs` from the local app folder with Node 24. The server can stay online. The command reads one committed snapshot of `listener.sqlite` or the database selected by `LISTENER_DB`. The portable launcher always uses its own `listener.sqlite`, so clear any unrelated override first. Each run creates a new `listener-backup-…` folder beside the database and checks SQLite integrity and a SHA-256 digest.

**Keep the folder private.** It contains unencrypted pilot names, password salts and hashes, memberships, historical team credit, measurements and saved reviews. Store a separate copy on encrypted storage with restricted access. Sessions, pending assignments and ChatGPT registrations are excluded. Browser logs, browser settings, worker session files, telescope recordings and the hosted beta are outside this backup.

1. Check a trusted copy with `node backup.mjs --check BACKUP_FOLDER`, replacing the last argument with the folder path. The checksum detects accidental changes. Anyone with write access could replace both files.
2. Extract the same Listener release to a fresh private folder. Before the first launch, copy only the verified backup's `listener.sqlite` into that new folder. Leave the original database and any WAL files together and untouched.
3. Stop the old local server to free the port. Run `node listener.mjs` in the new folder. Check History and the leaderboard against the backup counts. Registered pilots can sign in again. Guest work retains attribution, but old guest sessions cannot reclaim their identity. Reconnect ChatGPT separately if desired.

### Supabase option

Supabase hosts PostgreSQL. The optional database adapter uses a private schema named listener with row-level security enabled, revoking public, anon, authenticated and service_role access. Use the migration owner from the server only, keep the schema out of the Data API, and use a verified TLS connection. Do not put a password, pooler URL or service key in a browser variable. See the [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres) and [Data API guidance](https://supabase.com/docs/guides/database/hardening-data-api). Pilot accounts use the app’s hashed sign-in flow independently of the database host.

## Data

This research makes use of the NASA Exoplanet Archive, which is operated by the California Institute of Technology, under contract with the National Aeronautics and Space Administration under the Exoplanet Exploration Program.

[Composite parameter definitions](https://exoplanetarchive.ipac.caltech.edu/docs/API_PS_columns.html) · [Repeat the TAP query](https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=select+hostname,ra,dec,sy_dist,sy_pnum,st_teff,st_spectype,pl_name,pl_orbsmax+from+pscomppars+where+sy_dist%3C25+order+by+sy_dist&format=json)

stars.json is a snapshot from December 13, 2026 Pacific time. It contains 426 planet records grouped under 253 distinct host names. The distance cut applies to planet records. This is not a census of every star within 25 parsecs. A host uses the first matching record for its displayed properties. Map coordinates convert right ascension, declination and distance to Sun-relative Cartesian light-years, then apply rotation and orthographic projection. Distances use a logarithmic scale on the map. Stars may overlap at this scale. The procedural galaxy is decorative and has no coordinate alignment. Stellar artwork, orbital spacing and orbital phases are illustrative.



## Optional container build

The staging Dockerfile runs the offline installation check as the unprivileged runtime user during the build. Docker execution remains unverified here. Build with `docker build -t listener-1379 .` and run with `docker run --rm -p 127.0.0.1:5190:5190 -v listener-state:/state listener-1379` after stopping any local server on the same port. Use the local Node app outside Docker for ChatGPT sign-in.

The private volume keeps accounts, results, the worker session and the verified HIP 35136 recording between runs. The first download needs outbound HTTPS. Set `LISTENER_RECORDING` to choose a different recording path with an existing parent directory. Concurrent jobs can share the recording. Give independent workers separate `WORKER_SESSION` paths. The cache uses a hard link to publish a complete download without replacing an existing file. On filesystems without hard links the process can use the verified bytes in memory. A conflicting file with an incorrect checksum is preserved and stops analysis. Write cluster results to a mounted path such as `/state/results`.
