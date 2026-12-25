import { Router } from 'express';
import { query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { isAttendanceShortage, gradePointFromPercentage } from '../lib/academics.js';

const router = Router();

const attendanceQuery = `
  SELECT o.id,c.code,c.title,o.section,
    count(ar.status) FILTER (WHERE ar.status <> 'excused')::int AS classes,
    count(ar.status) FILTER (WHERE ar.status = 'present')::int AS present,
    CASE WHEN count(ar.status) FILTER (WHERE ar.status <> 'excused')=0 THEN 0
      ELSE round(100.0*count(ar.status) FILTER (WHERE ar.status='present')/
        count(ar.status) FILTER (WHERE ar.status<>'excused'),1) END AS percentage
  FROM offering_students os JOIN course_offerings o ON o.id=os.offering_id
  JOIN courses c ON c.id=o.course_id
  LEFT JOIN attendance_sessions s ON s.offering_id=o.id
  LEFT JOIN attendance_records ar ON ar.session_id=s.id AND ar.student_id=os.student_id
  WHERE os.student_id=$1
  GROUP BY c.id,c.code,c.title,o.id,o.section
  ORDER BY c.code
`;

async function getAttendance(studentId) {
  const result = await query(attendanceQuery, [studentId]);
  return result.rows.map((row) => ({
    ...row, id: Number(row.id), classes: Number(row.classes), present: Number(row.present),
    percentage: Number(row.percentage), warning: isAttendanceShortage(Number(row.classes), Number(row.percentage))
  }));
}

router.get('/dashboard', asyncHandler(async (req, res) => {
  const [attendance, exams, fees, announcements] = await Promise.all([
    getAttendance(req.user.id),
    query(
      `SELECT e.id,e.title,e.exam_type AS "examType",e.scheduled_at AS "scheduledAt",e.room,
        c.code,c.title AS course,o.section
       FROM offering_students os JOIN course_offerings o ON o.id=os.offering_id
       JOIN exams e ON e.offering_id=o.id JOIN courses c ON c.id=o.course_id
       WHERE os.student_id=$1 AND e.scheduled_at>=now()
       ORDER BY e.scheduled_at LIMIT 5`, [req.user.id]
    ),
    query(
      `SELECT i.id,i.amount_due AS "amountDue",f.currency,f.due_date AS "dueDate",
        t.name AS term,COALESCE(sum(p.amount),0) AS paid
       FROM invoices i JOIN fee_structures f ON f.id=i.fee_structure_id
       JOIN academic_terms t ON t.id=f.term_id LEFT JOIN payments p ON p.invoice_id=i.id
       WHERE i.student_id=$1 GROUP BY i.id,f.currency,f.due_date,t.name ORDER BY f.due_date`, [req.user.id]
    ),
    query(
      `SELECT a.id,a.title,a.body,a.audience,a.created_at AS "createdAt"
       FROM announcements a WHERE a.college_id=$3
         AND (a.audience IN ('all','students')
           OR (a.audience='department' AND a.department_id=$2))
       ORDER BY a.created_at DESC LIMIT 5`, [req.user.id, req.user.departmentId, req.user.collegeId]
    )
  ]);
  res.json({
    attendance,
    upcomingExams: exams.rows.map((row) => ({ ...row, id: Number(row.id) })),
    fees: fees.rows.map((row) => {
      const amountDue = Number(row.amountDue);
      const paid = Number(row.paid);
      return { ...row, id: Number(row.id), amountDue, paid, status: paid >= amountDue ? 'paid' : paid > 0 ? 'partial' : 'unpaid' };
    }),
    announcements: announcements.rows.map((row) => ({ ...row, id: Number(row.id) })),
    attendanceShortages: attendance.filter((item) => item.warning).length
  });
}));

router.get('/attendance', asyncHandler(async (req, res) => {
  const [attendance, sessions] = await Promise.all([
    getAttendance(req.user.id),
    query(
      `SELECT o.id AS "offeringId",c.code,c.title,o.section,
        s.class_date AS "classDate",s.period,
        to_char(s.start_time, 'HH24:MI') AS "startTime",
        to_char(s.end_time, 'HH24:MI') AS "endTime",
        ar.status
       FROM offering_students os
       JOIN course_offerings o ON o.id=os.offering_id
       JOIN courses c ON c.id=o.course_id
       JOIN attendance_sessions s ON s.offering_id=o.id
       JOIN attendance_records ar ON ar.session_id=s.id AND ar.student_id=os.student_id
       WHERE os.student_id=$1
       ORDER BY o.id,s.class_date DESC,s.period DESC`,
      [req.user.id]
    )
  ]);
  const attendanceById = new Map(attendance.map((item) => [Number(item.id), item]));
  const sessionsByOffering = new Map();
  const absentClasses = [];
  for (const session of sessions.rows) {
    const offeringId = Number(session.offeringId);
    const entry = {
      classDate: session.classDate,
      period: Number(session.period),
      startTime: session.startTime ?? null,
      endTime: session.endTime ?? null,
      status: session.status
    };
    if (!sessionsByOffering.has(offeringId)) sessionsByOffering.set(offeringId, []);
    sessionsByOffering.get(offeringId).push(entry);
    if (session.status === 'absent') {
      const course = attendanceById.get(offeringId);
      absentClasses.push({
        offeringId,
        code: session.code ?? course?.code ?? '',
        title: session.title ?? course?.title ?? '',
        section: session.section ?? course?.section ?? '',
        ...entry
      });
    }
  }
  absentClasses.sort((a, b) =>
    String(b.classDate).localeCompare(String(a.classDate)) || b.period - a.period
  );
  res.json({
    data: attendance.map((item) => ({
      ...item,
      sessions: sessionsByOffering.get(Number(item.id)) || []
    })),
    absentClasses
  });
}));

router.get('/exams', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT e.id,e.title,e.exam_type AS "examType",e.scheduled_at AS "scheduledAt",e.room,
      c.code,c.title AS course,o.section
     FROM offering_students os JOIN course_offerings o ON o.id=os.offering_id
     JOIN exams e ON e.offering_id=o.id JOIN courses c ON c.id=o.course_id
     WHERE os.student_id=$1 ORDER BY e.scheduled_at`,
    [req.user.id]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.get('/grades', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT o.id AS "offeringId",c.id AS "courseId",c.code,c.title,c.credits,t.name AS term,
      a.id AS "assessmentId",a.title AS assessment,a.assessment_type AS "assessmentType",
      a.max_marks AS "maxMarks",am.marks_obtained AS "marksObtained"
     FROM offering_students os JOIN course_offerings o ON o.id=os.offering_id
     JOIN courses c ON c.id=o.course_id JOIN academic_terms t ON t.id=o.term_id
     LEFT JOIN assessments a ON a.offering_id=o.id
     LEFT JOIN assessment_marks am ON am.assessment_id=a.id AND am.student_id=os.student_id
     WHERE os.student_id=$1 ORDER BY c.code,a.assessment_date`,
    [req.user.id]
  );
  const courses = new Map();
  for (const row of result.rows) {
    const key = Number(row.offeringId);
    if (!courses.has(key)) courses.set(key, {
      offeringId: key, courseId: Number(row.courseId), code: row.code, title: row.title,
      term: row.term, credits: Number(row.credits), assessments: []
    });
    if (row.assessmentId) {
      courses.get(key).assessments.push({
        title: row.assessment, assessmentType: row.assessmentType,
        maxMarks: Number(row.maxMarks),
        marksObtained: row.marksObtained === null ? null : Number(row.marksObtained)
      });
    }
  }
  let credits = 0;
  let gradePoints = 0;
  const data = [...courses.values()].map((course) => {
    const submitted = course.assessments.filter((item) => item.marksObtained !== null);
    const average = submitted.length
      ? submitted.reduce((sum, item) => sum + item.marksObtained / item.maxMarks * 100, 0) / submitted.length
      : null;
    const gpa = average === null ? null : gradePointFromPercentage(average);
    if (gpa !== null) {
      credits += course.credits;
      gradePoints += gpa * course.credits;
    }
    return { ...course, averagePercentage: average === null ? null : Math.round(average * 10) / 10, gradePoint: gpa };
  });
  res.json({ data, cgpa: credits ? Math.round(gradePoints / credits * 100) / 100 : null });
}));

