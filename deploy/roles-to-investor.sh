#!/usr/bin/env bash
# Role consolidation, data step (owner decision 2026-12-09): every retail and trader account becomes investor, in one
# transaction. Admin rows are untouched. Needs migration 039 and the expand release (code that knows 'investor').
#   DATABASE_URL=... deploy/roles-to-investor.sh --dry-run   # everything, then ROLLBACK
#   DATABASE_URL=... deploy/roles-to-investor.sh --apply     # COMMIT
# Each run writes OUT/<time>-<pid>-<mode>/ (chmod 600): before.csv (id, role) and undo.sql, which puts the old roles back
# (only while the CHECK constraint still allows them, i.e. before migration 040):  psql "$DATABASE_URL" -f .../undo.sql
# One audit row per changed account (user.role_migrated); sessions are kept: the capabilities are identical, so the new
# role takes effect on the next request without logging anyone out.
set -euo pipefail
MODE=${1:-}
if [[ $MODE != --dry-run && $MODE != --apply ]]; then
  echo '{"ok":false,"error":"usage: DATABASE_URL=... deploy/roles-to-investor.sh --dry-run|--apply"}'; exit 2
fi
if [[ -z ${DATABASE_URL:-} ]]; then
  echo '{"ok":false,"error":"DATABASE_URL is not set; from the repo: set -a; . ./.env; set +a"}'; exit 2
fi
DIR="${OUT_DIR:-$HOME/backups/stocksense-daily/roles-to-investor}/$(date +%Y%m%d-%H%M%S)-$$-${MODE#--}"
mkdir -p "$(dirname "$DIR")" && mkdir -m 700 "$DIR"   # never reuse a run directory: it holds the undo data
END=$([[ $MODE == --apply ]] && echo COMMIT || echo ROLLBACK)

cat > "$DIR/run.sql" <<SQL
\\set ON_ERROR_STOP 1
BEGIN;
LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE;   -- no role change or new account between the checks and the update
CREATE TEMP TABLE before_counts ON COMMIT DROP AS SELECT
  (SELECT count(*) FROM users) AS users,
  (SELECT count(*) FROM users WHERE role = 'investor') AS investors,
  (SELECT count(*) FROM users WHERE role IN ('retail', 'trader')) AS moving,
  (SELECT count(*) FROM users WHERE role = 'admin') AS admins,
  (SELECT count(*) FROM user_consent WHERE doc_type = 'trader_terms') AS trader_terms,
  (SELECT md5(string_agg(user_id::text || accepted_at::text || version, ',' ORDER BY user_id, accepted_at)) FROM user_consent WHERE doc_type = 'trader_terms') AS trader_terms_md5,
  (SELECT coalesce(max(id), 0) FROM admin_audit_log) AS audit_max_id,
  (SELECT md5(string_agg(id::text || event_type || details::text || created_at::text, ',' ORDER BY id)) FROM admin_audit_log) AS audit_md5;
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '039_role_investor_expand.sql') THEN
    RAISE EXCEPTION 'migration 039 is not applied: run npm run db:migrate with the expand release first';
  END IF;
  IF EXISTS (SELECT 1 FROM users WHERE role = 'analyst') THEN
    RAISE EXCEPTION 'analyst accounts exist: delete them with the approved procedure (owner confirmation) before this step';
  END IF;
  IF EXISTS (SELECT 1 FROM users WHERE role NOT IN ('retail', 'trader', 'investor', 'admin')) THEN
    RAISE EXCEPTION 'unexpected role values: survey again';
  END IF;
END \$\$;
\\copy (SELECT id, role FROM users WHERE role IN ('retail', 'trader') ORDER BY id) TO '$DIR/before.csv' CSV HEADER
INSERT INTO admin_audit_log(actor_user_id, target_user_id, event_type, details)
  SELECT NULL, id, 'user.role_migrated', jsonb_build_object('before', jsonb_build_object('role', role), 'after', jsonb_build_object('role', 'investor'),
    'reason', 'role consolidation 2026-12-09', 'revoked_sessions', 0)
  FROM users WHERE role IN ('retail', 'trader');
