import { today } from './timetable.js';
import { atRiskList, validThreshold } from '../lib/atRisk.js';
import { Router } from 'express';
import { pool, query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { pagination, safeText, validate, z } from '../lib/validation.js';
import { attendanceStats, overallAttendance } from '../lib/academics.js';

const router = Router();
router.get('/timetable/today', today);

async function ownedOffering(offeringId, faculty) {
  const result = await query(
    `SELECT o.id FROM course_offerings o JOIN courses c ON c.id=o.course_id
     JOIN departments d ON d.id=c.department_id
     WHERE o.id=$1 AND o.faculty_id=$2 AND d.college_id=$3`,
    [offeringId, faculty.id, faculty.collegeId]
  );
  if (!result.rowCount) throw new HttpError(404, 'OFFERING_NOT_FOUND', 'Assigned course section was not found');
}

router.get('/offerings', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT o.id,o.section,t.name AS term,c.code,c.title,c.credits,c.semester,
       count(os.student_id)::int AS students
     FROM course_offerings o JOIN courses c ON c.id=o.course_id
     JOIN academic_terms t ON t.id=o.term_id
     LEFT JOIN offering_students os ON os.offering_id=o.id
     JOIN departments d ON d.id=c.department_id
     WHERE o.faculty_id=$1 AND d.college_id=$2 AND o.retired_on IS NULL
     GROUP BY o.id,t.name,t.starts_on,c.code,c.title,c.credits,c.semester
     ORDER BY t.starts_on DESC,c.code,o.section`,
    [req.user.id, req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.get('/announcements', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT a.id,a.title,a.body,a.audience,a.created_at AS "createdAt",
      d.name AS department,u.full_name AS author
     FROM announcements a JOIN users u ON u.id=a.created_by
     LEFT JOIN departments d ON d.id=a.department_id
     WHERE a.college_id=$1
       AND (a.audience IN ('all','faculty')
         OR (a.audience='department' AND a.department_id=$2))
     ORDER BY a.created_at DESC`,
    [req.user.collegeId, req.user.departmentId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.get('/students', asyncHandler(async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const gradeLevel = req.query.gradeLevel === undefined
    ? null
    : validate(z.coerce.number().int().min(1).max(12), req.query.gradeLevel);
  const requestedCollege = req.query.collegeId === undefined
    ? null
    : validate(z.coerce.number().int().positive(), req.query.collegeId);
  const collegeId = req.user.collegeId;
  if (!collegeId || (requestedCollege && requestedCollege !== collegeId)) {
    throw new HttpError(403, 'COLLEGE_FORBIDDEN', 'Only your own college is available');
  }
  const result = await query(
    `SELECT u.id,u.email,u.full_name AS "fullName",sp.student_no AS "studentNo",
       sp.grade_level AS "gradeLevel",sp.additional_data AS "additionalData",
       c.name AS "collegeName",u.college_id AS "collegeId"
     FROM users u JOIN student_profiles sp ON sp.user_id=u.id
     JOIN colleges c ON c.id=u.college_id
     WHERE u.role='student' AND u.is_active=TRUE
       AND u.college_id=$1
       AND ($2::smallint IS NULL OR sp.grade_level=$2)
     ORDER BY c.name,sp.grade_level NULLS LAST,u.full_name,u.id
     LIMIT $3 OFFSET $4`,
    [collegeId, gradeLevel, limit, offset]
  );
  const [count, colleges] = await Promise.all([
    query(
      `SELECT count(*)::int AS total FROM users u JOIN student_profiles sp ON sp.user_id=u.id
       WHERE u.role='student' AND u.is_active=TRUE
         AND u.college_id=$1
         AND ($2::smallint IS NULL OR sp.grade_level=$2)`,
      [collegeId, gradeLevel]
    ),
    query(
      `SELECT DISTINCT c.id,c.name FROM colleges c
       JOIN users u ON u.college_id=c.id AND u.role='student' AND u.is_active=TRUE
       WHERE c.id=$1 ORDER BY c.name`, [collegeId]
    )
  ]);
  res.json({ data: result.rows.map((row) => ({
    ...row, id: Number(row.id), collegeId: Number(row.collegeId),
    gradeLevel: row.gradeLevel === null ? null : Number(row.gradeLevel)
  })), page, limit, total: count.rows[0].total,
  colleges: colleges.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.get('/offerings/:id/students', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  await ownedOffering(offeringId, req.user);
  const result = await query(
    `SELECT u.id,u.full_name AS "fullName",sp.student_no AS "studentNo"
     FROM offering_students os JOIN users u ON u.id=os.student_id
     JOIN student_profiles sp ON sp.user_id=u.id
     WHERE os.offering_id=$1 ORDER BY u.full_name`,
    [offeringId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Invalid time format (HH:MM)');

function normalizeTime(value) {
  if (!value) return null;
  return value.slice(0, 5);
}

router.get('/offerings/:id/attendance', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  const { date, period } = validate(z.object({
    date: z.string().date(),
    period: z.coerce.number().int().min(1).max(20)
  }), req.query);
  await ownedOffering(offeringId, req.user);
  const [sessionResult, result] = await Promise.all([
    query(
      `SELECT to_char(start_time, 'HH24:MI') AS "startTime",
              to_char(end_time, 'HH24:MI') AS "endTime"
       FROM attendance_sessions
       WHERE offering_id=$1 AND class_date=$2 AND period=$3`,
      [offeringId, date, period]
    ),
    query(
      `SELECT ar.student_id AS "studentId",ar.status
       FROM attendance_sessions s JOIN attendance_records ar ON ar.session_id=s.id
       WHERE s.offering_id=$1 AND s.class_date=$2 AND s.period=$3`,
      [offeringId, date, period]
    )
  ]);
  const session = sessionResult.rows[0] || { startTime: null, endTime: null };
  res.json({
    session,
    data: result.rows.map((row) => ({ studentId: Number(row.studentId), status: row.status }))
  });
}));

router.get('/offerings/:id/assessments', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  await ownedOffering(offeringId, req.user);
  const result = await query(
    `SELECT a.id,a.title,a.assessment_type AS "assessmentType",a.max_marks AS "maxMarks",
      a.assessment_date AS "assessmentDate",count(am.student_id)::int AS marked
     FROM assessments a LEFT JOIN assessment_marks am ON am.assessment_id=a.id
     WHERE a.offering_id=$1 GROUP BY a.id ORDER BY a.assessment_date DESC`,
    [offeringId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id), maxMarks: Number(row.maxMarks) })) });
}));

router.post('/offerings/:id/attendance', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  const input = validate(z.object({
    date: z.string().date(),
    period: z.coerce.number().int().min(1).max(20),
    startTime: timeSchema.nullish().or(z.literal('')),
    endTime: timeSchema.nullish().or(z.literal('')),
    records: z.array(z.object({
      studentId: z.coerce.number().int().positive(),
      status: z.enum(['present','absent','excused'])
    })).min(1).max(500).superRefine((records, ctx) => {
      if (new Set(records.map((record) => record.studentId)).size !== records.length) {
        ctx.addIssue({ code: 'custom', message: 'A student may only appear once' });
      }
    })
  }).superRefine((data, ctx) => {
    const start = normalizeTime(data.startTime);
    const end = normalizeTime(data.endTime);
    if (start && end && end <= start) {
      ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'End time must be after start time' });
    }
  }), req.body);
  const startTime = normalizeTime(input.startTime);
  const endTime = normalizeTime(input.endTime);
  const { rows: [{ today: databaseDate }] } = await query('SELECT CURRENT_DATE::text AS today');
  if (input.date > databaseDate) {
    throw new HttpError(400, 'FUTURE_ATTENDANCE', 'Attendance cannot be recorded for a future date');
  }
  await ownedOffering(offeringId, req.user);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const enrolled = await client.query(
      'SELECT student_id FROM offering_students WHERE offering_id=$1',
      [offeringId]
    );
    const enrolledIds = new Set(enrolled.rows.map((row) => Number(row.student_id)));
    if (input.records.some((record) => !enrolledIds.has(record.studentId))) {
      throw new HttpError(400, 'INVALID_STUDENT', 'Attendance includes a student not enrolled in this section');
    }
    if (input.records.length !== enrolledIds.size) {
      throw new HttpError(400, 'INCOMPLETE_ATTENDANCE', 'Submit an attendance status for every enrolled student');
    }
    const session = await client.query(
      `INSERT INTO attendance_sessions(offering_id,class_date,period,start_time,end_time,marked_by)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(offering_id,class_date,period)
       DO UPDATE SET marked_by=EXCLUDED.marked_by,start_time=EXCLUDED.start_time,end_time=EXCLUDED.end_time
       RETURNING id`,
      [offeringId, input.date, input.period, startTime, endTime, req.user.id]
    );
    await client.query('DELETE FROM attendance_records WHERE session_id=$1', [session.rows[0].id]);
    for (const record of input.records) {
      await client.query(
        'INSERT INTO attendance_records(session_id,student_id,status) VALUES($1,$2,$3)',
        [session.rows[0].id, record.studentId, record.status]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  res.status(201).json({ saved: input.records.length });
}));

