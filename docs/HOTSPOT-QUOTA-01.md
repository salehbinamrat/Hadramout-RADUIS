# HOTSPOT-QUOTA-01 — isolated policy calculation (draft; #92)

Scope: pure arithmetic and regression tests only. Not an enforcement change and not a release candidate. The branch inherits #91's current commit and targets main to trigger CI; do not merge this draft until the parent is reconciled and the following acceptance gates are proven.

- Existing profile stores bytes as BigInt; null alone means unlimited. Existing UI uses 1024-based GB; fixture uses GiB and rounds 1.46 GiB down to whole bytes. Keep monthly duration equal to 30 days as existing code; review legacy expiry before correction.
- Existing generation and resync emit Session-Timeout from validity and omit quota/use duration. Authorization currently checks expiry only; REST is non-fatal and called before SQL. Prove final packet precedence and fail-closed behavior for managed vouchers without breaking PPPoE. No authentication bypass.
- Wire policy into creation/resync/reconnection with authoritative cumulative accounting; test deduplicated start/interim/stop, lost stop, active concurrent sessions and aggregate enforcement. Do not give each simultaneous session a new full balance. Establish correct behavior for exact 4 GiB and larger on v6/v7.
- First successful auth activates once; historical inconsistent dates require auditable correction with backup and without changing usage or accounting.
- Validate all three authentication modes and all three field plans through actual FreeRADIUS and isolated RouterOS; compare Access-Accept, Hotspot active state and status page. Verify RADIUS vs local login path and legacy/new portal. Do not use production NAS, Starlink or User Manager.
- Real RADIUS attributes: https://manual.mikrotik.com/docs/authentication-authorization-accounting/radius/ and https://manual.mikrotik.com/docs/authentication-authorization-accounting/hotspot-captive-portal/hotspot-customisation/.

## Release evidence

Record exact candidate SHA, actual FreeRADIUS reply type and numeric policy attributes (no credentials), cumulative SQL accounting before and after reconnect, RouterOS version and active-session limits, and actual subscriber status page values. Distinguish missing data from unlimited. No production-approved release if a required check is skipped, failed, or reports a different head. Review any historical correction as a non-destructive dry run first.

## Reference-driven engineering audit — 2026-12-11

Selected source files were inspected directly through GitHub. Identifiers below are file blob SHAs (not commit SHAs). No external source code was copied. License metadata is preliminary, not a legal clearance.

| Reference | Inspected source | Finding / local acceptance |
| --- | --- | --- |
| [SALFANET](https://github.com/mikrotikscript/salfanet-radius) | frontend/src/server/services/hotspot.service.ts (9f39d0eb84c6350482423cef94cf6c96a3a339d7), frontend/src/app/api/radius/authorize/route.ts (b0e70665dfd79085d993198bbe1ac7fda84c1ea4) | Inherited validity-only Session-Timeout and credential override; #91 removes override, quota runtime remains pending. |
| [ISPGrid](https://github.com/ispgrid/ispgrid), MIT metadata | app/Actions/Radius/SyncAccountToRadius.php (db64cc7f7db5b43ec65f9409c187b5728ab03dc0), app/Actions/Customers/RenewCustomerService.php (4ffbe0ad9bb51e3c1b35a16521ae06ccdf2bd856) | Lock/re-read activation and expiry, preserve validity in resync. Independent conditional UPDATE in local post-auth and concurrent callback fixture; financial atomicity and cross-path activation still need work. |
| [ToughRADIUS](https://github.com/talkincode/toughradius), MIT metadata | internal/radiusd/plugins/accounting/handlers/update_handler.go (2dda77df7f1389a7ca4f9e321cb4551690b1bb5c) | Combines 32-bit octets and gigawords into wider counters. Validate real SQL accounting against exact 4 GiB, >4 GiB, replay and reconnect; pure policy is not proof of runtime enforcement. |
| [Mikhmon V3](https://github.com/laksa19/mikhmonv3), GPL-2.0 metadata | hotspot/generateuser.php (25eb2c32eaf86c5c7bb36be38e3f89ce80a6888e) | Separate limits for uptime and bytes, single-code credential pair; implement via RADIUS not direct local-user writes. |
| [RADIUSdesk](https://github.com/RADIUSdesk/rdcore), GPL-3.0 metadata | cake4/rd_cake/src/Controller/VouchersController.php (9ade074f2a4982996973e8492ea53573e3edf418) | Voucher generator; deeper policy/printing audit remains. |

Other references remain available for targeted gap analysis. No claim of full review of the 67-entry shared reference index or execution of upstream tests. Do not import code or change the current SALFANET/Next.js/MariaDB architecture on the basis of this review. Prioritize auth and limits before broader functions. Preserve existing expiry on inconsistent historical records; identify them by an audited read-only report before proposing repair.
