import { pool, query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { validate, z, safeText } from '../lib/validation.js';

const id = z.coerce.number().int().positive().safe();
const date = z.string().date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const slot = z.object({
  offeringId: id, weekday: z.coerce.number().int().min(1).max(7),
  starts: time, ends: time, first: date, last: date, room: safeText(100)
}).refine(s => s.starts < s.ends && s.first <= s.last, 'Check the dates and times');
const conflict = () => new HttpError(409,'STALE','This schedule has changed or ended. Refresh before saving.');

function college(req) {
  const cid = validate(id, req.query.collegeId ?? req.user.collegeId);
  if (req.user.collegeId !== null && cid !== req.user.collegeId)
    throw new HttpError(403,'COLLEGE_FORBIDDEN','Choose your own college');
  return cid;
}

export async function lockSchedule(client, cid, actor) {
  await client.query("SELECT tt_lock($1),set_config('slnora.actor',$2,true)", [cid,String(actor)]);
}

function save(action) {
  return asyncHandler(async (req,res) => {
    const cid = college(req);
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await lockSchedule(client,cid,req.user.id);
      const allowed = await client.query(`SELECT 1 FROM users WHERE id=$1 AND role='admin'
        AND is_active AND (college_id IS NULL OR college_id=$2)`,[req.user.id,cid]);
      if (!allowed.rowCount) throw new HttpError(403,'FORBIDDEN','Administrator access required');
      const result = await action(client,cid,req);
      await client.query('COMMIT');
      res.json(result);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });
}

const fields = `s.slot_id AS id,s.revision,s.offering_id AS "offeringId",s.code,s.title,s.section,s.teacher,
  s.weekday,to_char(s.starts,'HH24:MI') AS starts,to_char(s.ends,'HH24:MI') AS ends,s.room,
  s.valid_from::text AS first,(s.valid_until-1)::text AS last,
  (s.closed_at IS NULL AND s.valid_until>tt_today()+1) AS editable`;

export function registerTimetable(router) {
  router.get('/timetable/slots', asyncHandler(async (req,res) => {
    const cid = college(req);
    const offering = validate(id,req.query.offeringId);
    const from = validate(date.optional(),req.query.from);
    const until = validate(date.optional(),req.query.until);
    const result = await query(`SELECT o.id,tt_today()::text AS today,(tt_today()+1)::text AS tomorrow,
      t.starts_on::text AS first,t.ends_on::text AS last,o.faculty_id AS "facultyId",o.retired_on AS retired
      FROM course_offerings o JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=c.department_id
      JOIN academic_terms t ON t.id=o.term_id WHERE o.id=$1 AND d.college_id=$2`,[offering,cid]);
    if (!result.rowCount) throw new HttpError(404,'NOT_FOUND','Section not found');
    const term = result.rows[0];
    const slots = await query(`SELECT ${fields} FROM timetable_slots s WHERE s.college_id=$1 AND s.offering_id=$2
      AND tt_occurs(greatest(s.valid_from,$3::date),least(s.valid_until,$4::date+1),s.weekday)
      ORDER BY s.weekday,s.starts,s.valid_from`,[cid,offering,from ?? term.first,until ?? term.last]);
    const faculty = await query(`SELECT id,full_name AS name FROM users WHERE role='faculty' AND is_active
      AND college_id=$1 ORDER BY full_name`,[cid]);
    res.json({ ...term, data: slots.rows, faculty: faculty.rows });
  }));

  const write = save(async (client,cid,req) => {
    const oldId = req.params.slotId && validate(z.string().uuid(),req.params.slotId);
    let revision = 1;
    let previous;
    if (oldId) {
      const closed = await client.query(`UPDATE timetable_slots SET valid_until=greatest(valid_from,tt_today()+1),
        closed_at=clock_timestamp(),closed_by=$4 WHERE slot_id=$1 AND college_id=$2 AND revision=$3
        AND closed_at IS NULL AND valid_until>tt_today()+1 RETURNING offering_id`,
        [oldId,cid,validate(id,req.body.revision),req.user.id]);
      if (!closed.rowCount) throw conflict();
      if (req.method==='DELETE') return { retired:true };
      previous = Number(closed.rows[0].offering_id);
      revision = Number(req.body.revision)+1;
    }
    const input = validate(slot,req.body);
    if (previous && previous!==input.offeringId) throw conflict();
    const result = await client.query(`INSERT INTO timetable_slots
      (slot_id,revision,college_id,offering_id,weekday,starts,ends,valid_from,valid_until,room,actor)
      VALUES(coalesce($1::uuid,gen_random_uuid()),$2,$3,$4,$5,$6,$7,$8,$9::date+1,$10,$11)
      RETURNING slot_id AS id,revision`,
      [oldId,revision,cid,input.offeringId,input.weekday,input.starts,input.ends,input.first,input.last,input.room,req.user.id]);
    return result.rows[0];
  });
  router.post('/timetable/slots',write);
  router.patch('/timetable/slots/:slotId',write);
  router.delete('/timetable/slots/:slotId',write);

  router.patch('/offerings/:id/schedule',save(async (client,cid,req) => {
    const offering = validate(id,req.params.id);
    const expected = validate(id,req.body.previousFacultyId);
    const retire = req.body.retire === true;
    const faculty = retire ? expected : validate(id,req.body.facultyId);
    const result = await client.query(`UPDATE course_offerings o SET faculty_id=$1,
      retired_on=CASE WHEN $2 THEN tt_today()+1 ELSE NULL END
      FROM courses c JOIN departments d ON d.id=c.department_id
      WHERE o.course_id=c.id AND d.college_id=$3 AND o.id=$4 AND o.faculty_id=$5 AND o.retired_on IS NULL
      RETURNING o.id`,[faculty,retire,cid,offering,expected]);
    if (!result.rowCount) throw conflict();
    return { updated:true };
  }));
}

export const today = asyncHandler(async (req,res) => {
  const student = req.user.role === 'student';
  const result = await query(`WITH day AS MATERIALIZED (SELECT tt_today() AS local_day)
    SELECT local_day::text AS date,coalesce(json_agg(classes ORDER BY classes.starts)
      FILTER(WHERE classes.id IS NOT NULL),'[]') AS data FROM day
    LEFT JOIN LATERAL (SELECT ${fields} FROM timetable_slots s
      WHERE s.college_id=$1 AND s.weekday=extract(isodow FROM local_day)
        AND local_day>=s.valid_from AND local_day<s.valid_until AND ${student ?
        'EXISTS (SELECT 1 FROM timetable_memberships m WHERE m.offering_id=s.offering_id AND m.student_id=$2 AND local_day>=m.valid_from AND local_day<m.valid_until)' :
        's.faculty_id=$2'}) classes ON true GROUP BY local_day`,[req.user.collegeId,req.user.id]);
  res.json(result.rows[0]);
});
