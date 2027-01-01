# Changelog

## Unreleased

### Documentation
- Added a [restore guide](README.md#从-github-恢复项目) for the default `jbb_lite` branch. It explains how to rebuild from the lockfile, reload the unpacked extension and check existing data without initiating a check-in or a price protection claim.
- Clarified what GitHub does not restore: local screenshots, generated files and the Chrome profile's extension data. Keep the existing extension ID, profile and load path when preserving history. The legacy full extension remains on `master`.
- Documentation only. The current extension release remains **2.3.0**.

## Ver2.3.0  2026-12-12

### Added
- **Check-in recovery:** After a page reload or Chrome worker restart, the extension can resume the same check-in and verify the balance without starting a second run. The popup shows completion as soon as the record is saved, even if the history list is still loading.
- **Price protection safeguards:** The extension checks previous applications and the current order details before submitting. If it cannot read the application history, it skips submission. Orders for the same product share one price lookup.
- **Check-in history protection:** If a new result replaces the record you selected for deletion, the popup keeps the newer record and tells you it changed.

### Changed
- Centralized task identity, daily eligibility and result completion in the offscreen run ledger. Split worker message forwarding and page handshakes from Chrome event wiring. Keep migrations on the startup path while warming UI caches independently.
- Separated sign-in result delivery, order DOM readers, protection applications and popup snapshot reconciliation. Added dependency direction checks for JavaScript and Vue modules.

### Fixed
- Prevented overlapping page replies, verification alarms and worker connection failures from writing conflicting results. Publish balances only after the daily record commits. Recheck the page after focus changes and bound result retries.
- Restricted page reports by sender, frame and task identity. Preserve pending alarms during updates, and close only the original matching task tab, never the entire window.
- Route product prices to the requesting document. Check price differences in cents, skip submissions when history is unavailable, and revalidate controls after asynchronous lookups.
- Prevented late UI reads and deletes from replacing or deleting a newer daily result. Keep order errors separate from check-in errors.

### Verification
- All 155 automated tests and the production build pass. No new permissions, dependency changes, schema migration, balance reset or schedule changes. Tests use simulated pages and Chrome messaging, not live account actions.

## Ver2.2.4  2026-11-23

### Fixed
- Reattach a managed bean task on a completed Chrome tab navigation when the replacement document does not fetch its own task settings. Resume only the current unfinished run on the expected bean page, with a bounded top-frame handshake and without resetting the original deadline or confirmation state.
- Acknowledge a bean result once its record is saved, independently of history-list refresh and notification delivery. Coalesce duplicate in-flight submissions and acknowledge delivery retries without rewriting the completed record. The popup can stop waiting on the durable acknowledgement instead of requiring the list broadcast.
- Distinguish a known login redirect, a still-loading page, and a missing result after startup. Keep permissions, schedules, historical balance snapshots and the requirement to compare balances across two page loads unchanged.

### Verification
- Reproduced missing continuation after navigation and a saved result blocked by a stalled history-list refresh. Added coverage for a transient missing receiver, a single click across a replacement document, duplicate delivery, a login redirect during confirmation, and popup completion without a list broadcast.
- All 108 tests and the production build pass; package, lockfile, source manifest and generated manifest agree at 2.2.4.
- Historical logs establish a completed first handshake and a missing final acknowledgement; they do not identify which path occurred on 2026-11-23. No live account sign-in performed.

## Ver2.2.3  2026-11-09

### Fixed
- Reproduced premature closure when the content receiver appears after 35 seconds. Immediate connection errors previously exhausted the fixed retries after only 15.75 seconds, before a slow document_end injection could occur.
- Give bean startup an independent 60-second deadline with bounded two-second messages. Preserve the full 180-second result budget after handshake; align caller watchdogs and verification/cleanup alarms at five/five/six minutes.
- Query the durable result before reporting startup failure. Diagnose loading, completed-but-unconnected, and JD login-redirect states separately. No extra injection, forced reload, permission expansion or history reset.

### Verification
- Added slow-receiver, navigation-diagnostic and lost-handshake/durable-result regressions. Historical logs establish a missing receiver, but do not prove whether those specific days involved slow navigation, login redirection, or blocked injection.
- All 103 tests, production build and diff checks pass; package, lockfile and source/generated manifest versions agree at 2.2.3.
- No live account sign-in performed. Reload the newly built dist to use V2.2.3.

## Ver2.2.2  2026-10-22

### Fixed
- Recheck the current visible balance before declaring a page deadline failure. A delayed callback gets one bounded stability-read window, not a restarted phase or an extra confirmation click.
- Bind confirmation metadata, page startup acknowledgements, and result delivery to the same run token. Resolve managed task identity before resuming after navigation; ordinary JD pages no longer start sign-in from leftover session metadata. Reject stale results without relabeling them or closing the active task window.
- Age confirmation metadata from its own phase start, not task creation. Preserve the original baseline when focus causes the sign-in button to rerender; commit click state only after revalidating the target and initial balance. Catch asynchronous preparation/reload errors.
- Read the currently rendered integer bean balance, never an undated JD storage cache. Exclude hidden ancestors, cash-equivalent containers, and decimal fragments from fallback parsing; zero visible beans remains valid.
- Bound each startup handshake to two seconds and start the full result-wait budget after a matching acknowledgement. Check policy inequalities in regression tests so startup, page reading, result delivery, and outer watchdogs cannot silently overlap again.

### Verification
- Reproduced ten failing regressions before their respective fixes: stale caches and run identities, early confirmation expiry, delayed initial/confirmation callbacks, detached retry buttons, false startup acknowledgement, missing startup replies, premature worker cleanup, and relabeled stale results.
- Expanded coverage from 82 to 98 tests, including independent content-instance replacement across initial recovery, sign-in, and confirmation recovery; permanently blank pages; unchanged balances; asynchronous DOM errors; and cash/hidden-node parsing.
- All 98 tests, the production build, and `git diff --check` pass. Package, lockfile root, source manifest, and generated `dist` manifest are aligned at 2.2.2.
- Retain daily balance history, notification formatting, fixed schedules, and existing database/reset markers. No new permissions, dependencies, or account operations. The user's live loading/verification was for V2.2.1; V2.2.2 requires reloading this checkout's newly built `dist`.

## Ver2.2.1  2026-10-22

### Fixed
- Start the initial balance-reading budget when the page task begins inspecting, rather than at the worker's task-creation timestamp. Slow window creation/navigation can no longer expire that budget before the first balance read.
- Refocus and reopen the initial page once after 15 seconds without a balance. Retain the original phase deadline and run identity across that recovery; never click sign-in before obtaining a stable baseline or loop on failed reloads.
- Clear initial recovery metadata when transitioning to post-click confirmation or acknowledging a result, and reject recovery metadata from another task run.

### Verification
- Inspected the live JD page: its integer balance node currently renders 683 beans separately from the ¥6.83 cash equivalent and matches the existing selector. A selector change is not supported by this observation; the historical failure's exact page/network state is unavailable.
- Added regressions for a task created 65 seconds before inspection, bounded first-page recovery, a recovered baseline, retained deadlines, and stale recovery identities. The existing late-balance test now models the recovered initial page.
- All 82 tests pass. Production build and `git diff --check` pass; package, source manifest, and generated `dist` manifest are aligned at 2.2.1.
- Chrome's browser access policy blocks extension-internal pages in this session, so extension reload and an end-to-end account sign-in remain unverified here.

## Ver2.2.0  2026-10-13

### Changed
- Split the four runtime entrypoints into dependency-injected worker, background, service, repository, content, and popup modules. Extract bean/order rules and a shared protocol/timing policy; retain the existing IndexedDB schema, settings keys, history reset marker, and daily balance calculations.
- Separate the popup controller and view models from three presentation components. Keep the existing check-in-first layout, fixed schedules, manual sign-in, and failure-only bean notifications.
- Replace source-rewriting test harnesses with native ESM tests and document module ownership and compatibility invariants in `ARCHITECTURE.md`. No new dependencies or expanded manifest permissions.

### Fixed
- Preserve pending daily alarms on worker cold starts and persist task-page context outside worker globals. Coalesce concurrent task requests and correlate result/verification handling by run token so stale callbacks cannot overwrite newer runs.
- Serialize order read/modify/write operations in transactions and snapshot publication by channel; preserve updated product logs and avoid stale popup initialization responses replacing fresh state.
- Bound message callbacks and arm the popup watchdog before dispatch. Validate caller origins, remove the arbitrary settings read/write API, and restrict price-application access to validated business keys.
- Correlate product-frame results by request ID, bound frame concurrency and lifetime, and prevent duplicate price-application clicks. Limit response-header changes to product frames initiated by the extension instead of other websites.

### Verified
- All 77 native regression, integration, and module-boundary tests pass, including the 29 existing sign-in regression cases. Integration tests exercise the worker/offscreen/repository/popup routes and reject private-command bypasses.
- Production build and `git diff --check` pass. Reloaded V2.2.0 from this checkout's `dist` and checked both popup panels; the existing 584-bean balance, 12 daily beans, 79 accumulated beans, and historical records remain intact. No new sign-in or price-protection claim was triggered during this architecture review.

## Ver2.1.8  2026-10-13

### Fixed
- Remove the 30-poll cutoff and give post-click balance confirmation its own 60-second budget, rather than spending it on the initial page load. Retry reloads retain that confirmation deadline.
- Read only stable integer bean counts, excluding the cash-equivalent container and its children. Do not discard a valid bean count just because JD's cash text has not updated yet.
- Refocus the confirmation page and reopen it at most once after 15 seconds without a balance; preserve the original baseline and click count and do not repeat sign-in merely because balance loading failed.
- Increase worker result waiting to 180 seconds and move verification/cleanup fallbacks to 4/5 minutes so they cannot preempt the two page budgets and acknowledged result retries.

### Verified
- Reproduced four false-negative paths against V2.1.7 and added tests for slow confirmation, stale cash text, separate phase budgets, bounded reload recovery, late clicking, focus-message loss, and delayed worker acknowledgement. All 29 regression tests pass.
- JD's live ledger shows today's sign-in already granted 12 beans at 09:23:51, raising the balance from 572 to 584. An authorized manual reread corrected today's false failure record; new-reward confirmation remains covered by regression tests rather than a second reward claim.
- Production build passes. Reloaded V2.1.8 from this checkout's `dist` and verified the manual refresh completes, closes the task window, and updates today's record to a 584-bean balance, 12 daily beans, and 79 accumulated beans.

## Ver2.1.7  2026-10-11

### Fixed
- Focus the bean task window before its first balance read, removing the deadlock where balance loading required focus but focus was deferred until after the balance was available.
- Enforce a 60-second page deadline across reloads, including the sign-in-button-present/balance-missing path; handle zero balances, blocked storage, and page inspection errors explicitly.
- Reject sign-in reward numbers as balance candidates while the account balance is still loading.
- Reject JD's cash-equivalent container (for example “可抵 ¥5.70”) as a bean-count source; check the adjacent cash value for incomplete rendering and require a stable balance before saving or clicking.
- Bound page message waits and retry lost result acknowledgements without changing the result payload or repeating sign-in.
- Acknowledge durable results independently of failure-notification delivery, and query the saved result before recording a worker timeout.
- Restore the previous window during worker cleanup and prevent failed content-script startup from being marked already-started.

### Verified
- Added regression coverage for the reproduced stalled balance loop, message loss, focus lifecycle, storage errors, strict two-load balance comparison, and failed notification delivery.
- Live verification identified the real balance as 570 while the old selector could truncate “¥5.70” to 5; added coverage for cash/count confusion and partially painted balances.
- All 21 regression tests and the production build pass. Reloaded V2.1.7 from this checkout's `dist` and verified the manual task returns a saved result, closes its window, and displays today's completed state with the correct balance of 570. JD had already completed today's sign-in, so no second reward was claimed.

## Ver2.1.6  2026-09-25

### Fixed
- Keep the JD task window focused through the post-sign-in reload so the bean widget can initialize and return the authoritative balance confirmation.
- Restore the previously focused window only after the confirmation result has been persisted and acknowledged.

## Ver2.1.5  2026-09-22

### Changed
- Reset bean check-in records, historical balance snapshots, cached messages and accumulated gains once on first load; preserve a valid current-day snapshot as the new baseline when available.
- Keep order data and daily scheduling intact. The first day starts at zero accumulated gains without inventing a previous-day balance.
- Wait for startup cleanup before processing task results so fresh check-ins cannot race with the reset.

## Ver2.1.4  2026-09-01

### Fixed
- Fixed intermittent bean sign-in failures where JD rendered the widget in the unfocused task window but ignored the synthetic sign-in click.
- Briefly focus the temporary task window while JD processes the click, then restore the user's previously focused Chrome window.
- If a reopened page is still unsigned and its balance is unchanged, retry the focused click up to three times while retaining the strict before/after balance success criterion.

### Verified
- The reported 09:00 attempt left the balance at 426 with no reward entry. Opening the same page in an active Chrome tab completed sign-in at 23:43:37, added 2 beans, and raised the current balance to 446.

## Ver2.1.3  2026-08-22

### Fixed
- Fixed the 09:00 bean task repeatedly timing out because JD does not initialize its sign-in widget in an inactive background tab.
- Run bean sign-in in a small unfocused task window, keep it alive through the two-load balance comparison, and close it only after the persisted result is acknowledged.
- Prevented a late manual-task callback from starting a second popup timeout after the result message had already completed the UI state.

### Verified
- Live JD records showed no 09:00 sign-in on August 19–22, while opening a visible page immediately completed the V2.1.2 two-load flow and increased the balance from 910 to 912 at 10:39:48.

## Ver2.1.2  2026-08-18

### Fixed
- Replaced the one-shot page-to-background task discovery with a worker-to-page start handshake and retries, so fixed tasks cannot silently remain idle in a newly opened background tab.
- Allowed JD Bean controls to be detected in inactive task tabs without requiring painted client rectangles, while still rejecting elements hidden by CSS.
- Kept retrying page task discovery as a fallback for normal user-opened JD pages and prevented duplicate starts in the same page.
- For a newly triggered sign-in, read the balance before clicking, reopen the page once, and only confirm success when the second balance is higher; an already-signed page still refreshes its current balance without clicking again.

## Ver2.1.1  2026-08-17

### Changed
- Swapped the lower navigation so check-in records appear on the left and open by default, with recent orders on the right.

### Fixed
- Fixed successful JD Bean sign-ins being recorded as failed when the page result message was lost before the offscreen business layer acknowledged persistence.
- Added acknowledged result retries and a short verification grace period so the 09:02 timeout does not overwrite a result still being saved.

## Ver2.1.0  2026-08-11

### Changed
- Rebuilt the Lite runtime around explicit boundaries: the service worker owns Chrome APIs, the offscreen document owns business/data orchestration, and focused content modules own JD page automation.
- Reduced the persistent data model to recent orders and JD Bean check-in records; upgrades remove the obsolete task-log table and non-bean messages.
- Replaced the legacy generic Chrome API proxy and task stack with two fixed daily alarms and a small explicit message protocol.
- Isolated JD Bean balance-snapshot calculation from DOM automation while preserving silent success, failure-only Chrome notifications, and manual refresh behavior.
- Made concurrent product-price lookups route by SKU and source tab instead of sharing one global price-protection page reference.

### Removed
- Removed legacy settings, auto-login/password handling, first-run guide, promotion/support UI, task-frequency/rate-limit code, price-chart scripts, mobile touch scripts, audio, unused images, and obsolete build dependencies.
- Removed unused content-script access to JD Home and Passport pages and the unused `storage` permission.

### Verified
- Production build completes without warnings and generates only the four Lite JavaScript bundles plus required pages, rules, jQuery, and four icons.

## Ver2.0.2  2026-08-10

### Fixed
- Fixed manual JD Bean sign-in remaining in the running state after the current JD sign-in widget moved today's completed marker to `.node.prev.sign-in` and advanced `.node.current` to “明天”.
- Prevented an already-completed daily sign-in from clicking the widget's persistent image button again and timing out as failed.

## Ver2.0.1  2026-08-10

### Added
- Added a manual JD Bean sign-in action, live bean-balance display, and a dedicated sign-in record list with per-record deletion.

### Changed
- Sign-in records now show the date, daily balance difference, cumulative balance gains, and current bean balance; the bold prefix ends after the cumulative value.
- Successful JD Bean sign-ins update the Lite UI silently, while failed sign-ins send a Chrome notification.

### Fixed
- A JD Bean result is only considered successful when the page returns a valid current balance.
- Daily and cumulative bean gains continue to use saved daily balance snapshots only, with each day's gain calculated as today's balance minus yesterday's balance.

## Ver2.0.0  2026-08-10

### Changed
- Launched the new `京保保Lite` edition with only daily JD Bean sign-in and recent-order price protection.
- Replaced configurable task frequencies with fixed browser-local schedules: JD Bean sign-in at 09:00 and order/price-protection refresh at 10:00.
- Rebuilt the popup as a compact single-screen dashboard with no settings tab, showing sign-in state, refresh state, recent orders, current prices, price differences, and a direct price-protection action.
- Removed the cart price-drop task, promotion collection, product price-chart injection, mobile touch emulation, and first-run guide from the Lite runtime bundle.
- Reduced production output to the four required extension bundles and disabled production source maps.

### Preserved
- Retained daily JD Bean balance snapshots and cumulative gain notifications.
- Retained automatic order price checks and automatic price-protection submission for eligible price drops.

## Ver1.15.13  2026-08-10

### Fixed
- Fixed daily JD Bean sign-in being reported as failed after the page switched to the `continuity-sign` success marker.
- Removed the duplicate synthetic click on the JD Bean sign-in control while retaining pointer-event compatibility for the current JD sign-in SDK.

## Ver1.15.12  2026-08-04

### Changed
- Daily JD Bean sign-in notifications now use daily balance snapshots to show the signed-in date, cumulative beans gained, yesterday's balance, today's balance, and today's gained beans.

### Fixed
- Removed legacy same-day reward fallbacks so the JD Bean notification uses the balance-difference algorithm consistently.

## Ver1.15.11  2026-07-09

### Changed
- Removed the purchase confirmation protection feature and its product-page dialog behavior.
- Removed the setting for disabling recent-order links and kept recent-order product links as normal JD item links.
- Added a dedicated price-drop notification tab in the popup so cart price-drop records are visible.
- Made extension version generation use `package.json` as the default source of truth.

### Fixed
- Fixed popup notification rendering when saved message content is plain text instead of structured product data.
- Fixed cart price-drop notices so they also trigger browser notifications.
- Fixed cart price-drop task matching so all `cart.jd.com` paths can run the checker instead of timing out as failed.
- Fixed the price-drop tab so it only shows real product price-drop notices, not cart-check runtime failure records.
- Hardened cart item detection across old and newer JD cart DOM structures and marked real price-drop messages as successful.
- Fixed invalid link targets and invalid iframe dimension attributes.
- Fixed settings confirmation UX so the saved toast is only shown after a setting is persisted.
- Preserved unrelated unread notification counts during bean-checkin data cleanup.
- Aligned source and generated manifest versions with the package version.

### Verified
- Production webpack build completes successfully; remaining output is existing bundle-size warnings only.
- Residual scans show no leftover removed-feature keys, stale version defaults, invalid iframe sizes, or bad link targets.

## Ver1.15.10  2026-06-11 

### Fixed
- Restored MV3 service-worker routing for legacy messages that use `text` instead of `action`, including settings, login, popup buttons, and price-protection settings.
- Prevented the offscreen background document from racing service-worker proxy responses for Chrome API control messages.
- Hardened task lookup so removed or unknown task IDs return a suspended placeholder instead of throwing.
- Guarded content-script calls to removed legacy task handlers to avoid crashes on matching JD pages.
- Fixed JD product price parsing issues, including unsafe SKU URL matching, incorrect jQuery `.each()` callback usage, undeclared presale variable handling, and mobile original-price precedence.
- Added direct synchronization from `https://order.jd.com/center/list.action` into the existing recent-orders database, including order ID, time, SKU, item name, image, quantity, and price extraction.
- Fixed price chart error handling so disabled or failed chart requests show retry UI instead of throwing undefined-variable errors.
- Replaced deprecated `chrome.extension.getURL` usage with `chrome.runtime.getURL`.
- Fixed financial coin reward parsing by wrapping DOM nodes before using jQuery methods.

### Verified
- Production webpack build completes successfully; remaining output is existing bundle-size warnings only.
