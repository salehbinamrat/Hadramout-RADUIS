#!/usr/bin/env python3
"""Candidate transformation for FreeRADIUS 3.2 MySQL accounting queries.

Only reviewed active fallback/update queries are changed. Fail on unknown
layout, never overwrite a live config file. Lab qualification only.
"""
import argparse
import re
from pathlib import Path

EVENT = "${....event_timestamp}"
EPOCH = "${....event_timestamp_epoch}"

def once(pattern, replacement, source):
    result, count = re.subn(pattern, replacement, source, flags=re.I | re.M)
    if count != 1:
        raise ValueError(f"unexpected query layout for {pattern}: {count}")
    return result

def rewrite_section(section, kind):
    # Match active query assignments only, not -query or commented alternatives.
    pattern = r'(?m)^([ \t]*query[ \t]*=[ \t]*")([\s\S]*?)("[ \t]*$)'
    changed = 0
    def transform(match):
        nonlocal changed
        sql = match.group(2)
        if not re.search(r"WHERE\s+AcctUniqueId\s*=", sql, re.I):
            return match.group(0)
        if not re.search(r"\bUPDATE\b", sql, re.I):
            return match.group(0)
        changed += 1
        if kind == "start":
            for column in ("acctstarttime", "acctupdatetime"):
                sql = once(rf"(\b{column}\s*=\s*)"+re.escape(EVENT),
                           lambda m: m[1]+f"COALESCE({column}, {EVENT})", sql)
        if kind in ("interim-update", "stop"):
            for column, direction in (("acctinputoctets", "Input"), ("acctoutputoctets", "Output")):
                expr = r"'%\{%\{Acct-"+direction+r"-Gigawords\}:-0\}'\s*(?:\\\s*)?<<\s*32\s*\|\s*'%\{%\{Acct-"+direction+r"-Octets\}:-0\}'"
                sql = once(r"(\b"+column+r"\s*=\s*)("+expr+r")",
                           lambda m: m[1]+f"GREATEST(COALESCE({column}, 0), ({m[2]}))", sql)
            expr = r"%\{%\{Acct-Session-Time\}:-NULL\}"
            sql = once(r"(\bacctsessiontime\s*=\s*)("+expr+r")",
                       lambda m: m[1]+f"COALESCE(GREATEST(acctsessiontime, {m[2]}), acctsessiontime, {m[2]})", sql)
        if kind == "interim-update":
            # The first assignment captures the old timestamp for interval math.
            sql = once(r"(\bacctupdatetime\s*=\s*)"+re.escape(EVENT),
                       lambda m: m[1]+f"CASE WHEN acctstoptime IS NOT NULL THEN acctupdatetime ELSE GREATEST(COALESCE(acctupdatetime, {EVENT}), {EVENT}) END", sql)
            # A delayed packet must not produce a negative interval or age a closed session.
            interval = re.escape(EPOCH)+r"\s*-\s*\\\s*UNIX_TIMESTAMP\(@acctupdatetime_old\)"
            sql = once(r"(\bacctinterval\s*=\s*)("+interval+r")",
                       lambda m: m[1]+f"CASE WHEN acctstoptime IS NOT NULL OR {EVENT} <= @acctupdatetime_old THEN acctinterval ELSE GREATEST(0, {m[2]}) END", sql)
        if kind == "stop":
            sql = once(r"(\bacctstoptime\s*=\s*)"+re.escape(EVENT),
                       lambda m: m[1]+f"COALESCE(acctstoptime, {EVENT})", sql)
        return match[1]+sql+match[3]
    result = re.sub(pattern, transform, section)
    if changed != 1:
        raise ValueError(f"expected one reviewed {kind} UPDATE, got {changed}")
    return result

def rewrite_reboot(accounting):
    # The packaged Accounting-Off references this same Accounting-On query.
    # Never close a session whose last update is newer than the NAS event.
    # Preserve an already reported larger session time.
    m = re.search(r'(?m)^\t\taccounting-on\s*\{', accounting)
    if not m:
        raise ValueError("missing NAS event block")
    close = re.search(r'(?m)^\t\t\}', accounting[m.end():])
    if not close:
        raise ValueError("missing NAS event close")
    end = m.end()+close.end()
    section = accounting[m.start():end]
    expr = r"'" + re.escape(EPOCH) + r"'\s*\\\s*-\s*UNIX_TIMESTAMP\(acctstarttime\)"
    section = once(r"(\bacctsessiontime\s*=\s*)("+expr+r")",
                   lambda x: x[1]+f"GREATEST(COALESCE(acctsessiontime, 0), GREATEST(0, {x[2]}))", section)
    section = once(r"(\bAND acctstarttime <= )"+re.escape(EVENT),
                   lambda x: x[0]+" \\\n\t\t\t\tAND (acctupdatetime IS NULL OR acctupdatetime <= "+EVENT+")", section)
    return accounting[:m.start()]+section+accounting[end:]

def rewrite(source):
    # Work exclusively in the accounting block, preserve all other SQL.
    start = re.search(r"(?m)^accounting\s*\{", source)
    end = re.search(r"(?m)^post-auth\s*\{", source)
    if not start or not end or end.start() <= start.start():
        raise ValueError("unknown accounting block")
    accounting = rewrite_reboot(source[start.start():end.start()])
    sections = list(re.finditer(r"(?m)^\t\t(start|interim-update|stop)\s*\{", accounting))
    if [m[1] for m in sections] != ["start","interim-update","stop"]:
        raise ValueError("unknown accounting event sections")
    for m in reversed(sections):
        # The event block's close has the same two-tab indentation.
        close = re.search(r"(?m)^\t\t\}", accounting[m.end():])
        if not close:
            raise ValueError("missing event close")
        last = m.end()+close.end()
        accounting = accounting[:m.start()]+rewrite_section(accounting[m.start():last],m[1])+accounting[last:]
    return source[:start.start()]+accounting+source[end.start():]

def main():
    p = argparse.ArgumentParser()
    p.add_argument("source", type=Path)
    p.add_argument("output", type=Path)
    args = p.parse_args()
    if args.source.resolve() == args.output.resolve() or args.output.exists():
        p.error("output must be a new separate file")
    updated = rewrite(args.source.read_text())
    with args.output.open("x") as out:
        out.write(updated)

if __name__ == "__main__":
    main()