router.get('/fees', asyncHandler(async (req, res) => {
  const [result, payments] = await Promise.all([
    query(
      `SELECT i.id,i.amount_due AS "amountDue",f.currency,f.due_date AS "dueDate",
        t.name AS term,u.full_name AS "studentName",sp.student_no AS "studentNo",
        COALESCE(sum(p.amount),0) AS paid
       FROM invoices i JOIN fee_structures f ON f.id=i.fee_structure_id
       JOIN academic_terms t ON t.id=f.term_id
       JOIN users u ON u.id=i.student_id JOIN student_profiles sp ON sp.user_id=i.student_id
       LEFT JOIN payments p ON p.invoice_id=i.id
       WHERE i.student_id=$1
       GROUP BY i.id,f.currency,f.due_date,t.name,u.full_name,sp.student_no ORDER BY f.due_date`,
      [req.user.id]
    ),
    query(
      `SELECT p.id,p.invoice_id AS "invoiceId",p.amount,p.paid_at AS "paidAt",p.reference
       FROM payments p JOIN invoices i ON i.id=p.invoice_id
       WHERE i.student_id=$1 ORDER BY p.paid_at DESC,p.id DESC`,
      [req.user.id]
    )
  ]);
  const paymentsByInvoice = new Map();
  for (const payment of payments.rows) {
    const invoiceId = Number(payment.invoiceId);
    if (!paymentsByInvoice.has(invoiceId)) paymentsByInvoice.set(invoiceId, []);
    paymentsByInvoice.get(invoiceId).push({
      id: Number(payment.id),
      amount: Number(payment.amount),
      paidAt: payment.paidAt,
      reference: payment.reference
    });
  }
  res.json({ data: result.rows.map((row) => {
    const amountDue = Number(row.amountDue);
    const paid = Number(row.paid);
    const id = Number(row.id);
    return {
      ...row, id, amountDue, paid, balance: Math.max(0, amountDue - paid),
      status: paid >= amountDue ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
      payments: paymentsByInvoice.get(id) || []
    };
  }) });
}));

