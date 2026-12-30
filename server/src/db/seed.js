import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';
import { accountEmailSchema, passwordSchema } from '../lib/validation.js';

const email = accountEmailSchema.parse(process.env.ADMIN_EMAIL);
const password = passwordSchema.parse(process.env.ADMIN_PASSWORD);
const passwordHash = await bcrypt.hash(password, 12);
const client = await pool.connect();
try {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const sampleData = await readFile(new URL('./sample-data.sql', import.meta.url), 'utf8');
  await client.query(schema);
  await client.query('BEGIN');
  await client.query(sampleData);
  const admin = await client.query(`
    INSERT INTO users(email,full_name,password_hash,role)
    VALUES ($1,'System Administrator',$2,'admin')
    ON CONFLICT(email) DO NOTHING RETURNING id
  `, [email, passwordHash]);
  await client.query('COMMIT');
  console.log(`Schema ready. Admin: ${admin.rows.length ? email : 'existing account retained'}`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
