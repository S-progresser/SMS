import { Router } from 'express';
import { query } from '../db/pool.js';
import { asyncHandler } from '../lib/errors.js';
import { validate, z } from '../lib/validation.js';

const router = Router();

function permittedStudentDetails(additionalData) {
  return Object.fromEntries(Object.entries(additionalData || {}).filter(([key, value]) => {
    if (typeof value !== 'string' || !value.trim()) return false;
    const isAddress = /(address|city|state|postal|zip|pincode)/i.test(key);
    const isParentContact = /(parent|guardian|father|mother)/i.test(key)
      && /(name|phone|mobile|contact|email)/i.test(key);
    return isAddress || isParentContact;
  }));
}

router.get('/students', asyncHandler(async (req, res) => {
  const { query: search, page } = validate(
    z.object({ query: z.string().trim().min(2).max(100), page: z.coerce.number().int().min(1).max(1000000).default(1) }),
    req.query
  );
  const escapedSearch = search.toLowerCase().replace(/[!%_]/g, '!$&');
  const result = await query(
    `SELECT u.id,u.full_name AS "fullName",sp.student_no AS "studentNo",
       sp.grade_level AS "gradeLevel",sp.additional_data AS "additionalData",
       u.college_id AS "collegeId",c.name AS "collegeName",
       registration.academic_year AS "registrationAcademicYear",
       registration.status AS "registrationStatus"
     FROM users u
     JOIN student_profiles sp ON sp.user_id=u.id
     JOIN colleges c ON c.id=u.college_id
     LEFT JOIN LATERAL (
       SELECT academic_year,status FROM student_service_registrations
       WHERE student_id=u.id ORDER BY created_at DESC LIMIT 1
     ) registration ON TRUE
     WHERE u.role='student' AND u.is_active=TRUE
       AND ($1::bigint IS NULL OR u.college_id=$1)
       AND (LOWER(u.full_name) LIKE $2 ESCAPE '!'
         OR LOWER(sp.student_no) LIKE $2 ESCAPE '!')
       AND ($3::text <> 'faculty' OR EXISTS (
         SELECT 1 FROM offering_students os
         JOIN course_offerings o ON o.id=os.offering_id
         WHERE os.student_id=u.id AND o.faculty_id=$4
       ))
     ORDER BY u.full_name,u.id LIMIT 21 OFFSET $5`,
    [req.user.collegeId, `%${escapedSearch}%`, req.user.role, req.user.id, (page - 1) * 20]
  );
  res.json({
    hasNext: result.rows.length > 20,
    data: result.rows.slice(0, 20).map((row) => ({
      id: Number(row.id),
      fullName: row.fullName,
      studentNo: row.studentNo,
      gradeLevel: row.gradeLevel === null ? null : Number(row.gradeLevel),
      collegeId: Number(row.collegeId),
      collegeName: row.collegeName,
      additionalData: permittedStudentDetails(row.additionalData),
      serviceRegistration: row.registrationAcademicYear ? {
        academicYear: row.registrationAcademicYear,
        status: row.registrationStatus
      } : null
    }))
  });
}));

export default router;
