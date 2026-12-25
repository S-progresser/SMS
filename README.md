# SLNora College Management

Responsive React dashboard with a Node/Express API and PostgreSQL. The API uses
parameterized SQL, schema validation, bcrypt password hashes, short-lived JWTs,
role middleware, rate limiting, Helmet, and structured JSON errors.

## 1. Database schema

The normalized PostgreSQL DDL, keys, checks, and indexes are in
[`server/src/db/schema.sql`](./server/src/db/schema.sql). Example departments,
terms, and courses are in [`server/src/db/sample-data.sql`](./server/src/db/sample-data.sql);
the seed runner provisions the configured admin and can optionally add demo
accounts. Tables cover users/profiles, departments, terms, courses, course
sections/enrollment, attendance sessions/records, assessments/marks, fees,
invoices/payments, exams, announcements, study materials, reset tokens, and
annual student service registration settings and requests.

## Run locally

1. Install Node.js 20+ and PostgreSQL 15+.
2. Create a database, for example `createdb college_cms`.
3. Copy `.env.example` to `.env`, set a unique `JWT_SECRET` (32+ characters),
   database URL, and an admin password.
4. Run `npm install`, then `npm run db:migrate` to apply the schema and
   `npm run db:seed` to create the initial admin account and sample academic
   data. Existing records are assigned to a `Main College` during migration.
5. Run `npm run dev`. The UI is at `http://localhost:5173` and the API at
   `http://localhost:4000/api`.

The seed command is idempotent. It inserts sample departments, courses, and an
academic term. To also add local-only demo faculty/student accounts and a sample
section, set `SEED_DEMO_DATA=true` before seeding. Those demo accounts use
published sample passwords and must never be enabled in production. Login as the
configured admin email and password; do not use example credentials in a
deployed environment.

Attendance percentages exclude excused sessions; a shortage warning starts only
after a subject has attendance records and its percentage is below 75%. GPA
uses the average percentage of entered assessments per course, weighted by
course credits for CGPA: 90–100 = 4, 80–89.99 = 3, 70–79.99 = 2,
60–69.99 = 1, and below 60 = 0.

## API conventions

All endpoints are prefixed with `/api`. Authenticated requests use
`Authorization: Bearer <token>`. JSON errors have `{ "error": { "code",
"message", "details" } }`. Pagination uses `?page=1&limit=25` and list results
return `{ "data": [], "page": 1, "limit": 25, "total": 0 }`.

| Group | Endpoint | Role | Success |
|---|---|---|---|
| Auth | `POST /auth/login` `{email,password}` | Public | 200 `{token,user}` |
| Auth | `POST /auth/student/login` `{email,password}` | Public | 200 `{token,user}`; student accounts only |
| Auth | `GET /auth/me` | Any | 200 `{user}` |
| Auth | `POST /auth/password/change` `{currentPassword,password}` | Any | 200 `{message}` |
| Auth | `POST /auth/password/forgot` `{email}` | Public | 202 generic confirmation |
| Auth | `POST /auth/password/reset` `{token,password}` | Public | 200 `{message}` |
| Admin | `GET,POST /admin/colleges` `{code,name}` | Global admin | 200 list / 201 `{college}` |
| Admin | `GET,POST /admin/departments` | Admin | 200 list / 201 `{department}` |
| Admin | `GET,POST /admin/courses` | Admin | 200 list / 201 `{course}` |
| Admin | `GET,POST /admin/users` `{email,name,role,collegeId?,departmentId?,studentNo?,employeeNo?}` | Admin | 200 list / 201 `{user,temporaryPassword}` |
| Admin | `GET /admin/students?page=1&limit=100&gradeLevel=1&collegeId=1` | Admin | Paginated roster with preserved CSV fields |
| Admin | `PATCH /admin/users/:id/status` `{isActive}` | Admin | 200 `{user}` |
| Admin | `POST /admin/users/import` `{rows,startRow,totalRows,collegeId?}` | Admin | 201 `{created,errors,classCounts}`; up to 200 student rows per batch |
| Admin | `GET,POST /admin/offerings` `{courseId,termId,section,facultyId}` | Admin | 200 list / 201 `{offering}` |
| Admin | `POST /admin/offerings/:id/students` `{studentIds:[1,2]}` | Admin | 200 `{enrolled}` |
| Admin | `GET,POST /admin/terms` `{name,startsOn,endsOn}` | Admin | 200 list / 201 `{term}` |
| Admin | `GET,POST /admin/fees` `{departmentId,termId,amount,currency,dueDate}` | Admin | 200 list / 201 `{fee}` (creates invoices for department students) |
| Admin | `GET /admin/invoices`; `POST /admin/invoices/:id/payments` `{amount,reference?}` | Admin | 200 list / 201 `{payment}` |
| Admin | `GET,POST /admin/exams` `{offeringId,title,examType,scheduledAt,room}` | Admin | 200 list / 201 `{exam}` |
| Admin | `GET,POST /admin/announcements` `{title,body,audience,departmentId?}` | Admin | 200 list / 201 `{announcement}` |
| Admin | `GET /admin/service-registration`; `PUT /admin/service-registration/settings` `{collegeId?,academicYear,isOpen}` | Admin | College-scoped settings and recent requests |
| Agent | `GET /agent/students?query=name-or-student-number` | Admin, faculty | Up to 20 authorized student matches and approved contact/address fields |
| Faculty | `GET /faculty/offerings` | Faculty | 200 `{data}` |
| Faculty | `GET /faculty/announcements` | Faculty | 200 `{data}` |
| Faculty | `GET /faculty/students?page=1&limit=100&gradeLevel=1&collegeId=1` | Faculty | Paginated all-college roster with preserved CSV fields |
| Faculty | `GET /faculty/offerings/:id/attendance?date=YYYY-MM-DD&period=1`; `POST /faculty/offerings/:id/attendance` `{date,period,records:[{studentId,status}]}` | Faculty | 200 existing marks / 201 `{saved}` |
| Faculty | `GET,POST /faculty/offerings/:id/assessments`; POST `{title,assessmentType,maxMarks,assessmentDate}` | Faculty | 200 `{data}` / 201 `{assessment}` |
| Faculty | `GET,PUT /faculty/assessments/:id/marks`; PUT `{marks:[{studentId,marksObtained}]}` | Faculty | 200 `{data}` / 200 `{saved}` |
| Faculty | `GET,POST /faculty/offerings/:id/materials`; POST `{title,url}` | Faculty | 200 `{data}` / 201 `{material}` |
| Faculty | `GET /faculty/offerings/:id/analytics` | Faculty | 200 `{students,attendance,averageMarks}` |
| Student | `GET /student/dashboard` | Student | 200 dashboard with 75% attendance warning |
| Student | `GET /student/attendance` | Student | 200 subject attendance with class-by-class dates, periods, and statuses |
| Student | `GET /student/exams`, `GET /student/fees`, `GET /student/materials`, `GET /student/announcements` | Student | 200 `{data}`; fee rows include recorded payment history for printable receipts |
| Student | `GET /student/grades` | Student | 200 `{data,cgpa}` |
| Student | `GET,POST /student/service-registration` | Student | Current academic-year service and pending registration request |

