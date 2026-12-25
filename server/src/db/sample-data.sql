INSERT INTO departments(college_id,code,name)
SELECT id,'SCI','School of Science' FROM colleges WHERE code='MAIN'
UNION ALL
SELECT id,'ENG','School of Engineering' FROM colleges WHERE code='MAIN'
ON CONFLICT(college_id,code) DO UPDATE SET name=EXCLUDED.name;

INSERT INTO academic_terms(college_id,name,starts_on,ends_on)
SELECT id,'2026-27 Semester 1','2026-08-01','2026-12-20' FROM colleges WHERE code='MAIN'
ON CONFLICT(college_id,name) DO UPDATE SET
  starts_on=EXCLUDED.starts_on,
  ends_on=EXCLUDED.ends_on;

INSERT INTO courses(department_id,code,title,credits,semester)
SELECT id,'SCI101','Introduction to Data Science',4,1 FROM departments WHERE code='SCI'
ON CONFLICT(department_id,code) DO UPDATE SET
  title=EXCLUDED.title,credits=EXCLUDED.credits,semester=EXCLUDED.semester;

INSERT INTO courses(department_id,code,title,credits,semester)
SELECT id,'ENG101','Engineering Fundamentals',4,1 FROM departments WHERE code='ENG'
ON CONFLICT(department_id,code) DO UPDATE SET
  title=EXCLUDED.title,credits=EXCLUDED.credits,semester=EXCLUDED.semester;
