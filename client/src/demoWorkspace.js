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
const attendance = offerings.map((item, i) => ({
  ...item, present: [22, 19, 24][i], classes: 25, percentage: [88, 76, 96][i],
  warning: false, sessions: []
}));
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
  if (route === '/faculty/students' || route === '/admin/students') {
    const grade = url.searchParams.get('gradeLevel');
    const data = users.filter(user => user.role === 'student' && (!grade || Number(grade) === user.gradeLevel));
    return structuredClone({ data, total: data.length, page: 1, limit: 100, colleges: [college] });
  }
  const fixtures = {
    '/admin/users': { data: users, total: users.length, page: 1, limit: 100, colleges: [college] },
    '/admin/departments': { data: departments }, '/admin/courses': { data: courses },
    '/admin/offerings': { data: offerings }, '/admin/colleges': { data: [college] },
    '/admin/terms': { data: terms }, '/admin/announcements': { data: announcements },
    '/admin/fees': { data: [] }, '/admin/exams': { data: exams }, '/admin/invoices': { data: [] },
    '/admin/service-registration': { settings: [], registrations: [], colleges: [college] },
    '/faculty/offerings': { data: offerings }, '/faculty/announcements': { data: announcements },
    '/student/dashboard': { attendance, attendanceShortages: 0, upcomingExams: exams, fees: [], announcements },
    '/student/attendance': { data: attendance, absentClasses: [] },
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
  if (/^\/faculty\/offerings\/\d+\/analytics$/.test(route)) return {
    students: users.filter(user => user.role === 'student').map(({ id, fullName }, i) =>
      ({ id, fullName, classes: 25, present: attendance[i % attendance.length].present, attendancePercentage: attendance[i % attendance.length].percentage })),
    averageMarks: 81
  };
  throw new Error('This view is unavailable in the read-only demo.');
}
