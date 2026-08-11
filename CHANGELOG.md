# Changelog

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
