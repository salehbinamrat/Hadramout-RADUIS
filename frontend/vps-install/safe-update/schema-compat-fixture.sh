# CI-only schema compatibility gate. Sourced by the disposable runtime lab.
# The production worker keeps its original no-schema-change guard.
[ "${GITHUB_ACTIONS:-}" = true ] && [ -f /etc/debian_version ] && [ "$(id -u)" = 0 ] || exit 2
[ -n "${DIR:-}" ] && [ -n "${ROOT:-}" ] && [ -n "${target:-}" ] || exit 2
[ "$(ps -p 1 -o comm=)" != systemd ] && [ ! -e /var/www/salfanet-radius ] || exit 2
baseline=6a8104a611262669222a7cf8bb647d1cf0716038
git -C "$ROOT" cat-file -e "$baseline^{commit}"
git -C "$ROOT" merge-base --is-ancestor "$baseline" "$target"
# No changes to any other schema/FreeRADIUS artifact, even in the fixture.
git -C "$ROOT" diff --quiet "$baseline" "$target" -- backend/prisma ':!backend/prisma/schema.prisma' frontend/prisma deploy/freeradius
git -C "$ROOT" show "$baseline:backend/prisma/schema.prisma" >"$DIR/legacy-schema.prisma"
git -C "$ROOT" show "$target:backend/prisma/schema.prisma" >"$DIR/candidate-schema.prisma"
cmp "$DIR/candidate-schema.prisma" "$ROOT/backend/prisma/schema.prisma"
schema_mode=unchanged
if ! cmp -s "$DIR/legacy-schema.prisma" "$DIR/candidate-schema.prisma"; then
  # Only this exact additive model is eligible for the SL1 compatibility lab.
  # Unknown edits, destructive changes and different models remain rejected.
  cp "$DIR/legacy-schema.prisma" "$DIR/expected-schema.prisma"
  printf '\n\n' >>"$DIR/expected-schema.prisma"
  cat >>"$DIR/expected-schema.prisma" <<'PRISMA'
// Independent inventory: no foreign keys or modifications to existing fiber data.
model starlinkTerminal {
  id          String   @id @default(cuid())
  name        String   @db.VarChar(100)
  site        String   @db.VarChar(120)
  kitNumber   String?  @unique @db.VarChar(100)
  endpointKey String?  @unique @db.VarChar(60)
  latitude    Float?
  longitude   Float?
  notes       String?  @db.Text
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@map("starlink_terminals")
}
PRISMA
  cmp "$DIR/expected-schema.prisma" "$DIR/candidate-schema.prisma" || { echo 'FAIL: schema differs from the exact SL1 additive model' >&2; exit 1; }
  schema_mode=starlink-additive
fi
echo "CI schema compatibility mode: $schema_mode (not production migration approval)"
