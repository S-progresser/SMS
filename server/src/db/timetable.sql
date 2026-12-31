-- Run after schema.sql. Dates use [valid_from, valid_until) in Asia/Kolkata.
BEGIN;
SELECT pg_advisory_xact_lock(197302, 301);
CREATE TABLE IF NOT EXISTS slnora_migrations (name text PRIMARY KEY);
-- Migration runner skips this file after the marker commits.
LOCK TABLE course_offerings, offering_students IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE course_offerings ADD COLUMN retired_on date;
CREATE FUNCTION tt_today(at_time timestamptz DEFAULT clock_timestamp()) RETURNS date
LANGUAGE sql STABLE AS $$ SELECT (at_time AT TIME ZONE 'Asia/Kolkata')::date $$;

CREATE FUNCTION tt_lock(cid bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF cid IS NULL OR cid <= 0 OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Invalid timetable transaction';
  END IF;
  PERFORM pg_advisory_xact_lock(-cid);
END $$;

CREATE TABLE timetable_memberships (
  offering_id bigint NOT NULL REFERENCES course_offerings,
  student_id bigint NOT NULL REFERENCES student_profiles(user_id),
  valid_from date NOT NULL,
  valid_until date NOT NULL DEFAULT 'infinity',
  PRIMARY KEY(offering_id,student_id,valid_from),
  CHECK(valid_until >= valid_from)
);
CREATE INDEX tt_students ON timetable_memberships(student_id,offering_id);
INSERT INTO timetable_memberships(offering_id,student_id,valid_from)
SELECT offering_id,student_id,tt_today() FROM offering_students;

CREATE TABLE timetable_slots (
  slot_id uuid NOT NULL DEFAULT gen_random_uuid(),
  revision integer NOT NULL DEFAULT 1,
  college_id bigint NOT NULL REFERENCES colleges,
  offering_id bigint NOT NULL REFERENCES course_offerings,
  faculty_id bigint NOT NULL REFERENCES users,
  code text NOT NULL, title text NOT NULL, section text NOT NULL, teacher text NOT NULL,
  weekday smallint NOT NULL CHECK(weekday BETWEEN 1 AND 7),
  starts time NOT NULL, ends time NOT NULL CHECK(ends > starts),
  valid_from date NOT NULL, valid_until date NOT NULL CHECK(valid_until >= valid_from),
  room text NOT NULL CHECK(length(room) BETWEEN 1 AND 100),
  room_key text NOT NULL,
  actor bigint NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_by bigint REFERENCES users, closed_at timestamptz,
  PRIMARY KEY(slot_id,revision)
);
CREATE INDEX tt_days ON timetable_slots(college_id,weekday,valid_until);
CREATE INDEX tt_offering ON timetable_slots(offering_id,valid_until);
CREATE FUNCTION tt_occurs(first_day date, until_day date, dow integer) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT first_day + ((dow - extract(isodow FROM first_day)::int + 7) % 7) < until_day
$$;

-- A common weekday must actually occur in the overlap, including both memberships.
CREATE FUNCTION tt_check(cid bigint, oid bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM timetable_slots a JOIN timetable_slots b
      ON b.college_id=a.college_id AND a.weekday=b.weekday
      AND (a.slot_id,a.revision)<>(b.slot_id,b.revision)
      AND a.starts<b.ends AND b.starts<a.ends
    WHERE a.college_id=cid AND a.offering_id=oid
      AND tt_occurs(greatest(a.valid_from,b.valid_from,tt_today()),least(a.valid_until,b.valid_until),a.weekday)
      AND (a.offering_id=b.offering_id OR a.room_key=b.room_key OR a.faculty_id=b.faculty_id OR EXISTS (
        SELECT 1 FROM timetable_memberships x JOIN timetable_memberships y USING(student_id)
        WHERE x.offering_id=a.offering_id AND y.offering_id=b.offering_id
          AND tt_occurs(greatest(a.valid_from,b.valid_from,x.valid_from,y.valid_from,tt_today()),
                        least(a.valid_until,b.valid_until,x.valid_until,y.valid_until),a.weekday)
      ))
  ) THEN RAISE EXCEPTION USING ERRCODE='23P01', MESSAGE='Timetable conflict'; END IF;
END $$;

CREATE FUNCTION tt_slot_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE info record;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'History cannot be deleted'; END IF;
  PERFORM tt_lock(NEW.college_id);
  IF TG_OP='UPDATE' THEN
    IF OLD.closed_at IS NOT NULL OR NEW.closed_at IS NULL OR NEW.closed_by IS NULL
      OR NEW.valid_until <> greatest(OLD.valid_from,tt_today()+1)
      OR NEW.valid_until >= OLD.valid_until
      OR (to_jsonb(NEW)-ARRAY['valid_until','closed_at','closed_by']) <>
         (to_jsonb(OLD)-ARRAY['valid_until','closed_at','closed_by']) THEN
      RAISE EXCEPTION USING ERRCODE='23P01', MESSAGE='History is immutable';
    END IF;
    RETURN NEW;
  END IF;
  SELECT c.code,c.title,o.section,o.faculty_id,u.full_name,t.starts_on,t.ends_on INTO info
    FROM course_offerings o JOIN courses c ON c.id=o.course_id
    JOIN departments d ON d.id=c.department_id JOIN academic_terms t ON t.id=o.term_id
    JOIN users u ON u.id=o.faculty_id
    WHERE o.id=NEW.offering_id AND d.college_id=NEW.college_id AND u.college_id=d.college_id
      AND t.college_id=d.college_id AND o.retired_on IS NULL AND u.is_active AND u.role='faculty';
  IF NOT FOUND OR NEW.valid_from < greatest(info.starts_on,tt_today())
    OR NEW.valid_until > info.ends_on+1 OR NOT tt_occurs(NEW.valid_from,NEW.valid_until,NEW.weekday)
    OR (NEW.valid_from=tt_today() AND NEW.weekday=extract(isodow FROM tt_today())
        AND NEW.starts <= (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::time)
    OR NEW.closed_at IS NOT NULL OR NEW.valid_from < tt_today() + (NEW.revision>1)::int
    OR EXISTS(SELECT 1 FROM timetable_slots WHERE slot_id=NEW.slot_id AND
      (closed_at IS NULL OR offering_id<>NEW.offering_id OR revision>=NEW.revision)) THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Invalid schedule dates or offering';
  END IF;
  NEW.code:=info.code; NEW.title:=info.title; NEW.section:=info.section;
  NEW.faculty_id:=info.faculty_id; NEW.teacher:=info.full_name;
  NEW.room_key:=lower(trim(regexp_replace(normalize(NEW.room,NFKC),'[[:space:]]+',' ','g')));
  IF NEW.room_key='' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Room required'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tt_slot_guard BEFORE INSERT OR UPDATE OR DELETE ON timetable_slots
FOR EACH ROW EXECUTE FUNCTION tt_slot_guard();

CREATE FUNCTION tt_validate_slot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tt_check(NEW.college_id,NEW.offering_id);
  RETURN NEW;
END $$;
CREATE TRIGGER tt_validate_slot AFTER INSERT ON timetable_slots FOR EACH ROW EXECUTE FUNCTION tt_validate_slot();

CREATE FUNCTION tt_roster() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid bigint; oid bigint := coalesce(NEW.offering_id,OLD.offering_id);
BEGIN
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Use withdrawal and enrollment'; END IF;
  SELECT d.college_id INTO cid FROM course_offerings o JOIN courses c ON c.id=o.course_id
    JOIN departments d ON d.id=c.department_id WHERE o.id=oid;
  PERFORM tt_lock(cid);
  IF TG_OP='DELETE' THEN
    UPDATE timetable_memberships SET valid_until=tt_today()+1
      WHERE offering_id=oid AND student_id=OLD.student_id AND valid_until='infinity';
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users u,course_offerings o WHERE u.id=NEW.student_id
    AND u.college_id=cid AND u.role='student' AND o.id=oid AND o.retired_on IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Invalid enrollment';
  END IF;
  INSERT INTO timetable_memberships(offering_id,student_id,valid_from)
    VALUES(oid,NEW.student_id,tt_today()+1)
    ON CONFLICT(offering_id,student_id,valid_from) DO UPDATE SET valid_until='infinity';
  PERFORM tt_check(cid,oid);
  RETURN NEW;
END $$;
CREATE TRIGGER tt_roster AFTER INSERT OR UPDATE OR DELETE ON offering_students FOR EACH ROW EXECUTE FUNCTION tt_roster();

CREATE FUNCTION tt_membership_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth()<2 THEN RAISE EXCEPTION 'Change enrollment through the roster'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tt_membership_guard BEFORE INSERT OR UPDATE OR DELETE ON timetable_memberships
FOR EACH ROW EXECUTE FUNCTION tt_membership_guard();

CREATE FUNCTION tt_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid bigint; actor_id bigint; v timetable_slots; effective date := tt_today()+1;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Retire course sections instead'; END IF;
  SELECT d.college_id INTO cid FROM courses c JOIN departments d ON d.id=c.department_id WHERE c.id=NEW.course_id;
  PERFORM tt_lock(cid);
  IF TG_OP='INSERT' THEN RETURN NEW; END IF;
  IF (NEW.course_id,NEW.term_id,NEW.section,NEW.id) IS DISTINCT FROM (OLD.course_id,OLD.term_id,OLD.section,OLD.id)
     OR OLD.retired_on IS NOT NULL OR (NEW.retired_on IS NOT NULL AND NEW.retired_on<>effective) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid section change';
  END IF;
  IF NEW.faculty_id=OLD.faculty_id AND NEW.retired_on IS NULL THEN RETURN NEW; END IF;
  actor_id:=nullif(current_setting('slnora.actor',true),'')::bigint;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.faculty_id AND role='faculty'
      AND college_id=cid AND (is_active OR NEW.retired_on IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid assignment';
  END IF;
  FOR v IN SELECT * FROM timetable_slots WHERE offering_id=NEW.id AND closed_at IS NULL AND valid_until>effective LOOP
    UPDATE timetable_slots SET valid_until=greatest(valid_from,effective),closed_by=actor_id,closed_at=clock_timestamp()
      WHERE slot_id=v.slot_id AND revision=v.revision;
    IF NEW.retired_on IS NULL AND tt_occurs(greatest(v.valid_from,effective),v.valid_until,v.weekday) THEN
      INSERT INTO timetable_slots(slot_id,revision,college_id,offering_id,weekday,starts,ends,valid_from,valid_until,room,actor)
        VALUES(v.slot_id,v.revision+1,cid,NEW.id,v.weekday,v.starts,v.ends,greatest(v.valid_from,effective),v.valid_until,v.room,actor_id);
    END IF;
  END LOOP;
  IF NEW.retired_on IS NOT NULL THEN
    UPDATE timetable_memberships SET valid_until=effective WHERE offering_id=NEW.id AND valid_until='infinity';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tt_assignment AFTER INSERT OR UPDATE OR DELETE ON course_offerings FOR EACH ROW EXECUTE FUNCTION tt_assignment();

-- Parent transfers and term changes must not invalidate linked schedules.
CREATE FUNCTION tt_parent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Changing scheduling boundaries requires a separate migration';
END $$;
CREATE TRIGGER tt_term BEFORE UPDATE ON academic_terms FOR EACH ROW
 WHEN ((OLD.college_id,OLD.starts_on,OLD.ends_on) IS DISTINCT FROM (NEW.college_id,NEW.starts_on,NEW.ends_on)) EXECUTE FUNCTION tt_parent_guard();
CREATE TRIGGER tt_department BEFORE UPDATE ON departments FOR EACH ROW WHEN (OLD.college_id IS DISTINCT FROM NEW.college_id) EXECUTE FUNCTION tt_parent_guard();
CREATE TRIGGER tt_course BEFORE UPDATE ON courses FOR EACH ROW WHEN (OLD.department_id IS DISTINCT FROM NEW.department_id) EXECUTE FUNCTION tt_parent_guard();
CREATE TRIGGER tt_user BEFORE UPDATE ON users FOR EACH ROW WHEN (OLD.college_id IS DISTINCT FROM NEW.college_id) EXECUTE FUNCTION tt_parent_guard();
INSERT INTO slnora_migrations VALUES ('timetable-v1');
COMMIT;