router.post('/offerings/:id/assessments', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  const input = validate(z.object({
    title: safeText(160), assessmentType: z.enum(['internal','mid_sem','end_sem']),
    maxMarks: z.coerce.number().positive().max(99999),
    assessmentDate: z.string().date()
  }), req.body);
  await ownedOffering(offeringId, req.user);
  const result = await query(
    `INSERT INTO assessments(offering_id,title,assessment_type,max_marks,assessment_date)
     VALUES($1,$2,$3,$4,$5) RETURNING id,title,assessment_type AS "assessmentType",
       max_marks AS "maxMarks",assessment_date AS "assessmentDate"`,
    [offeringId, input.title, input.assessmentType, input.maxMarks, input.assessmentDate]
  );
  res.status(201).json({ assessment: { ...result.rows[0], id: Number(result.rows[0].id) } });
}));

router.put('/assessments/:id/marks', asyncHandler(async (req, res) => {
  const assessmentId = validate(z.coerce.number().int().positive(), req.params.id);
  const { marks } = validate(z.object({
    marks: z.array(z.object({
      studentId: z.coerce.number().int().positive(),
      marksObtained: z.coerce.number().nonnegative()
    })).min(1).max(500).superRefine((items, ctx) => {
      if (new Set(items.map((item) => item.studentId)).size !== items.length) {
        ctx.addIssue({ code: 'custom', message: 'A student may only appear once' });
      }
    })
  }), req.body);
  const assessment = await query(
    `SELECT a.id,a.max_marks,a.offering_id FROM assessments a
     JOIN course_offerings o ON o.id=a.offering_id
     JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=c.department_id WHERE a.id=$1 AND o.faculty_id=$2 AND d.college_id=$3`,
    [assessmentId, req.user.id, req.user.collegeId]
  );
  if (!assessment.rowCount) throw new HttpError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment was not found');
  if (marks.some((mark) => mark.marksObtained > Number(assessment.rows[0].max_marks))) {
    throw new HttpError(400, 'MARKS_OUT_OF_RANGE', 'Marks cannot exceed the assessment maximum');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const enrolled = await client.query(
      'SELECT student_id FROM offering_students WHERE offering_id=$1',
      [assessment.rows[0].offering_id]
    );
    const ids = new Set(enrolled.rows.map((row) => Number(row.student_id)));
    if (marks.some((mark) => !ids.has(mark.studentId))) {
      throw new HttpError(400, 'INVALID_STUDENT', 'Marks include a student not enrolled in this section');
    }
    for (const mark of marks) {
      await client.query(
        `INSERT INTO assessment_marks(assessment_id,student_id,marks_obtained)
         VALUES($1,$2,$3)
         ON CONFLICT(assessment_id,student_id) DO UPDATE SET marks_obtained=EXCLUDED.marks_obtained`,
        [assessmentId, mark.studentId, mark.marksObtained]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  res.json({ saved: marks.length });
}));

router.get('/assessments/:id/marks', asyncHandler(async (req, res) => {
  const assessmentId = validate(z.coerce.number().int().positive(), req.params.id);
  const result = await query(
    `SELECT am.student_id AS "studentId",am.marks_obtained AS "marksObtained"
     FROM assessment_marks am JOIN assessments a ON a.id=am.assessment_id
     JOIN course_offerings o ON o.id=a.offering_id
     JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=c.department_id WHERE a.id=$1 AND o.faculty_id=$2 AND d.college_id=$3`,
    [assessmentId, req.user.id, req.user.collegeId]
  );
  if (!result.rowCount) {
    const assessment = await query(
      'SELECT 1 FROM assessments a JOIN course_offerings o ON o.id=a.offering_id JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=c.department_id WHERE a.id=$1 AND o.faculty_id=$2 AND d.college_id=$3',
      [assessmentId, req.user.id, req.user.collegeId]
    );
    if (!assessment.rowCount) throw new HttpError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment was not found');
  }
  res.json({ data: result.rows.map((row) => ({ studentId: Number(row.studentId), marksObtained: Number(row.marksObtained) })) });
}));

router.post('/offerings/:id/materials', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  const input = validate(z.object({
    title: safeText(180),
    url: z.string().url().max(2048).refine((value) => ['https:', 'http:'].includes(new URL(value).protocol), 'URL must use HTTP or HTTPS')
  }), req.body);
  await ownedOffering(offeringId, req.user);
  const result = await query(
    `INSERT INTO study_materials(offering_id,title,url,uploaded_by)
     VALUES($1,$2,$3,$4) RETURNING id,title,url,created_at AS "createdAt"`,
    [offeringId, input.title, input.url, req.user.id]
  );
  res.status(201).json({ material: { ...result.rows[0], id: Number(result.rows[0].id) } });
}));

router.get('/offerings/:id/materials', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  await ownedOffering(offeringId, req.user);
  const result = await query(
    `SELECT id,title,url,created_at AS "createdAt" FROM study_materials
     WHERE offering_id=$1 ORDER BY created_at DESC`,
    [offeringId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.get('/offerings/:id/at-risk', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  const raw = req.query.marksThreshold ?? '40';
  if (!validThreshold(raw)) throw new HttpError(400, 'INVALID_THRESHOLD', 'Enter a marks threshold from 0 to 100 with up to two decimal places.');
  await ownedOffering(offeringId, req.user);
  // Aggregate independently so adding an assessment cannot multiply attendance.
  const result = await query(
    `WITH periods AS (
       SELECT ar.student_id,
         count(*) FILTER (WHERE ar.status='present')::int AS present,
         count(*) FILTER (WHERE ar.status='absent')::int AS absent
       FROM attendance_sessions s JOIN attendance_records ar ON ar.session_id=s.id
       WHERE s.offering_id=$1 GROUP BY ar.student_id
     ), scores AS (
       SELECT am.student_id, sum(am.marks_obtained * 100)::bigint AS earned,
         sum(a.max_marks * 100)::bigint AS possible
       FROM assessments a JOIN assessment_marks am ON am.assessment_id=a.id
       WHERE a.offering_id=$1 GROUP BY am.student_id
     )
     SELECT u.id,u.full_name AS "fullName",sp.student_no AS "studentNo",
       coalesce(p.present,0) AS present,coalesce(p.absent,0) AS absent,m.earned,m.possible
     FROM offering_students os JOIN course_offerings o ON o.id=os.offering_id
     JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=c.department_id
     JOIN users u ON u.id=os.student_id JOIN student_profiles sp ON sp.user_id=u.id
     LEFT JOIN periods p ON p.student_id=u.id LEFT JOIN scores m ON m.student_id=u.id
     WHERE o.id=$1 AND o.faculty_id=$2 AND d.college_id=$3 AND u.college_id=$3 AND u.role='student'
     ORDER BY u.full_name,u.id`, [offeringId, req.user.id, req.user.collegeId]
  );
  res.json(atRiskList(result.rows, Number(raw)));
}));

router.get('/offerings/:id/analytics', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  await ownedOffering(offeringId, req.user);
  const attendance = await query(
    `SELECT u.id,u.full_name AS "fullName",
       count(ar.status) FILTER (WHERE ar.status = 'present')::int AS present,
       count(ar.status) FILTER (WHERE ar.status = 'absent')::int AS absent,
       count(ar.status) FILTER (WHERE ar.status = 'excused')::int AS excused
     FROM offering_students os JOIN users u ON u.id=os.student_id
     LEFT JOIN attendance_sessions s ON s.offering_id=os.offering_id
     LEFT JOIN attendance_records ar ON ar.session_id=s.id AND ar.student_id=os.student_id
     WHERE os.offering_id=$1 GROUP BY u.id,u.full_name ORDER BY u.full_name`,
    [offeringId]
  );
  const marks = await query(
    `SELECT COALESCE(AVG(am.marks_obtained/a.max_marks*100),0)::numeric(5,2) AS average
     FROM assessments a JOIN assessment_marks am ON am.assessment_id=a.id
     WHERE a.offering_id=$1`,
    [offeringId]
  );
  res.json({
    attendanceSummary: overallAttendance(attendance.rows),
    students: attendance.rows.map((row) => {
      const stats = attendanceStats(row);
      return { ...row, id: Number(row.id), ...stats, attendancePercentage: stats.percentage };
    }),
    averageMarks: Number(marks.rows[0].average)
  });
}));

export default router;
