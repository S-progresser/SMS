import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';

const client = await pool.connect();
try {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const sampleData = await readFile(new URL('./sample-data.sql', import.meta.url), 'utf8');
  await client.query(schema);
  await client.query('BEGIN');
  await client.query(sampleData);
  const departments = await client.query('SELECT id,code,college_id FROM departments WHERE code IN ($1,$2)', ['SCI','ENG']);
  const science = departments.rows.find((row) => row.code === 'SCI').id;
  const term = await client.query('SELECT id FROM academic_terms WHERE name=$1', ['2026-27 Semester 1']);
  const course = await client.query('SELECT id FROM courses WHERE department_id=$1 AND code=$2', [science,'SCI101']);
  const password = process.env.ADMIN_PASSWORD;
  const email = process.env.ADMIN_EMAIL;
  if (!password || password.length < 12 || !email) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (minimum 12 characters) before seeding');
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const admin = await client.query(`
    INSERT INTO users(email,full_name,password_hash,role)
    VALUES ($1,'System Administrator',$2,'admin')
    ON CONFLICT(email) DO NOTHING RETURNING id
  `, [email.toLowerCase(), passwordHash]);
  if (process.env.SEED_DEMO_DATA === 'true') {
    const facultyHash = await bcrypt.hash('FacultyDemo123!', 12);
    const faculty = await client.query(`
      INSERT INTO users(email,full_name,password_hash,role,department_id,college_id)
      VALUES ('faculty@college.example','Sample Faculty',$1,'faculty',$2,$3)
      ON CONFLICT(email) DO UPDATE SET department_id=EXCLUDED.department_id,college_id=EXCLUDED.college_id RETURNING id
    `, [facultyHash, science, departments.rows.find((row) => row.code === 'SCI').college_id]);
    await client.query(`
      INSERT INTO faculty_profiles(user_id,employee_no,designation)
      VALUES ($1,'FAC-001','Lecturer') ON CONFLICT(user_id) DO NOTHING
    `, [faculty.rows[0].id]);
    const studentHash = await bcrypt.hash('StudentDemo123!', 12);
    const student = await client.query(`
      INSERT INTO users(email,full_name,password_hash,role,department_id,college_id)
      VALUES ('student@college.example','Sample Student',$1,'student',$2,$3)
      ON CONFLICT(email) DO UPDATE SET department_id=EXCLUDED.department_id,college_id=EXCLUDED.college_id RETURNING id
    `, [studentHash, science, departments.rows.find((row) => row.code === 'SCI').college_id]);
    await client.query(`
      INSERT INTO student_profiles(user_id,student_no,enrollment_year,semester)
      VALUES ($1,'STU-001',2026,1) ON CONFLICT(user_id) DO NOTHING
    `, [student.rows[0].id]);
    const offering = await client.query(`
      INSERT INTO course_offerings(course_id,term_id,section,faculty_id)
      VALUES ($1,$2,'A',$3)
      ON CONFLICT(course_id,term_id,section) DO UPDATE SET faculty_id=EXCLUDED.faculty_id RETURNING id
    `, [course.rows[0].id, term.rows[0].id, faculty.rows[0].id]);
    await client.query(`
      INSERT INTO offering_students(offering_id,student_id) VALUES ($1,$2)
      ON CONFLICT DO NOTHING
    `, [offering.rows[0].id, student.rows[0].id]);
  }
  await client.query('COMMIT');
  console.log(`Schema ready. Admin: ${admin.rows.length ? email : 'existing account retained'}`);
  if (process.env.SEED_DEMO_DATA === 'true') {
    console.log('Demo logins: faculty@college.example / FacultyDemo123!; student@college.example / StudentDemo123!');
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
