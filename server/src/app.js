import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { pool } from './db/pool.js';
import { requireAuth, requireRole } from './middleware/auth.js';
import { asyncHandler, errorHandler, HttpError } from './lib/errors.js';
import authRouter from './routes/auth.js';
import adminRouter from './routes/admin.js';
import facultyRouter from './routes/faculty.js';
import studentRouter from './routes/student.js';
import agentRouter from './routes/agent.js';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set to at least 32 characters');
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet());
if (process.env.CLIENT_ORIGIN) {
  app.use(cors({
    origin: process.env.CLIENT_ORIGIN,
    methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
    allowedHeaders: ['Content-Type','Authorization'],
    maxAge: 600
  }));
}
app.use(express.json({ limit: '1mb', strict: true }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false }));
const loginRateLimit = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false });
app.use(['/api/auth/login', '/api/auth/student/login'], loginRateLimit);
app.use('/api/auth/password', rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false }));

app.get('/api/health', asyncHandler(async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
}));
app.use('/api/auth', authRouter);
app.use('/api/agent', requireAuth, requireRole('admin', 'faculty'), agentRouter);
app.use('/api/admin', requireAuth, requireRole('admin'), adminRouter);
app.use('/api/faculty', requireAuth, requireRole('faculty'), facultyRouter);
app.use('/api/student', requireAuth, requireRole('student'), studentRouter);
app.use('/api', (req, res, next) => next(new HttpError(404, 'NOT_FOUND', 'API endpoint was not found')));
app.use(errorHandler);

export default app;
