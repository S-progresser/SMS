import { indiaDate } from './schedule.js';
import { atRiskList, validThreshold } from '../../server/src/lib/atRisk.js';
import { attendanceStats, overallAttendance } from '../../server/src/lib/academics.js';

// Public, fictional fixtures. Demo requests never reach the campus API.
const prefix = 'campusly-demo-v1:';
const roles = ['admin', 'faculty', 'student'];
const names = { admin: 'Campus Admin', faculty: 'Arjun Mehta', student: 'Aanya Rao' };
const passwords = { admin: 'AdminDemo123!', faculty: 'FacultyDemo123!', student: 'StudentDemo123!' };
const college = { id: 1, code: 'CAMP', name: 'SLNora Demo College' };
const departments = [
  { id: 1, code: 'CS', name: 'Computer Science', collegeId: 1, collegeName: college.name },
  { id: 2, code: 'MAT', name: 'Mathematics', collegeId: 1, collegeName: college.name }
];
const courses = [
  { id: 11, code: 'CS201', title: 'Data Structures', name: 'Data Structures', departmentId: 1, credits: 4 },
  { id: 12, code: 'CS204', title: 'Database Systems', name: 'Database Systems', departmentId: 1, credits: 4 },
  { id: 13, code: 'MA202', title: 'Discrete Mathematics', name: 'Discrete Mathematics', departmentId: 2, credits: 3 }
];
const offerings = courses.map((course, i) => ({
  ...course, id: 101 + i, courseId: course.id, section: ['A', 'B', 'A'][i],
  semester: 2, term: 'Semester 2', termId: 1, students: [32, 28, 30][i], faculty: names.faculty, facultyName: names.faculty
}));
const users = [
  ...roles.map((role, i) => ({
    id: i + 1, role, email: role + '@college.example', fullName: names[role],
    collegeId: 1, collegeName: college.name, departmentId: role === 'admin' ? null : 1,
    studentNo: role === 'student' ? 'DEMO001' : null, gradeLevel: role === 'student' ? 2 : null, additionalData: {}, isActive: true, mustChangePassword: false
  })),
  { id: 4, role: 'student', email: 'student2@college.example', fullName: 'Meera Shah',
    collegeId: 1, collegeName: college.name, departmentId: 1, studentNo: 'DEMO002', gradeLevel: 2, additionalData: {}, isActive: true, mustChangePassword: false }
];
// Enough fictional records to exercise multi-page search, sort and export.
for (const [index, fullName] of ['Dev Shah', 'Priya Das', 'Neha Rao', 'Aarav Jain',
  'Nila Roy', 'Ravi Kumar', 'Ira Sen', 'Tara Shah', 'Anil Patel', 'Zara Singh'].entries()) {
  users.push({ ...users[3], id: index + 5, fullName, email: 'student' + (index + 3) + '@college.example',
    studentNo: 'DEMO' + String(index + 3).padStart(3, '0'), gradeLevel: index % 2 + 1 });
}
const attendance = offerings.map((item, i) => {
  const present = [22, 19, 24][i];
  const stats = attendanceStats({ present, absent: 25 - present, excused: 1 });
  const sessions = Array.from({ length: 26 }, (_, day) => ({
    classDate: '2026-10-' + String(26 - day).padStart(2, '0'), period: i + 1,
    status: day === 0 ? 'excused' : day <= stats.absent ? 'absent' : 'present'
  }));
  return { ...item, ...stats, sessions };
});
const attendanceSummary = overallAttendance(attendance);
const announcements = [
  { id: 1, title: 'Library extended hours', body: 'The library will stay open until 8 PM during assessment week.', audience: 'Everyone' },
  { id: 2, title: 'Semester project review', body: 'Course project reviews are scheduled for the coming week.', audience: 'Everyone' }
];
const terms = [{ id: 1, name: 'Semester 2', collegeId: 1 }];
const exams = [{ id: 1, title: 'Database midterm', code: 'CS204', room: 'Hall 204',
  scheduledAt: new Date(Date.now() + 7 * 86400000).toISOString() }];
