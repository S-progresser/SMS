-- Destructive. Export timetable history first. Use only to reverse an unused migration.
BEGIN;
DROP TRIGGER tt_user ON users;
DROP TRIGGER tt_course ON courses;
DROP TRIGGER tt_department ON departments;
DROP TRIGGER tt_term ON academic_terms;
DROP TRIGGER tt_assignment ON course_offerings;
DROP TRIGGER tt_roster ON offering_students;
DROP FUNCTION tt_assignment(), tt_roster(), tt_parent_guard();
DROP TABLE timetable_slots, timetable_memberships;
DROP FUNCTION tt_membership_guard(), tt_slot_guard(), tt_validate_slot(), tt_check(bigint,bigint),
  tt_occurs(date,date,integer), tt_today(timestamptz), tt_lock(bigint);
ALTER TABLE course_offerings DROP COLUMN retired_on;
DELETE FROM slnora_migrations WHERE name='timetable-v1';
COMMIT;
