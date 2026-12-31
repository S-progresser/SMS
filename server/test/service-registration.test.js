import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { errorHandler } from '../src/lib/errors.js';

process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';
process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';

const { pool } = await import('../src/db/pool.js');
const { default: adminRouter } = await import('../src/routes/admin.js');
const { default: facultyRouter } = await import('../src/routes/faculty.js');
const { default: studentRouter } = await import('../src/routes/student.js');

async function listen(app, t) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}/api`;
}

function routerApp(path, router, user) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  app.use(path, router);
  app.use(errorHandler);
  return app;
}

test('student service registrations are idempotent and stay pending with a demo QR', async (t) => {
  const service = {
    id: '9', collegeId: '1', academicYear: '2026-27',
    serviceName: 'Student Service Registration', amount: '100.00', currency: 'INR'
  };
  let savedRegistration = null;
  const database = t.mock.method(pool, 'query', async (sql, params) => {
    if (sql.includes('FROM student_service_settings')) {
      assert.deepEqual(params, [1]);
      return { rows: [service], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO student_service_registrations')) {
      assert.match(sql, /ON CONFLICT\(student_id,academic_year\) DO NOTHING/);
      if (savedRegistration) return { rows: [], rowCount: 0 };
      savedRegistration = {
        id: '31', academicYear: params[3], serviceName: params[4],
        amount: params[5], currency: params[6], status: 'pending_payment',
        createdAt: '2026-06-01T10:00:00.000Z'
      };
      return { rows: [savedRegistration], rowCount: 1 };
    }
    if (sql.includes('FROM student_service_registrations')) {
      return { rows: savedRegistration ? [savedRegistration] : [], rowCount: savedRegistration ? 1 : 0 };
    }
    throw new Error('Unexpected database query in student registration test');
  });
  const baseUrl = await listen(routerApp('/api/student', studentRouter, { id: 17, collegeId: 1 }), t);

  const before = await fetch(`${baseUrl}/student/service-registration`);
  assert.equal(before.status, 200);
  assert.equal((await before.json()).registration, null);

  const first = await fetch(`${baseUrl}/student/service-registration`, { method: 'POST' });
  assert.equal(first.status, 201);
  assert.equal((await first.json()).registration.status, 'pending_payment');

  const duplicate = await fetch(`${baseUrl}/student/service-registration`, { method: 'POST' });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).registration.status, 'pending_payment');
  assert.equal(database.mock.callCount(), 7);
});

test('college admins can activate one configured academic year for registration', async (t) => {
  const statements = [];
  let released = false;
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('SELECT id FROM colleges')) return { rows: [{ id: '1' }], rowCount: 1 };
      if (sql.includes('INSERT INTO student_service_settings')) {
        return {
          rows: [{
            id: '9', collegeId: '1', academicYear: '2026-27',
            serviceName: 'Student Service Registration', amount: '100.00',
            currency: 'INR', isOpen: true
          }],
          rowCount: 1
        };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {
      released = true;
    }
  };
  t.mock.method(pool, 'connect', async () => client);
  const baseUrl = await listen(routerApp('/api/admin', adminRouter, { id: 5, collegeId: 1 }), t);

  const response = await fetch(`${baseUrl}/admin/service-registration/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ academicYear: '2026-27', isOpen: true })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).setting.isOpen, true);
  assert.ok(statements.some((sql) => sql.includes('UPDATE student_service_settings SET is_open=FALSE')));
  assert.ok(statements.includes('COMMIT'));
  assert.equal(released, true);
});

