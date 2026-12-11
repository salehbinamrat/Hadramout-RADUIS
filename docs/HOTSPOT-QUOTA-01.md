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
