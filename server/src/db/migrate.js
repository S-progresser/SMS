import { readFile } from 'node:fs/promises';
import { pool } from './pool.js';

try {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(schema);
  const marker = await pool.query("SELECT to_regclass('slnora_migrations') AS name");
  if (!marker.rows[0].name || !(await pool.query("SELECT 1 FROM slnora_migrations WHERE name='timetable-v1'")).rowCount) {
    await pool.query(await readFile(new URL('./timetable.sql', import.meta.url), 'utf8'));
  }
  console.log('Database schema is up to date.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
