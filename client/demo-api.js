import { randomUUID } from 'node:crypto';

// This middleware is used exclusively by vite.demo.config.js.
const accounts = [
  { email: 'student@college.example', password: 'StudentDemo123!', fullName: 'Aanya Rao', role: 'student' },
  { email: 'faculty@college.example', password: 'FacultyDemo123!', fullName: 'Arjun Mehta', role: 'faculty' },
  { email: 'admin@college.example', password: 'AdminDemo123!', fullName: 'Campus Admin', role: 'admin' }
];
const sessions = new Map();
const courses = [
  { id: 1, code: 'CS201', title: 'Data Structures', section: 'A', semester: 2, term: 'Semester 2', credits: 4, students: 32 },
  { id: 2, code: 'CS204', title: 'Database Systems', section: 'B', semester: 2, term: 'Semester 2', credits: 3, students: 28 },
  { id: 3, code: 'MA202', title: 'Discrete Mathematics', section: 'A', semester: 2, term: 'Semester 2', credits: 3, students: 30 }
];
const attendance = courses.map((course, i) => ({ ...course, present: [22, 19, 24][i], classes: 25, percentage: [88, 76, 96][i], warning: false, sessions: [] }));
const notices = [{ id: 1, title: 'Library extended hours', body: 'The main library will stay open until 8 PM during the assessment week.', audience: 'Everyone' }];
const publicUser = ({ password, ...user }) => ({ ...user, id: accounts.findIndex(a => a.email === user.email) + 1, collegeId: 1, mustChangePassword: false });

export function demoApi() {
  return {
    name: 'campusly-local-demo',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = new URL(req.url, 'http://127.0.0.1').pathname;
        if (!path.startsWith('/api/')) return next();
        const send = (status, data) => {
          res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(data));
        };
        if (req.method === 'POST' && ['/api/auth/login', '/api/auth/student/login'].includes(path)) {
          let raw = '';
          for await (const chunk of req) {
            raw += chunk;
            if (raw.length > 4096) return send(413, { error: { message: 'Request too large.' } });
          }
          let body;
          try { body = JSON.parse(raw); } catch { return send(400, { error: { message: 'Invalid request.' } }); }
          const account = accounts.find(a => a.email === String(body.email).toLowerCase() && a.password === body.password);
          if (!account || (path.includes('/student/') && account.role !== 'student')) return send(401, { error: { message: 'Invalid demo credentials.' } });
          const token = randomUUID();
          const user = publicUser(account);
          sessions.set(token, user);
          return send(200, { token, user });
        }
        const user = sessions.get((req.headers.authorization || '').replace(/^Bearer /, ''));
        if (!user) return send(401, { error: { message: 'Please sign in to the local demo.' } });
        if (path === '/api/auth/me') return send(200, { user });
        if (req.method !== 'GET') return send(405, { error: { message: 'This local demo is read-only.' } });
        const role = path.split('/')[2];
        if (role !== user.role) return send(403, { error: { message: 'This page is unavailable for this role.' } });
        const fixtures = {
          '/api/student/dashboard': { attendance, attendanceShortages: 0, upcomingExams: [{ id: 1, title: 'Database midterm', code: 'CS204', room: 'Hall 204', scheduledAt: new Date(Date.now() + 7 * 86400000).toISOString() }], fees: [], announcements: notices },
          '/api/student/attendance': { data: attendance, absentClasses: [] },
          '/api/student/exams': { data: [] },
          '/api/student/grades': { cgpa: null, data: [] },
          '/api/student/fees': { data: [] },
          '/api/student/materials': { data: [] },
          '/api/student/announcements': { data: notices },
          '/api/student/service-registration': { data: [] },
          '/api/faculty/offerings': { data: courses },
          '/api/faculty/announcements': { data: notices },
          '/api/admin/users': { total: accounts.length, data: accounts.map(publicUser) },
          '/api/admin/departments': { data: [{ id: 1, code: 'CS', name: 'Computer Science' }] },
          '/api/admin/courses': { data: courses },
          '/api/admin/offerings': { data: courses },
          '/api/admin/colleges': { data: [{ id: 1, code: 'CAMP', name: 'Campusly Demo College' }] },
          '/api/admin/announcements': { data: notices }
        };
        if (fixtures[path]) return send(200, fixtures[path]);
        return send(200, { data: [], total: 0, offerings: [], students: [], assessments: [], materials: [], fees: [], exams: [], invoices: [], terms: [], courses: [], departments: [], colleges: [], users: [], faculty: [] });
      });
    }
  };
}
