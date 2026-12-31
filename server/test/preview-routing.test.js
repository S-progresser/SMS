import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import jwt from 'jsonwebtoken';

process.env.DATABASE_URL = 'postgres://localhost/mock';
process.env.JWT_SECRET = 'test-only-student-timetable-route-signing-secret';

test('explicit Vercel student timetable adapter serves the protected today endpoint', async t => {
  const { default: app } = await import('../../api/student/timetable/today.js');
  const { pool } = await import('../src/db/pool.js');
  t.mock.method(pool, 'query', async (sql, values) => {
    if (sql.includes('WHERE u.id=$1 AND u.is_active=TRUE')) {
      return { rowCount: 1, rows: [{ id: 19, email: 'routing@example.invalid', collegeId: 8, role: 'student' }] };
    }
    assert.match(sql, /timetable_memberships/);
    assert.deepEqual(values, [8, 19]);
    return { rows: [{ date: '2026-12-30', data: [] }] };
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/student/timetable/today';
  assert.equal((await fetch(url)).status, 401);
  const token = jwt.sign({ sub: '19' }, process.env.JWT_SECRET);
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { date: '2026-12-30', data: [] });
});

test('both auth route depths forward to the application', async () => {
  const { default: app } = await import('../src/app.js');
  assert.equal((await import('../../api/auth/[resource].js')).default, app);
  assert.equal((await import('../../api/auth/[resource]/[action].js')).default, app);
});
