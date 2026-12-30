# SLNora timetable operations

## Migration

1. Verify the target database and branch, snapshot it and check that the snapshot can be restored. Use a direct PostgreSQL connection for DDL. The app and database must agree on Asia/Kolkata.
2. Pause roster, faculty and schedule changes. Inspect college links on terms, teachers and students. Resolve any pre-existing cross-college associations before release. Do not disable the triggers for imports.
3. From the repository root with the verified DATABASE_URL, run `npm run db:migrate`. The runner applies schema.sql and skips timetable.sql if the timetable-v1 marker exists. The timetable script itself is a single-use transaction. It locks roster writes during backfill. It starts existing memberships on the local cutover day and creates no meetings or attendance records.
4. Before enabling the new screens, check that every offering_students pair has an open timetable_memberships row. Confirm the marker and zero initial timetable_slots. Exercise admin timetable, enrollment, faculty assignment and both dashboards. Monitor HTTP 409 responses and database lock waits.
5. Keep the database owner separate from ordinary application credentials. Do not give the runtime role schema ownership, TRUNCATE, trigger management or DDL privileges. Normal row writes are guarded by triggers. The application APIs also enforce role, college and active-account checks.

## Scheduling semantics

Times use India Standard Time. Slots repeat weekly. The API accepts an inclusive last date and the database stores an exclusive upper bound. Adjacent classes may share resources. All scheduling transactions use READ COMMITTED, one connection and a transaction-scoped advisory lock keyed by the negative college ID. Keep that key space reserved. Existing roster writes use the same protocol. An assignment or retirement also needs the transaction-local slnora.actor setting.

The People CSV creates accounts. Course sections accept a separate studentId CSV of up to 500 existing account IDs. The entire enrollment batch succeeds or fails together. Today remains fixed for roster edits, teacher changes and slot edits. Academic roster and access updates take effect immediately. New slots may start today before class. A retired section keeps academic records and cannot take new enrollments or future meetings. Direct changes to term boundaries and college ownership require a separate migration. Holidays and single-class cancellations are outside this version.

## Rollback

Pause schedule and roster writes. Revert the app to the previously approved build first. Prefer retaining the additive schema and its history while investigating. The prior build will still encounter roster safeguards. Check for retired sections before letting it accept writes. Save a fresh backup including all new rows.

Only for an unused migration, with an explicitly verified target and backup, run `psql -v ON_ERROR_STOP=1 -f server/src/db/timetable-down.sql` using the selected connection. The down script removes timetable tables, functions, triggers, retirement dates and the migration marker. It cannot undo later faculty or enrollment changes. Never run it against valuable timetable history. For a used migration, restore to a separate branch and reconcile subsequent academic writes before any cutover. Check enrollment counts and dashboard access after rollback.

## Repeatable checks

Run `npm test` and `npm run build`. For the opt-in PostgreSQL integration suite set TIMETABLE_TEST_URL to a direct isolated Neon test URL and TIMETABLE_TEST_HOST to the independently verified test hostname. Run `node server/timetable-check.js`. It creates a random disposable schema, uses synthetic accounts, changes the clock function only inside that schema to test history, and removes that schema at exit. The test role needs schema creation privileges. It does not use the app's default database URL.
