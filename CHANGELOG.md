# Changelog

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