router.get('/materials', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT m.id,m.title,m.url,m.created_at AS "createdAt",c.code,c.title AS course,
      o.section,u.full_name AS faculty
     FROM offering_students os JOIN course_offerings o ON o.id=os.offering_id
     JOIN study_materials m ON m.offering_id=o.id JOIN courses c ON c.id=o.course_id
     JOIN users u ON u.id=m.uploaded_by
     WHERE os.student_id=$1 ORDER BY m.created_at DESC`,
    [req.user.id]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

router.get('/announcements', asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT a.id,a.title,a.body,a.created_at AS "createdAt",u.full_name AS author
     FROM announcements a JOIN users u ON u.id=a.created_by
     WHERE a.college_id=$3 AND (a.audience IN ('all','students')
       OR (a.audience='department' AND a.department_id=$2))
     ORDER BY a.created_at DESC`,
    [req.user.id, req.user.departmentId, req.user.collegeId]
  );
  res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
}));

async function activeServiceSetting(collegeId) {
  const result = await query(
    `SELECT id,college_id AS "collegeId",academic_year AS "academicYear",
       service_name AS "serviceName",amount,currency
     FROM student_service_settings
     WHERE college_id=$1 AND is_open=TRUE`,
    [collegeId]
  );
  const row = result.rows[0];
  return row ? {
    ...row, id: Number(row.id), collegeId: Number(row.collegeId), amount: Number(row.amount)
  } : null;
}

function registrationResponse(row) {
  return row ? {
    id: Number(row.id),
    academicYear: row.academicYear,
    serviceName: row.serviceName,
    amount: Number(row.amount),
    currency: row.currency,
    status: row.status,
    createdAt: row.createdAt
  } : null;
}

router.get('/service-registration', asyncHandler(async (req, res) => {
  const service = req.user.collegeId === null ? null : await activeServiceSetting(req.user.collegeId);
  if (!service) return res.json({ service: null, registration: null });
  const result = await query(
    `SELECT id,academic_year AS "academicYear",service_name AS "serviceName",
       amount,currency,status,created_at AS "createdAt"
     FROM student_service_registrations
     WHERE student_id=$1 AND academic_year=$2`,
    [req.user.id, service.academicYear]
  );
  res.json({ service, registration: registrationResponse(result.rows[0]) });
}));

router.post('/service-registration', asyncHandler(async (req, res) => {
  if (req.user.collegeId === null) {
    throw new HttpError(409, 'SERVICE_NOT_OPEN', 'Student service registration is not open for your college');
  }
  const service = await activeServiceSetting(req.user.collegeId);
  if (!service) {
    throw new HttpError(409, 'SERVICE_NOT_OPEN', 'Student service registration is not open for your college');
  }
  const created = await query(
    `INSERT INTO student_service_registrations
       (student_id,college_id,setting_id,academic_year,service_name,amount,currency)
     VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT(student_id,academic_year) DO NOTHING
     RETURNING id,academic_year AS "academicYear",service_name AS "serviceName",
       amount,currency,status,created_at AS "createdAt"`,
    [req.user.id, service.collegeId, service.id, service.academicYear,
      service.serviceName, service.amount, service.currency]
  );
  let registration = created.rows[0];
  if (!registration) {
    const existing = await query(
      `SELECT id,academic_year AS "academicYear",service_name AS "serviceName",
         amount,currency,status,created_at AS "createdAt"
       FROM student_service_registrations
       WHERE student_id=$1 AND academic_year=$2`,
      [req.user.id, service.academicYear]
    );
    registration = existing.rows[0];
  }
  if (!registration) {
    throw new HttpError(409, 'REGISTRATION_UNAVAILABLE', 'The registration could not be created; please try again');
  }
  res.status(created.rowCount ? 201 : 200).json({
    service, registration: registrationResponse(registration)
  });
}));

export default router;
