import { registerTimetable, lockSchedule } from './timetable.js';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { pool, query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { accountEmailSchema, pagination, safeText, validate, z } from '../lib/validation.js';
import { mapStudentCsvRow, studentImportBatchSchema } from '../lib/student-import.js';

const router = Router();
registerTimetable(router);
const optionalId = z.preprocess((value) => value === '' || value === null ? undefined : value,
  z.coerce.number().int().positive().optional());
const userInput = z.object({
  email: accountEmailSchema,
  name: safeText(160),
  role: z.enum(['admin', 'faculty', 'student']),
  collegeId: optionalId,
  departmentId: optionalId,
  studentNo: z.string().trim().min(1).max(40).optional(),
  employeeNo: z.string().trim().min(1).max(40).optional(),
  gradeLevel: z.coerce.number().int().min(1).max(12).nullable().optional(),
  additionalData: z.record(z.string(), z.string().nullable()).optional()
}).superRefine((data, ctx) => {
  if (data.role === 'student' && !data.studentNo) ctx.addIssue({ code: 'custom', path: ['studentNo'], message: 'Student number is required' });
  if (data.role === 'faculty' && !data.employeeNo) ctx.addIssue({ code: 'custom', path: ['employeeNo'], message: 'Employee number is required' });
  if (data.role === 'faculty' && !data.departmentId) ctx.addIssue({ code: 'custom', path: ['departmentId'], message: 'Department is required for faculty' });
});
const importedStudentInput = z.object({
  email: accountEmailSchema,
  name: safeText(160),
  studentNo: z.string().trim().min(1).max(40),
  gradeLevel: z.number().int().min(1).max(12).nullable(),
  additionalData: z.record(z.string(), z.string().nullable())
});
const currencyInput = z.string().trim().regex(/^[A-Za-z]{3}$/)
  .transform((value) => value.toUpperCase())
  .refine((value) => {
    try {
      new Intl.NumberFormat('en-US', { style: 'currency', currency: value });
      return true;
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
  }, 'Enter a supported ISO currency code');

function resolveCollegeId(req, requestedCollegeId) {
  if (req.user.collegeId !== null) {
    if (requestedCollegeId && Number(requestedCollegeId) !== req.user.collegeId) {
      throw new HttpError(403, 'COLLEGE_FORBIDDEN', 'You cannot create records for another college');
    }
    return req.user.collegeId;
  }
  if (!requestedCollegeId) throw new HttpError(400, 'COLLEGE_REQUIRED', 'Choose a college for this record');
  return Number(requestedCollegeId);
}

async function ensureCollege(client, collegeId) {
  const found = await client.query('SELECT id FROM colleges WHERE id=$1', [collegeId]);
  if (!found.rowCount) throw new HttpError(400, 'INVALID_COLLEGE', 'Selected college was not found');
}

async function ensureDepartmentInCollege(client, departmentId, collegeId) {
  if (!departmentId) return;
  const found = await client.query(
    'SELECT id FROM departments WHERE id=$1 AND college_id=$2',
    [departmentId, collegeId]
  );
  if (!found.rowCount) throw new HttpError(400, 'INVALID_DEPARTMENT', 'Selected department is not in this college');
}

async function createManagedUser(client, input, collegeId) {
  const temporaryPassword = randomBytes(18).toString('base64url');
  const passwordHash = await bcrypt.hash(temporaryPassword, 12);
  const created = await client.query(
    `INSERT INTO users(email,full_name,password_hash,role,department_id,college_id,must_change_password)
     VALUES($1,$2,$3,$4,$5,$6,TRUE) RETURNING id,email,full_name,role,department_id,college_id`,
    [input.email, input.name, passwordHash, input.role, input.departmentId || null, collegeId]
  );
  const user = created.rows[0];
  if (input.role === 'student') {
    await client.query(
      `INSERT INTO student_profiles(user_id,student_no,grade_level,additional_data)
       VALUES($1,$2,$3,$4)`,
      [user.id, input.studentNo, input.gradeLevel ?? null, JSON.stringify(input.additionalData || {})]
    );
    if (input.departmentId) {
      await client.query(
        `INSERT INTO invoices(student_id,fee_structure_id,amount_due)
         SELECT $1,id,amount FROM fee_structures WHERE department_id=$2
         ON CONFLICT(student_id,fee_structure_id) DO NOTHING`,
        [user.id, input.departmentId]
      );
    }
  } else if (input.role === 'faculty') {
    await client.query(
      'INSERT INTO faculty_profiles(user_id,employee_no) VALUES($1,$2)',
      [user.id, input.employeeNo]
    );
  }
  return {
    user: {
      id: Number(user.id), email: user.email, fullName: user.full_name, role: user.role,
      departmentId: user.department_id === null ? null : Number(user.department_id),
      collegeId: Number(user.college_id)
    },
    temporaryPassword
  };
}

router.get('/colleges', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT id,code,name FROM colleges
     WHERE ($1::bigint IS NULL OR id=$1)
     ORDER BY name`,
    [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.post('/colleges', asyncHandler(async (req, res) => {
  if (req.user.collegeId !== null) {
    throw new HttpError(403, 'GLOBAL_ADMIN_REQUIRED', 'Only a global admin can create colleges');
  }
  const input = validate(z.object({ code: safeText(20), name: safeText(120) }), req.body);
  const result = await query(
    'INSERT INTO colleges(code,name) VALUES($1,$2) RETURNING id,code,name',
    [input.code.toUpperCase(), input.name]
  );
  res.status(201).json({ college: { ...result.rows[0], id: Number(result.rows[0].id) } });
}));

router.get('/departments', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT id,code,name,college_id AS "collegeId" FROM departments
     WHERE ($1::bigint IS NULL OR college_id=$1) ORDER BY name`,
    [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.post('/departments', asyncHandler(async (req, res) => {
  const input = validate(z.object({ code: safeText(20), name: safeText(120), collegeId: optionalId }), req.body);
  const collegeId = resolveCollegeId(req, input.collegeId);
  await ensureCollege(pool, collegeId);
  const result = await query(
    `INSERT INTO departments(college_id,code,name)
     VALUES($1,$2,$3) RETURNING id,code,name,college_id AS "collegeId"`,
    [collegeId, input.code.toUpperCase(), input.name]
  );
  res.status(201).json({ department: { ...result.rows[0], id: Number(result.rows[0].id), collegeId: Number(result.rows[0].collegeId) } });
}));

router.get('/courses', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT c.id,c.code,c.title,c.credits,c.semester,d.id AS "departmentId",d.name AS department
     FROM courses c JOIN departments d ON d.id=c.department_id
     WHERE ($1::bigint IS NULL OR d.college_id=$1)
     ORDER BY d.name,c.semester,c.code`,
    [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id), departmentId: Number(row.departmentId) })) });
}));

router.post('/courses', asyncHandler(async (req, res) => {
  const input = validate(z.object({
    departmentId: z.coerce.number().int().positive(), code: safeText(30),
    title: safeText(160), credits: z.coerce.number().int().min(1).max(12),
    semester: z.coerce.number().int().min(1).max(12)
  }), req.body);
  const department = await query(
    'SELECT id FROM departments WHERE id=$1 AND ($2::bigint IS NULL OR college_id=$2)',
    [input.departmentId, req.user.collegeId]
  );
  if (!department.rowCount) throw new HttpError(400, 'INVALID_DEPARTMENT', 'Selected department is not in this college');
  const result = await query(
    `INSERT INTO courses(department_id,code,title,credits,semester)
     VALUES($1,$2,$3,$4,$5) RETURNING id,department_id AS "departmentId",code,title,credits,semester`,
    [input.departmentId, input.code.toUpperCase(), input.title, input.credits, input.semester]
  );
  res.status(201).json({ course: { ...result.rows[0], id: Number(result.rows[0].id), departmentId: Number(result.rows[0].departmentId) } });
}));

router.get('/users', asyncHandler(async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const result = await query(
    `SELECT u.id,u.email,u.full_name AS "fullName",u.role,u.department_id AS "departmentId",u.is_active AS "isActive",
       u.college_id AS "collegeId",c.name AS "collegeName",
       COALESCE(sp.student_no,fp.employee_no) AS "externalId"
     FROM users u LEFT JOIN student_profiles sp ON sp.user_id=u.id
       LEFT JOIN faculty_profiles fp ON fp.user_id=u.id
       LEFT JOIN colleges c ON c.id=u.college_id
     WHERE ($1::bigint IS NULL OR u.college_id=$1)
     ORDER BY u.created_at DESC, u.id LIMIT $2 OFFSET $3`,
    [req.user.collegeId, limit, offset]
  );
  const count = await query(
    'SELECT count(*)::int AS total FROM users WHERE ($1::bigint IS NULL OR college_id=$1)',
    [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({
    ...row, id: Number(row.id),
    departmentId: row.departmentId === null ? null : Number(row.departmentId),
    collegeId: row.collegeId === null ? null : Number(row.collegeId)
  })), page, limit, total: count.rows[0].total });
}));

router.get('/students', asyncHandler(async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const { gradeLevel, collegeId: requestedCollegeId } = validate(z.object({
    gradeLevel: z.coerce.number().int().min(1).max(12).optional(),
    collegeId: optionalId
  }), req.query);
  if (req.user.collegeId !== null && requestedCollegeId && requestedCollegeId !== req.user.collegeId) {
    throw new HttpError(403, 'COLLEGE_FORBIDDEN', 'Only your own college is available');
  }
  const collegeId = req.user.collegeId === null
    ? requestedCollegeId || null
    : req.user.collegeId;
  const result = await query(
    `SELECT u.id,u.email,u.full_name AS "fullName",sp.student_no AS "studentNo",
       sp.grade_level AS "gradeLevel",sp.additional_data AS "additionalData",
       u.college_id AS "collegeId",c.name AS "collegeName"
     FROM users u JOIN student_profiles sp ON sp.user_id=u.id
     JOIN colleges c ON c.id=u.college_id
     WHERE u.role='student' AND u.is_active=TRUE
       AND ($1::bigint IS NULL OR u.college_id=$1)
       AND ($2::smallint IS NULL OR sp.grade_level=$2)
     ORDER BY sp.grade_level NULLS LAST,u.full_name,u.id
     LIMIT $3 OFFSET $4`,
    [collegeId, gradeLevel || null, limit, offset]
  );
  const [count, colleges] = await Promise.all([
    query(
      `SELECT count(*)::int AS total FROM users u JOIN student_profiles sp ON sp.user_id=u.id
       WHERE u.role='student' AND u.is_active=TRUE
         AND ($1::bigint IS NULL OR u.college_id=$1)
         AND ($2::smallint IS NULL OR sp.grade_level=$2)`,
      [collegeId, gradeLevel || null]
    ),
    query(
      `SELECT id,name FROM colleges
       WHERE ($1::bigint IS NULL OR id=$1) ORDER BY name`,
      [req.user.collegeId]
    )
  ]);
  res.json({ data: result.rows.map((row) => ({
    ...row, id: Number(row.id), collegeId: Number(row.collegeId),
    gradeLevel: row.gradeLevel === null ? null : Number(row.gradeLevel)
  })), page, limit, total: count.rows[0].total,
  colleges: colleges.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.patch('/users/:id/status', asyncHandler(async (req, res) => {
  const userId = validate(z.coerce.number().int().positive(), req.params.id);
  const { isActive } = validate(z.object({ isActive: z.boolean() }), req.body);
  if (userId === Number(req.user.id) && !isActive) {
    throw new HttpError(400, 'CANNOT_DISABLE_SELF', 'You cannot deactivate your own account');
  }
  const result = await query(
    `UPDATE users SET is_active=$1,updated_at=now()
     WHERE id=$2 AND ($3::bigint IS NULL OR college_id=$3)
     RETURNING id,is_active AS "isActive"`,
    [isActive, userId, req.user.collegeId]
  );
  if (!result.rowCount) throw new HttpError(404, 'USER_NOT_FOUND', 'Account was not found');
  res.json({ user: { id: Number(result.rows[0].id), isActive: result.rows[0].isActive } });
}));

router.post('/users', asyncHandler(async (req, res) => {
  const input = validate(userInput, req.body);
  if (input.role === 'admin' && req.user.collegeId !== null) {
    throw new HttpError(403, 'GLOBAL_ADMIN_REQUIRED', 'Only a global admin can create college admins');
  }
  const collegeId = resolveCollegeId(req, input.collegeId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ensureCollege(client, collegeId);
    await ensureDepartmentInCollege(client, input.departmentId, collegeId);
    const result = await createManagedUser(client, input, collegeId);
    await client.query('COMMIT');
    res.status(201).json(result);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.post('/users/import', asyncHandler(async (req, res) => {
  const input = validate(studentImportBatchSchema, req.body);
  const collegeId = resolveCollegeId(req, input.collegeId);
  const errors = [];
  const classCounts = {};
  const seenEmails = new Set();
  const seenStudentNumbers = new Set();
  const validRows = [];

  input.rows.forEach((sourceRow, index) => {
    const rowNumber = input.startRow + index;
    try {
      const row = validate(importedStudentInput, mapStudentCsvRow(sourceRow));
      if (seenEmails.has(row.email) || seenStudentNumbers.has(row.studentNo)) {
        errors.push({ row: rowNumber, message: 'Email or student number is duplicated in this file' });
        return;
      }
      seenEmails.add(row.email);
      seenStudentNumbers.add(row.studentNo);
      validRows.push({ ...row, rowNumber });
    } catch (error) {
      errors.push({
        row: rowNumber,
        message: error?.message === 'Class/grade must be a value from 1 to 12'
          ? error.message
          : error?.details
            ? error.details.map((item) => `${item.field}: ${item.message}`).join('; ')
            : 'Could not validate this row'
      });
    }
  });

  const client = await pool.connect();
  let created = [];
  try {
    await client.query('BEGIN');
    await ensureCollege(client, collegeId);
    if (validRows.length) {
      const [existingEmails, existingStudentNumbers] = await Promise.all([
        client.query('SELECT email FROM users WHERE email=ANY($1::text[])', [validRows.map((row) => row.email)]),
        client.query('SELECT student_no FROM student_profiles WHERE student_no=ANY($1::text[])',
          [validRows.map((row) => row.studentNo)])
      ]);
      const emailSet = new Set(existingEmails.rows.map((row) => row.email));
      const studentNumberSet = new Set(existingStudentNumbers.rows.map((row) => row.student_no));
      const eligibleRows = validRows.filter((row) => {
        const duplicate = emailSet.has(row.email) || studentNumberSet.has(row.studentNo);
        if (duplicate) errors.push({ row: row.rowNumber, message: 'Email or student number already exists' });
        return !duplicate;
      });

      // These generated passwords have 144 bits of randomness and must be changed at first sign-in.
      const preparedRows = await Promise.all(eligibleRows.map(async (row) => {
        const temporaryPassword = randomBytes(18).toString('base64url');
        return {
          ...row,
          temporaryPassword,
          passwordHash: await bcrypt.hash(temporaryPassword, 4)
        };
      }));

      if (preparedRows.length) {
        const userValues = [];
        const userTuples = preparedRows.map((row, index) => {
          const first = index * 6 + 1;
          userValues.push(row.email, row.name, row.passwordHash, 'student', collegeId, true);
          return `($${first},$${first + 1},$${first + 2},$${first + 3},$${first + 4},$${first + 5})`;
        });
        const insertedUsers = await client.query(
          `INSERT INTO users(email,full_name,password_hash,role,college_id,must_change_password)
           VALUES ${userTuples.join(',')}
           ON CONFLICT(email) DO NOTHING
           RETURNING id,email,full_name AS "fullName",college_id AS "collegeId"`,
          userValues
        );
        const usersByEmail = new Map(insertedUsers.rows.map((user) => [user.email, user]));
        for (const row of preparedRows) {
          if (!usersByEmail.has(row.email)) errors.push({ row: row.rowNumber, message: 'Email already exists' });
        }

        const profileRows = preparedRows.filter((row) => usersByEmail.has(row.email));
        if (profileRows.length) {
          const profileValues = [];
          const profileTuples = profileRows.map((row, index) => {
            const user = usersByEmail.get(row.email);
            const first = index * 4 + 1;
            profileValues.push(user.id, row.studentNo, row.gradeLevel, JSON.stringify(row.additionalData));
            return `($${first},$${first + 1},$${first + 2},$${first + 3}::jsonb)`;
          });
          const insertedProfiles = await client.query(
            `INSERT INTO student_profiles(user_id,student_no,grade_level,additional_data)
             VALUES ${profileTuples.join(',')}
             ON CONFLICT(student_no) DO NOTHING
             RETURNING user_id`,
            profileValues
          );
          const insertedProfileIds = new Set(insertedProfiles.rows.map((row) => String(row.user_id)));
          const failedProfileIds = [];
          created = profileRows.flatMap((row) => {
            const user = usersByEmail.get(row.email);
            if (!insertedProfileIds.has(String(user.id))) {
              failedProfileIds.push(user.id);
              errors.push({ row: row.rowNumber, message: 'Student number already exists' });
              return [];
            }
            const className = row.gradeLevel === null ? 'Unspecified' : String(row.gradeLevel);
            classCounts[className] = (classCounts[className] || 0) + 1;
            return [{
              user: {
                id: Number(user.id), email: user.email, fullName: user.fullName,
                role: 'student', departmentId: null, collegeId,
                studentNo: row.studentNo, gradeLevel: row.gradeLevel
              },
              temporaryPassword: row.temporaryPassword,
              row: row.rowNumber
            }];
          });
          if (failedProfileIds.length) {
            await client.query('DELETE FROM users WHERE id=ANY($1::bigint[])', [failedProfileIds]);
          }
        }
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  errors.sort((left, right) => left.row - right.row);
  res.status(201).json({ created, errors, classCounts });
}));

router.get('/terms', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT id,name,starts_on AS "startsOn",ends_on AS "endsOn",college_id AS "collegeId"
     FROM academic_terms WHERE ($1::bigint IS NULL OR college_id=$1)
     ORDER BY starts_on DESC`,
    [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.post('/terms', asyncHandler(async (req, res) => {
  const input = validate(z.object({
    name: safeText(100), startsOn: z.string().date(), endsOn: z.string().date(),
    collegeId: optionalId
  }).refine((value) => value.endsOn >= value.startsOn, { path: ['endsOn'], message: 'End date must be on or after start date' }), req.body);
  const collegeId = resolveCollegeId(req, input.collegeId);
  await ensureCollege(pool, collegeId);
  const result = await query(
    `INSERT INTO academic_terms(college_id,name,starts_on,ends_on)
     VALUES($1,$2,$3,$4)
     RETURNING id,name,starts_on AS "startsOn",ends_on AS "endsOn",college_id AS "collegeId"`,
    [collegeId, input.name, input.startsOn, input.endsOn]
  );
  res.status(201).json({ term: { ...result.rows[0], id: Number(result.rows[0].id), collegeId: Number(result.rows[0].collegeId) } });
}));

router.get('/offerings', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT o.id,d.college_id AS "collegeId",o.retired_on AS retired,o.section,o.term_id AS "termId",t.name AS term,c.id AS "courseId",
       c.code,c.title,d.name AS department,u.full_name AS faculty,
       count(os.student_id)::int AS students
     FROM course_offerings o JOIN academic_terms t ON t.id=o.term_id
     JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=c.department_id
     JOIN users u ON u.id=o.faculty_id LEFT JOIN offering_students os ON os.offering_id=o.id
     WHERE ($1::bigint IS NULL OR d.college_id=$1)
     GROUP BY o.id,t.name,t.starts_on,c.id,d.name,d.college_id,u.full_name ORDER BY t.starts_on DESC,c.code,o.section`
    , [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id), courseId: Number(row.courseId), termId: Number(row.termId) })) });
}));

router.post('/offerings', asyncHandler(async (req, res) => {
  const input = validate(z.object({
    courseId: z.coerce.number().int().positive(), termId: z.coerce.number().int().positive(),
    section: safeText(20), facultyId: z.coerce.number().int().positive()
  }), req.body);
  const placement = await query(
    `SELECT d.college_id AS "collegeId" FROM courses c
     JOIN departments d ON d.id=c.department_id
     JOIN academic_terms t ON t.id=$2 AND t.college_id=d.college_id
     WHERE c.id=$1 AND ($3::bigint IS NULL OR d.college_id=$3)`,
    [input.courseId, input.termId, req.user.collegeId]
  );
  if (!placement.rowCount) throw new HttpError(400, 'INVALID_COURSE_TERM', 'Course and term must belong to this college');
  const faculty = await query(
    `SELECT id FROM users WHERE id=$1 AND role='faculty' AND is_active=TRUE AND college_id=$2`,
    [input.facultyId, placement.rows[0].collegeId]
  );
  if (!faculty.rowCount) throw new HttpError(400, 'INVALID_FACULTY', 'Selected faculty account is not active in this college');
  const result = await query(
    `INSERT INTO course_offerings(course_id,term_id,section,faculty_id)
     VALUES($1,$2,$3,$4) RETURNING id,course_id AS "courseId",term_id AS "termId",section,faculty_id AS "facultyId"`,
    [input.courseId, input.termId, input.section, input.facultyId]
  );
  res.status(201).json({ offering: { ...result.rows[0], id: Number(result.rows[0].id) } });
}));

router.post('/offerings/:id/students', asyncHandler(async (req, res) => {
  const offeringId = validate(z.coerce.number().int().positive(), req.params.id);
  const { studentIds } = validate(z.object({
    studentIds: z.array(z.coerce.number().int().positive()).min(1).max(500)
  }), req.body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const offering = await client.query(
      `SELECT d.college_id AS "collegeId" FROM course_offerings o
       JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=c.department_id
       WHERE o.id=$1 AND ($2::bigint IS NULL OR d.college_id=$2)`,
      [offeringId, req.user.collegeId]
    );
    if (!offering.rowCount) throw new HttpError(404, 'OFFERING_NOT_FOUND', 'Course section was not found');
    await lockSchedule(client, offering.rows[0].collegeId, req.user.id);
    const active = await client.query('SELECT 1 FROM course_offerings WHERE id=$1 AND retired_on IS NULL',[offeringId]);
    if (!active.rowCount) throw new HttpError(409,'RETIRED','This section has been retired');
    const students = await client.query(
      `SELECT id FROM users WHERE id=ANY($1::bigint[]) AND role='student'
       AND college_id=$2 AND is_active=TRUE`,
      [studentIds, offering.rows[0].collegeId]
    );
    if (students.rowCount !== new Set(studentIds).size) {
      throw new HttpError(400, 'INVALID_STUDENT', 'Students must be active and belong to this college');
    }
    await client.query(
      'INSERT INTO offering_students(offering_id,student_id) SELECT $1,unnest($2::bigint[]) ON CONFLICT DO NOTHING',
      [offeringId,studentIds]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  res.status(200).json({ enrolled: studentIds.length });
}));

router.get('/fees', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT f.id,f.amount,f.currency,f.due_date AS "dueDate",f.term_id AS "termId",
      t.name AS term,d.id AS "departmentId",d.name AS department
     FROM fee_structures f JOIN academic_terms t ON t.id=f.term_id
     JOIN departments d ON d.id=f.department_id
     WHERE ($1::bigint IS NULL OR d.college_id=$1)
     ORDER BY t.starts_on DESC,d.name`,
    [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id), termId: Number(row.termId), departmentId: Number(row.departmentId) })) });
}));