UPDATE users SET role = 'investor', updated_at = now() WHERE role IN ('retail', 'trader');
DO \$\$ DECLARE b before_counts%ROWTYPE; BEGIN
  SELECT * INTO b FROM before_counts;
  IF EXISTS (SELECT 1 FROM users WHERE role IN ('retail', 'trader', 'analyst')) THEN RAISE EXCEPTION 'legacy roles left after update'; END IF;
  IF (SELECT count(*) FROM users) <> b.users THEN RAISE EXCEPTION 'user count changed'; END IF;
  IF (SELECT count(*) FROM users WHERE role = 'investor') <> b.investors + b.moving THEN RAISE EXCEPTION 'investor count is not before + moved'; END IF;
  IF (SELECT count(*) FROM users WHERE role = 'admin') <> b.admins THEN RAISE EXCEPTION 'admin count changed'; END IF;
  IF (SELECT count(*) FROM user_consent WHERE doc_type = 'trader_terms') <> b.trader_terms
    OR (SELECT md5(string_agg(user_id::text || accepted_at::text || version, ',' ORDER BY user_id, accepted_at)) FROM user_consent WHERE doc_type = 'trader_terms') IS DISTINCT FROM b.trader_terms_md5 THEN
    RAISE EXCEPTION 'trader_terms consent rows changed';
  END IF;
  IF (SELECT md5(string_agg(id::text || event_type || details::text || created_at::text, ',' ORDER BY id)) FROM admin_audit_log WHERE id <= b.audit_max_id)
    IS DISTINCT FROM b.audit_md5 THEN RAISE EXCEPTION 'existing audit rows changed'; END IF;
  IF (SELECT count(*) FROM admin_audit_log WHERE id > b.audit_max_id AND event_type = 'user.role_migrated') <> b.moving
    OR EXISTS (SELECT 1 FROM admin_audit_log WHERE id > b.audit_max_id AND event_type <> 'user.role_migrated') THEN
    RAISE EXCEPTION 'audit: expected exactly one user.role_migrated row per changed account';
  END IF;
END \$\$;
SELECT json_build_object('users', (SELECT users FROM before_counts), 'moved', (SELECT moving FROM before_counts),
  'before', json_build_object('investor', (SELECT investors FROM before_counts), 'retail+trader', (SELECT moving FROM before_counts), 'admin', (SELECT admins FROM before_counts)),
  'after', (SELECT json_object_agg(role, n) FROM (SELECT role, count(*) n FROM users GROUP BY role) r),
  'trader_terms_rows', (SELECT trader_terms FROM before_counts),
  'self_upgrade_audit_rows', (SELECT count(*) FROM admin_audit_log WHERE event_type = 'user.self_upgrade'));
$END;
SQL

cat > "$DIR/undo.sql" <<SQL
\\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE restore(id uuid PRIMARY KEY, role text NOT NULL) ON COMMIT DROP;
\\copy restore FROM '$DIR/before.csv' CSV HEADER
INSERT INTO admin_audit_log(actor_user_id, target_user_id, event_type, details)
  SELECT NULL, r.id, 'user.role_migration_reverted', jsonb_build_object('before', jsonb_build_object('role', 'investor'), 'after', jsonb_build_object('role', r.role))
  FROM restore r JOIN users u ON u.id = r.id AND u.role = 'investor';
UPDATE users u SET role = r.role, updated_at = now() FROM restore r WHERE u.id = r.id AND u.role = 'investor';
SELECT json_build_object('restored', (SELECT count(*) FROM restore r JOIN users u ON u.id = r.id AND u.role = r.role),
  'in_file', (SELECT count(*) FROM restore));
COMMIT;
SQL

if ! SUMMARY=$(psql "$DATABASE_URL" -X -q -At -f "$DIR/run.sql" 2>"$DIR/error.log"); then
  chmod 600 "$DIR"/*
  MSG=$(grep -m1 -oP 'ERROR:\s+\K.*' "$DIR/error.log" | sed 's/"/\\"/g')
  echo "{\"ok\":false,\"mode\":\"${MODE#--}\",\"result\":\"ROLLBACK\",\"error\":\"${MSG:-see $DIR/error.log}\",\"out\":\"$DIR\"}"; exit 1
fi
chmod 600 "$DIR"/*
echo "{\"ok\":true,\"mode\":\"${MODE#--}\",\"result\":\"$END\",\"summary\":$SUMMARY,\"out\":\"$DIR\"}"
