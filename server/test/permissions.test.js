import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';

process.env.DATABASE_URL = 'postgres://localhost/mock';
process.env.JWT_SECRET = 'local-only-permission-tests-secret-key';
const { pool } = await import('../src/db/pool.js');
const { default: app } = await import('../src/app.js');

async function client(t, query) {
  t.mock.method(pool, 'query', async (sql, params) => {
    if (sql.includes('WHERE u.id=$1 AND u.is_active=TRUE')) {
      return { rowCount: 1, rows: [{ id: 12, email: 'test@example.edu', collegeId: 7, role: params[0] }] };
    }
    return query(sql, params);
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  return (role, path, body) => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
    method: body ? 'PATCH' : 'GET',
    headers: { Authorization: 'Bearer ' + jwt.sign({ sub: role }, process.env.JWT_SECRET), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test('each role is denied both other role namespaces before data access', async t => {
  const call = await client(t, () => assert.fail('Unexpected query'));
  const paths = ['admin/users', 'faculty/offerings', 'student/dashboard'];
  for (const role of ['admin','faculty','student']) {
    for (const path of paths.filter(p => !p.startsWith(role))) {
      assert.equal((await call(role, path)).status, 403);
    }
  }
  assert.equal((await call('student', 'admin/users/10/status', { isActive: false })).status, 403);
});

test('roster rejects other colleges and scopes faculty rows, totals and filter choices', async t => {
  let queries = 0;
  const call = await client(t, (sql, params) => {
    queries++;
    assert.match(sql, /WHERE c.id=\$1|AND u.college_id=\$1/);
    assert.equal(params[0], 7);
    return { rows: sql.includes('count(*)') ? [{ total: 0 }] : [] };
  });
  for (const role of ['admin','faculty']) {
    assert.equal((await call(role, role + '/students?collegeId=8')).status, 403);
  }
  assert.equal(queries, 0);
  assert.equal((await call('faculty', 'faculty/students')).status, 200);
  assert.equal(queries, 3);
});

test('foreign sections and marks require both faculty ownership and college membership', async t => {
  const call = await client(t, (sql, args) => {
    assert.match(sql, /o.faculty_id=\$2 AND d.college_id=\$3/);
    assert.deepEqual(args, [42,12,7]);
    return { rows: [], rowCount: 0 };
  });
  for (const path of ['offerings/42/students','assessments/42/marks']) {
    assert.equal((await call('faculty','faculty/' + path)).status, 404);
  }
});

test('status changes reject self-disable and cannot update a foreign account', async t => {
  const call = await client(t, (sql, args) => {
    assert.match(sql, /WHERE id=\$2 AND \(\$3::bigint IS NULL OR college_id=\$3\)/);
    assert.equal(args[2], 7);
    const local = args[1] === 17;
    return { rowCount: local ? 1 : 0, rows: local ? [{ id:17, isActive:args[0] }] : [] };
  });
  assert.equal((await call('admin','admin/users/12/status',{isActive:false})).status, 400);
  for (const isActive of [true,false]) {
    assert.equal((await call('admin','admin/users/18/status',{isActive})).status, 404);
    const response = await call('admin','admin/users/17/status',{isActive});
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.isActive, isActive);
  }
});

test('at-risk endpoint checks faculty, college, assignment and threshold', async t => {
  const call = await client(t, (sql, args) => {
    assert.deepEqual(args, [42,12,7]);
    assert.match(sql, /o.faculty_id=\$2 AND d.college_id=\$3/);
    return { rows: [], rowCount: 0 };
  });
  const path = 'faculty/offerings/42/at-risk';
  for (const role of ['student','admin']) assert.equal((await call(role,path)).status,403);
  assert.equal((await call('faculty',path + '?marksThreshold=200')).status,400);
  assert.equal((await call('faculty',path)).status,404);
});
