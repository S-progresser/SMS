-- Run on a separate read-only connection. No rows means no reserved addresses.
BEGIN READ ONLY;
SELECT id, email, role, college_id, is_active
FROM users
WHERE lower(btrim(email)) IN (
  'admin@college.example', 'faculty@college.example', 'student@college.example'
)
ORDER BY id;
ROLLBACK;
