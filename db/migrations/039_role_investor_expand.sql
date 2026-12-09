-- Role consolidation, expand step (owner decision 2026-12-09): accept 'investor' next to the old values, so the code that
-- registers investors can ship before the data moves. Additive only: code running before this release never writes 'investor'.
-- 040 narrows the constraint to investor and admin after the data migration (deploy/roles-to-investor.sh).
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('retail', 'trader', 'analyst', 'investor', 'admin'));