test('college admins cannot configure service registration for another college', async (t) => {
  let connectCalled = false;
  t.mock.method(pool, 'connect', async () => {
    connectCalled = true;
    throw new Error('Should not reach the database for a forbidden college');
  });
  const baseUrl = await listen(routerApp('/api/admin', adminRouter, { id: 5, collegeId: 1 }), t);
  const response = await fetch(`${baseUrl}/admin/service-registration/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ collegeId: 2, academicYear: '2026-27', isOpen: true })
  });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, 'COLLEGE_FORBIDDEN');
  assert.equal(connectCalled, false);
});

test('student attendance includes only that student’s class records by course', async (t) => {
  t.mock.method(pool, 'query', async (sql, params) => {
    assert.deepEqual(params, [17]);
    if (sql.includes('count(ar.status)')) {
      return {
        rows: [{
          id: '42', code: 'SCI101', title: 'Data Science', section: 'A',
          absent: 1, present: 1, excused: 0
        }],
        rowCount: 1
      };
    }
    if (sql.includes('attendance_sessions s')) {
      return {
        rows: [{
          offeringId: '42', code: 'SCI101', title: 'Data Science', section: 'A',
          classDate: '2026-11-03', period: 2, startTime: '09:30', endTime: '10:30', status: 'absent'
        }, {
          offeringId: '42', code: 'SCI101', title: 'Data Science', section: 'A',
          classDate: '2026-11-01', period: 1, startTime: '08:30', endTime: '09:30', status: 'present'
        }],
        rowCount: 2
      };
    }
    throw new Error('Unexpected database query in student attendance test');
  });
  const baseUrl = await listen(routerApp('/api/student', studentRouter, { id: 17 }), t);

  const response = await fetch(`${baseUrl}/student/attendance`);
  assert.equal(response.status, 200);
  const { data, absentClasses, attendanceSummary } = await response.json();
  assert.equal(attendanceSummary.percentage, 50);
  assert.equal(data[0].calculator.classesNeeded, 2);
  assert.equal(data[0].id, 42);
  assert.equal(data[0].warning, true);
  assert.deepEqual(data[0].sessions, [{
    classDate: '2026-11-03', period: 2, startTime: '09:30', endTime: '10:30', status: 'absent'
  }, {
    classDate: '2026-11-01', period: 1, startTime: '08:30', endTime: '09:30', status: 'present'
  }]);
  assert.deepEqual(absentClasses, [{
    offeringId: 42,
    code: 'SCI101',
    title: 'Data Science',
    section: 'A',
    classDate: '2026-11-03',
    period: 2,
    startTime: '09:30',
    endTime: '10:30',
    status: 'absent'
  }]);
});

test('student fee status returns only that student’s payment history for receipts', async (t) => {
  t.mock.method(pool, 'query', async (sql, params) => {
    assert.deepEqual(params, [17]);
    if (sql.includes('FROM invoices i')) {
      return {
        rows: [{
          id: '8', amountDue: '500.00', currency: 'INR', dueDate: '2026-12-01',
          term: '2026-27 Semester 1', studentName: 'Asha Student', studentNo: 'ST-17',
          paid: '250.00'
        }],
        rowCount: 1
      };
    }
    if (sql.includes('FROM payments p')) {
      return {
        rows: [{
          id: '15', invoiceId: '8', amount: '250.00',
          paidAt: '2026-10-12T10:00:00.000Z', reference: 'BANK-15'
        }],
        rowCount: 1
      };
    }
    throw new Error('Unexpected database query in student fee test');
  });
  const baseUrl = await listen(routerApp('/api/student', studentRouter, { id: 17 }), t);

  const response = await fetch(`${baseUrl}/student/fees`);
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data[0].studentNo, 'ST-17');
  assert.equal(data[0].balance, 250);
  assert.equal(data[0].status, 'partial');
  assert.deepEqual(data[0].payments, [{
    id: 15, amount: 250, paidAt: '2026-10-12T10:00:00.000Z', reference: 'BANK-15'
  }]);
});

test('faculty attendance saves and validates class timing', async (t) => {
  let savedSessionParams = null;
  t.mock.method(pool, 'query', async (sql) => {
    if (sql.includes('SELECT CURRENT_DATE::text AS today')) {
      return { rows: [{ today: '2026-12-12' }], rowCount: 1 };
    }
    if (sql.includes('FROM course_offerings')) {
      return { rows: [{ id: '42', faculty_id: '5' }], rowCount: 1 };
    }
    if (sql.includes('FROM attendance_sessions') && sql.includes('to_char')) {
      return { rows: [{ startTime: '09:30', endTime: '10:30' }], rowCount: 1 };
    }
    if (sql.includes('FROM attendance_sessions s JOIN attendance_records')) {
      return { rows: [{ studentId: '17', status: 'absent' }], rowCount: 1 };
    }
    throw new Error(`Unexpected pool.query: ${sql}`);
  });
  t.mock.method(pool, 'connect', async () => ({
    query: async (sql, params) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('FROM offering_students')) return { rows: [{ student_id: '17' }], rowCount: 1 };
      if (sql.includes('INSERT INTO attendance_sessions')) {
        savedSessionParams = params;
        return { rows: [{ id: '99' }], rowCount: 1 };
      }
      if (sql.includes('DELETE FROM attendance_records') || sql.includes('INSERT INTO attendance_records')) {
        return { rows: [] };
      }
      throw new Error(`Unexpected client.query: ${sql}`);
    },
    release: () => {}
  }));

  const baseUrl = await listen(routerApp('/api/faculty', facultyRouter, { id: 5 }), t);

  const invalid = await fetch(`${baseUrl}/faculty/offerings/42/attendance`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      date: '2026-12-12',
      period: 2,
      startTime: '11:00',
      endTime: '10:00',
      records: [{ studentId: 17, status: 'absent' }]
    })
  });
  assert.equal(invalid.status, 400);

  const valid = await fetch(`${baseUrl}/faculty/offerings/42/attendance`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      date: '2026-12-12',
      period: 2,
      startTime: '09:30',
      endTime: '10:30',
      records: [{ studentId: 17, status: 'absent' }]
    })
  });
  assert.equal(valid.status, 201);
  assert.deepEqual(savedSessionParams, [42, '2026-12-12', 2, '09:30', '10:30', 5]);

  const fetched = await fetch(`${baseUrl}/faculty/offerings/42/attendance?date=2026-12-12&period=2`);
  assert.equal(fetched.status, 200);
  const body = await fetched.json();
  assert.deepEqual(body.session, { startTime: '09:30', endTime: '10:30' });
  assert.deepEqual(body.data, [{ studentId: 17, status: 'absent' }]);
});

test('dashboard, subject list and faculty analytics agree on counts and exact shortages', async t => {
  const rows = [
    { id: 1, present: 1499, absent: 500, excused: 3 },
    { id: 2, present: 0, absent: 0, excused: 4 },
    { id: 3, present: 3, absent: 1, excused: 0 }
  ];
  t.mock.method(pool, 'query', async sql => {
    if (sql.includes('count(ar.status)')) return { rows };
    if (sql.includes('SELECT o.id FROM course_offerings')) return { rowCount: 1 };
    if (sql.includes('AVG(am.marks_obtained')) return { rows: [{ average: 0 }] };
    return { rows: [] };
  });
  const student = await listen(routerApp('/api/student', studentRouter, { id: 17 }), t);
  const faculty = await listen(routerApp('/api/faculty', facultyRouter, { id: 18, collegeId: 1 }), t);
  const dashboard = await (await fetch(student + '/student/dashboard')).json();
  const attendance = await (await fetch(student + '/student/attendance')).json();
  const analytics = await (await fetch(faculty + '/faculty/offerings/42/analytics')).json();
  assert.equal(dashboard.attendanceShortages, 1);
  assert.equal(dashboard.attendanceSummary.classes, 2003);
  assert.deepEqual(attendance.attendanceSummary, dashboard.attendanceSummary);
  assert.deepEqual(analytics.attendanceSummary, dashboard.attendanceSummary);
  for (const list of [dashboard.attendance, attendance.data, analytics.students]) {
    assert.deepEqual(list.map(row => row.warning), [true, false, false]);
    assert.deepEqual(list.map(row => row.hasData), [true, false, true]);
  }
});