Student Service Registration is configured by an admin using an academic-year
label. The fee is ₹100 INR per student for that year, with at most one open year
per college and one request per student per academic year. The displayed QR is
explicitly a demo-only text QR; it does not collect money, verify payment, or
activate a registration. Requests remain `pending_payment` until a real payment
provider and verified server-side confirmation are integrated. The staff
assistant performs a private database lookup only (no external AI); faculty
results are limited to students in their assigned course sections.

The admin UI accepts CSV files up to 20 MB and 20,000 student rows, parsing and
submitting them in bounded API batches. Student CSV files require unique email,
student name, and student ID values.
Students can sign in at `/student/login`; that endpoint accepts student accounts
only. Imported and admin-created student accounts receive a temporary password,
which the admin can download with the student login link. Students must change
their password before any student data endpoints are available.
Common class/grade headers are mapped to a separate grade level (1–12);
unrecognized headers and values are retained and displayed in the student
roster. Optional cells remain blank. Global admins choose a college for each
import and can create college-scoped admins; college admins are restricted to
their assigned college. Faculty can browse student records across colleges.

Example login:

```http
POST /api/auth/login
Content-Type: application/json

{"email":"admin@college.example","password":"<configured admin password>"}
```

```json
{"token":"<20-minute JWT>","user":{"id":1,"email":"admin@college.example","fullName":"System Administrator","role":"admin","departmentId":null,"mustChangePassword":false}}
```

## 3. Backend implementation

```text
server/src/
  db/          schema.sql, sample-data.sql, pool.js, seed.js
  lib/         validation, errors, academic calculations, SMTP mailer
  middleware/  JWT authentication, account state, role checks
  routes/      auth, admin, faculty, student, agent
  index.js     Express configuration and route mounting
server/test/   academic calculation boundary tests
```

## 4. Frontend UI

The mobile-first React dashboard is implemented in `client/src/App.jsx` and
`client/src/styles.css`. Role-specific navigation and forms are backed by the
API: administrators manage campus data and accounts; faculty record attendance,
grades, and materials; students review attendance warnings, exams, grades, fees,
notices, and resources. The Vite dev server proxies `/api` to Express.

Unsuccessful requests use 400 validation, 401 authentication, 403 role/scope,
404 missing resource, 409 conflict, 413 upload size, 429 throttling, and 500
unexpected-error statuses. CSV rows are validated independently; import reports
bad rows without creating those users.

## Production notes

Set HTTPS, `NODE_ENV=production`, a managed PostgreSQL URL with TLS, a strong
secret, and working SMTP settings before deployment. Password-reset tokens are
stored hashed and expire after 30 minutes; reset requests return 503 until SMTP
is configured, and tokens are never exposed in API responses or logs. Use
short-lived access tokens with a refresh/session strategy
for long-running production sessions. Uploaded resources are URL references;
store files in a private object store and issue signed URLs in production.
Configure automated database backups and apply schema updates through reviewed
migrations.

### Provisioning an admin for production testing

Do not commit or expose production credentials in source code or frontend
variables. To create or reset an active admin account, provide `DATABASE_URL`
(pointing to the production database), `ADMIN_EMAIL`, and a unique
`ADMIN_PASSWORD` (12–128 characters) as secure environment variables, then run
`npm run db:admin -w server` from the project root. The command creates the
account or updates the password only when that email already belongs to an
active admin; it will not promote another role or reactivate a disabled account.
The admin must change the password after signing in. Open the deployed site from
the other system and sign in with the email and password supplied to the
command. Verify `DATABASE_URL` targets the intended production database before
running it; leave `SEED_DEMO_DATA` disabled in production.