router.get('/invoices', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT i.id,u.full_name AS student,sp.student_no AS "studentNo",u.email,
      i.amount_due AS "amountDue",f.currency,f.due_date AS "dueDate",t.name AS term,
      COALESCE(sum(p.amount),0) AS paid
     FROM invoices i JOIN student_profiles sp ON sp.user_id=i.student_id
     JOIN users u ON u.id=i.student_id JOIN fee_structures f ON f.id=i.fee_structure_id
     JOIN academic_terms t ON t.id=f.term_id LEFT JOIN payments p ON p.invoice_id=i.id
     WHERE ($1::bigint IS NULL OR u.college_id=$1)
     GROUP BY i.id,u.full_name,sp.student_no,u.email,f.currency,f.due_date,t.name
     ORDER BY f.due_date,u.full_name`,
    [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => {
    const amountDue = Number(row.amountDue);
    const paid = Number(row.paid);
    return { ...row, id: Number(row.id), amountDue, paid, balance: Math.max(0, amountDue - paid) };
  }) });
}));

router.post('/invoices/:id/payments', asyncHandler(async (req, res) => {
  const invoiceId = validate(z.coerce.number().int().positive(), req.params.id);
  const input = validate(z.object({
    amount: z.coerce.number().positive().max(999999999),
    reference: z.string().trim().min(1).max(120).optional()
  }), req.body);
  const client = await pool.connect();
  let payment;
  try {
    await client.query('BEGIN');
    const invoice = await client.query(
      `SELECT i.amount_due FROM invoices i JOIN users u ON u.id=i.student_id
       WHERE i.id=$1 AND ($2::bigint IS NULL OR u.college_id=$2)
       FOR UPDATE OF i`,
      [invoiceId, req.user.collegeId]
    );
    if (!invoice.rowCount) throw new HttpError(404, 'INVOICE_NOT_FOUND', 'Invoice was not found');
    const totals = await client.query(
      'SELECT COALESCE(sum(amount),0) AS paid FROM payments WHERE invoice_id=$1',
      [invoiceId]
    );
    const balance = Number(invoice.rows[0].amount_due) - Number(totals.rows[0].paid);
    if (input.amount > balance) throw new HttpError(400, 'PAYMENT_EXCEEDS_BALANCE', 'Payment exceeds the invoice balance');
    payment = await client.query(
      `INSERT INTO payments(invoice_id,amount,reference) VALUES($1,$2,$3)
       RETURNING id,invoice_id AS "invoiceId",amount,paid_at AS "paidAt",reference`,
      [invoiceId, input.amount, input.reference || null]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  res.status(201).json({ payment: { ...payment.rows[0], id: Number(payment.rows[0].id), invoiceId: Number(payment.rows[0].invoiceId), amount: Number(payment.rows[0].amount) } });
}));

router.post('/fees', asyncHandler(async (req, res) => {
  const input = validate(z.object({
    departmentId: z.coerce.number().int().positive(), termId: z.coerce.number().int().positive(),
    amount: z.coerce.number().nonnegative().max(999999999),
    currency: currencyInput.default('INR'), dueDate: z.string().date()
  }), req.body);
  const client = await pool.connect();
  let result;
  try {
    await client.query('BEGIN');
    const placement = await client.query(
      `SELECT d.college_id AS "collegeId" FROM departments d
       JOIN academic_terms t ON t.id=$2 AND t.college_id=d.college_id
       WHERE d.id=$1 AND ($3::bigint IS NULL OR d.college_id=$3)`,
      [input.departmentId, input.termId, req.user.collegeId]
    );
    if (!placement.rowCount) throw new HttpError(400, 'INVALID_FEE_SCOPE', 'Department and term must belong to this college');
    result = await client.query(
      `INSERT INTO fee_structures(department_id,term_id,amount,currency,due_date)
       VALUES($1,$2,$3,$4,$5) RETURNING id,department_id AS "departmentId",term_id AS "termId",amount,currency,due_date AS "dueDate"`,
      [input.departmentId, input.termId, input.amount, input.currency, input.dueDate]
    );
    await client.query(
      `INSERT INTO invoices(student_id,fee_structure_id,amount_due)
       SELECT sp.user_id,$1,$2 FROM student_profiles sp JOIN users u ON u.id=sp.user_id
       WHERE u.department_id=$3 AND u.college_id=$4 AND u.is_active=TRUE`,
      [result.rows[0].id, input.amount, input.departmentId, placement.rows[0].collegeId]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  res.status(201).json({ fee: { ...result.rows[0], id: Number(result.rows[0].id) } });
}));

router.get('/exams', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT e.id,e.title,e.exam_type AS "examType",e.scheduled_at AS "scheduledAt",e.room,
      c.code,c.title AS course,o.section
     FROM exams e JOIN course_offerings o ON o.id=e.offering_id JOIN courses c ON c.id=o.course_id
     JOIN departments d ON d.id=c.department_id
     WHERE ($1::bigint IS NULL OR d.college_id=$1)
     ORDER BY e.scheduled_at DESC`
    , [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.post('/exams', asyncHandler(async (req, res) => {
  const input = validate(z.object({
    offeringId: z.coerce.number().int().positive(), title: safeText(160),
    examType: z.enum(['internal','mid_sem','end_sem']), scheduledAt: z.string().datetime(),
    room: z.string().trim().max(80).nullable().optional()
  }), req.body);
  const offering = await query(
    `SELECT o.id FROM course_offerings o
     JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=c.department_id
     WHERE o.id=$1 AND ($2::bigint IS NULL OR d.college_id=$2)`,
    [input.offeringId, req.user.collegeId]
  );
  if (!offering.rowCount) throw new HttpError(404, 'OFFERING_NOT_FOUND', 'Course section was not found');
  const result = await query(
    `INSERT INTO exams(offering_id,title,exam_type,scheduled_at,room)
     VALUES($1,$2,$3,$4,$5) RETURNING id,title,exam_type AS "examType",scheduled_at AS "scheduledAt",room`,
    [input.offeringId, input.title, input.examType, input.scheduledAt, input.room || null]
  );
  res.status(201).json({ exam: { ...result.rows[0], id: Number(result.rows[0].id) } });
}));

router.get('/announcements', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT a.id,a.title,a.body,a.audience,a.department_id AS "departmentId",a.created_at AS "createdAt",
      d.name AS department,u.full_name AS author FROM announcements a
     LEFT JOIN departments d ON d.id=a.department_id JOIN users u ON u.id=a.created_by
     WHERE ($1::bigint IS NULL OR a.college_id=$1)
     ORDER BY a.created_at DESC`
    , [req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id), departmentId: row.departmentId === null ? null : Number(row.departmentId) })) });
}));

router.post('/announcements', asyncHandler(async (req, res) => {
  const input = validate(z.object({
    title: safeText(180), body: safeText(10000), audience: z.enum(['all','students','faculty','department']),
    departmentId: z.coerce.number().int().positive().nullable().optional(),
    collegeId: optionalId
  }).superRefine((data, ctx) => {
    if (data.audience === 'department' && !data.departmentId) ctx.addIssue({ code: 'custom', path: ['departmentId'], message: 'Department is required for department audience' });
    if (data.audience !== 'department' && data.departmentId) ctx.addIssue({ code: 'custom', path: ['departmentId'], message: 'Department is only valid for department audience' });
  }), req.body);
  const collegeId = resolveCollegeId(req, input.collegeId);
  await ensureCollege(pool, collegeId);
  if (input.departmentId) await ensureDepartmentInCollege(pool, input.departmentId, collegeId);
  const result = await query(
    `INSERT INTO announcements(title,body,audience,department_id,college_id,created_by)
     VALUES($1,$2,$3,$4,$5,$6)
     RETURNING id,title,body,audience,department_id AS "departmentId",college_id AS "collegeId",created_at AS "createdAt"`,
    [input.title, input.body, input.audience, input.departmentId || null, collegeId, req.user.id]
  );
  res.status(201).json({ announcement: { ...result.rows[0], id: Number(result.rows[0].id), collegeId: Number(result.rows[0].collegeId) } });
}));

router.get('/service-registration', asyncHandler(async (req, res) => {
  const [settings, registrations, colleges] = await Promise.all([
    query(
      `SELECT s.id,s.college_id AS "collegeId",c.name AS "collegeName",
         s.academic_year AS "academicYear",s.service_name AS "serviceName",
         s.amount,s.currency,s.is_open AS "isOpen",s.updated_at AS "updatedAt"
       FROM student_service_settings s JOIN colleges c ON c.id=s.college_id
       WHERE ($1::bigint IS NULL OR s.college_id=$1)
       ORDER BY s.is_open DESC,s.academic_year DESC,c.name`,
      [req.user.collegeId]
    ),
    query(
      `SELECT r.id,r.student_id AS "studentId",u.full_name AS "studentName",
         sp.student_no AS "studentNo",sp.grade_level AS "gradeLevel",
         r.college_id AS "collegeId",c.name AS "collegeName",
         r.academic_year AS "academicYear",r.service_name AS "serviceName",
         r.amount,r.currency,r.status,r.created_at AS "createdAt"
       FROM student_service_registrations r
       JOIN users u ON u.id=r.student_id
       JOIN student_profiles sp ON sp.user_id=u.id
       JOIN colleges c ON c.id=r.college_id
       WHERE ($1::bigint IS NULL OR r.college_id=$1)
       ORDER BY r.created_at DESC,r.id LIMIT $2`,
      [req.user.collegeId, req.query.all === 'true' ? null : 200]
    ),
    query(
      `SELECT id,name FROM colleges
       WHERE ($1::bigint IS NULL OR id=$1) ORDER BY name`,
      [req.user.collegeId]
    )
  ]);
  res.json({
    settings: settings.rows.map((row) => ({
      ...row, id: Number(row.id), collegeId: Number(row.collegeId), amount: Number(row.amount)
    })),
    registrations: registrations.rows.map((row) => ({
      ...row, id: Number(row.id), studentId: Number(row.studentId),
      collegeId: Number(row.collegeId), amount: Number(row.amount),
      gradeLevel: row.gradeLevel === null ? null : Number(row.gradeLevel)
    })),
    colleges: colleges.rows.map((row) => ({ ...row, id: Number(row.id) }))
  });
}));

router.put('/service-registration/settings', asyncHandler(async (req, res) => {
  const input = validate(z.object({
    collegeId: optionalId,
    academicYear: safeText(30),
    isOpen: z.boolean()
  }), req.body);
  const collegeId = resolveCollegeId(req, input.collegeId);
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    await ensureCollege(client, collegeId);
    if (input.isOpen) {
      await client.query(
        `UPDATE student_service_settings SET is_open=FALSE,updated_at=now()
         WHERE college_id=$1 AND academic_year<>$2 AND is_open=TRUE`,
        [collegeId, input.academicYear]
      );
    }
    const result = await client.query(
      `INSERT INTO student_service_settings
         (college_id,academic_year,is_open,updated_by)
       VALUES($1,$2,$3,$4)
       ON CONFLICT(college_id,academic_year) DO UPDATE
         SET is_open=EXCLUDED.is_open,updated_by=EXCLUDED.updated_by,updated_at=now()
       RETURNING id,college_id AS "collegeId",academic_year AS "academicYear",
         service_name AS "serviceName",amount,currency,is_open AS "isOpen"`,
      [collegeId, input.academicYear, input.isOpen, req.user.id]
    );
    await client.query('COMMIT');
    transactionStarted = false;
    const setting = result.rows[0];
    res.json({
      setting: {
        ...setting, id: Number(setting.id), collegeId: Number(setting.collegeId),
        amount: Number(setting.amount)
      }
    });
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Failed to roll back service registration settings', { message: rollbackError.message });
      }
    }
    throw error;
  } finally {
    client.release();
  }
}));

export default router;
