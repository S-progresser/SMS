import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { errorHandler } from '../src/lib/errors.js';

process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';
process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';

const { pool } = await import('../src/db/pool.js');
const { requireRole } = await import('../src/middleware/auth.js');
const { default: agentRouter } = await import('../src/routes/agent.js');

async function listen(app, t) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}/api`;
}

function assistantApp(user) {
  const app = express();
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  app.use('/api/agent', requireRole('admin', 'faculty'), agentRouter);
  app.use(errorHandler);
  return app;
}

test('student assistant scopes faculty lookups and only returns approved details', async (t) => {
  const database = t.mock.method(pool, 'query', async (sql, params) => {
    assert.match(sql, /os\.student_id=u\.id AND o\.faculty_id=\$4/);
    assert.deepEqual(params, [3, '%sam!%!_%', 'faculty', 21, 0]);
    return {
      rows: [{
        id: '18', fullName: 'Sam Student', studentNo: 'S-18', gradeLevel: 8,
        additionalData: {
          'Parent Contact Phone': '555-0101',
          'Home Address': '10 Main Street',
          'Father Name': 'Alex Student',
          'Medical Notes': 'Private note',
          'Student Email': 'sam@example.invalid'
        },
        collegeId: '3', collegeName: 'North Campus',
        registrationAcademicYear: '2026-27', registrationStatus: 'pending_payment',
        email: 'sam@example.invalid'
      }],
      rowCount: 1
    };
  });
  const baseUrl = await listen(assistantApp({ id: 21, role: 'faculty', collegeId: 3 }), t);
  const result = await fetch(`${baseUrl}/agent/students?query=Sam%25_`);
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.data[0].fullName, 'Sam Student');
  assert.deepEqual(body.data[0].additionalData, {
    'Parent Contact Phone': '555-0101',
    'Home Address': '10 Main Street',
    'Father Name': 'Alex Student'
  });
  assert.equal(body.data[0].serviceRegistration.status, 'pending_payment');
  assert.equal('email' in body.data[0], false);

  const deniedBaseUrl = await listen(assistantApp({ id: 25, role: 'student', collegeId: 3 }), t);
  const denied = await fetch(`${deniedBaseUrl}/agent/students?query=Sam`);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error.code, 'FORBIDDEN');
  assert.equal(database.mock.callCount(), 1);
});