export function isDemoToken(token) {
  return typeof token === 'string' && token.startsWith(prefix);
}
export function createDemoSession(role) {
  if (!roles.includes(role)) throw new Error('Unknown demo role.');
  return { token: prefix + role, user: { ...users.find(user => user.role === role) } };
}
export function demoLogin(email, password, studentOnly = false) {
  const normalized = String(email || '').trim().toLowerCase();
  const role = roles.find(item => normalized === item + '@college.example');
  if (!role) return null;
  if (password !== passwords[role] || (studentOnly && role !== 'student')) {
    throw new Error('Email or password is incorrect.');
  }
  return createDemoSession(role);
}
export function demoRequest(path, { method = 'GET', token } = {}) {
  const role = String(token || '').slice(prefix.length);
  if (!isDemoToken(token) || !roles.includes(role)) throw new Error('Please reopen the demo.');
  if (method.toUpperCase() !== 'GET') throw new Error('This demo is read-only. Sign in with a college account to make changes.');
  const url = new URL(path, 'https://demo.invalid');
  const route = url.pathname;
  if (route === '/auth/me') return { user: createDemoSession(role).user };
  if (route === '/agent/students' && ['admin', 'faculty'].includes(role)) {
    const query = (url.searchParams.get('query') || '').trim().toLowerCase();
    const students = users.filter(user => user.role === 'student' &&
      (user.fullName.toLowerCase().includes(query) || user.studentNo.toLowerCase().includes(query)));
    return { data: structuredClone(query.length >= 2 ? students : []) };
  }
  if (!route.startsWith('/' + role + '/')) throw new Error('This page is unavailable for this demo role.');
  const risk = route.match(/^\/faculty\/offerings\/(\d+)\/at-risk$/);
  if (risk) {
    const selected = attendance.find(row => row.id === Number(risk[1]));
    const threshold = url.searchParams.get('marksThreshold') ?? '40';
    if (!selected || !validThreshold(threshold)) throw new Error('Check the course and marks threshold.');
    const records = demoAnalytics(selected).map((row, i) => ({
      ...row, earned: i % 5 === 4 ? null : [8100, 3800, 4000, 2900, 0][i % 5],
      possible: i % 5 === 4 ? null : 10000
    }));
    return atRiskList(records, Number(threshold));
  }
  if (route === '/faculty/students' || route === '/admin/students') {
    const grade = url.searchParams.get('gradeLevel');
    const data = users.filter(user => user.role === 'student' && (!grade || Number(grade) === user.gradeLevel));
    return structuredClone({ data, total: data.length, page: 1, limit: 100, colleges: [college] });
  }
  if (route.endsWith('/timetable/today') || route === '/admin/timetable/slots') {
    const date = indiaDate();
    const weekday = new Date(date+'T00:00:00Z').getUTCDay() || 7;
    const data = offerings.slice(0,2).map((o,i)=>({
      ...o,weekday,teacher:names.faculty,room:['Hall 204','Lab 3'][i],starts:['09:00','11:00'][i],
      ends:['10:00','12:00'][i],first:date,last:date,editable:true
    }));
    if (role === 'admin') return {today:date,first:date,last:date,faculty:[],data:data.map(row=>({
      ...row,...offerings.find(o=>o.id===Number(url.searchParams.get('offeringId'))),id:row.id
    }))};
    return {date,data};
  }
  const fixtures = {
    '/admin/users': { data: users, total: users.length, page: 1, limit: 100, colleges: [college] },
    '/admin/departments': { data: departments }, '/admin/courses': { data: courses },
    '/admin/offerings': { data: offerings.map(o=>({...o,collegeId:1})) }, '/admin/colleges': { data: [college] },
    '/admin/terms': { data: terms }, '/admin/announcements': { data: announcements },
    '/admin/fees': { data: [] }, '/admin/exams': { data: exams }, '/admin/invoices': { data: [] },
    '/admin/service-registration': { settings: [], registrations: [], colleges: [college] },
    '/faculty/offerings': { data: offerings }, '/faculty/announcements': { data: announcements },
    '/student/dashboard': { attendance, attendanceSummary, attendanceShortages: attendance.filter(row => row.warning).length, upcomingExams: exams, fees: [], announcements },
    '/student/attendance': { data: attendance, attendanceSummary,
      absentClasses: attendance.flatMap(({id, code, title, section, sessions}) =>
        sessions.filter(s => s.status === 'absent').map(s => ({ ...s, offeringId: id, code, title, section })))
        .sort((a, b) => b.classDate.localeCompare(a.classDate) || b.period - a.period) },
    '/student/exams': { data: exams }, '/student/grades': { cgpa: null, data: [] },
    '/student/fees': { data: [] }, '/student/materials': { data: [] },
    '/student/announcements': { data: announcements }, '/student/service-registration': { data: [] }
  };
  if (fixtures[route]) return structuredClone(fixtures[route]);
  if (/^\/faculty\/offerings\/\d+\/students$/.test(route))
    return { data: structuredClone(users.filter(user => user.role === 'student')) };
  if (/^\/faculty\/offerings\/\d+\/assessments$/.test(route))
    return { data: [{ id: 1, title: 'Internal test', assessmentType: 'internal', maxMarks: 100, marked: 2 }] };
  if (route === '/faculty/assessments/1/marks')
    return { data: [{ studentId: 3, marksObtained: 80 }, { studentId: 4, marksObtained: 82 }] };
  if (/^\/faculty\/offerings\/\d+\/(materials|attendance)$/.test(route)) return { data: [] };
  if (/^\/faculty\/offerings\/\d+\/analytics$/.test(route)) {
    const selected = attendance.find(row => row.id === Number(route.split('/')[3]));
    const students = demoAnalytics(selected);
    return { students, attendanceSummary: overallAttendance(students), averageMarks: 81 };
  }
  throw new Error('This view is unavailable in the read-only demo.');
}

function demoAnalytics(selected) {
  return users.filter(user => user.role === 'student').map(({ id, fullName, studentNo }, i) => {
    const counts = i === 0 ? selected : i === 4 ? {} : i % 3 === 0 ? { present: 7, absent: 3 } : attendance[i % attendance.length];
    const stats = attendanceStats(counts || attendance[0]);
    return { id, fullName, studentNo, ...stats, attendancePercentage: stats.percentage };
  });
}
