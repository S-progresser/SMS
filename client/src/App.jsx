import { indiaDate } from './schedule.js';
import { EnrollmentCsv, Timetable, Today } from './Timetable.jsx';
import { Fragment, useCallback, useEffect, useRef, useMemo, useState } from 'react';
import { attendanceLabel, allPages, matchingRows, cellText, csvCell, tableCsv } from './table.js';
import Papa from 'papaparse';
import { QRCodeSVG } from 'qrcode.react';
import { createDemoSession, demoLogin, demoRequest, isDemoToken } from './demoWorkspace.js';
import {
  Activity, AlertTriangle, BookOpen, CalendarDays, Check, ChevronDown, CircleDollarSign,
  ClipboardCheck, GraduationCap, LayoutDashboard, LogOut, Megaphone, Printer,
  Eye, EyeOff, Menu, NotebookTabs, Plus, Search, ShieldCheck, Users, X
} from 'lucide-react';

const API = import.meta.env.VITE_API_URL || '/api';
const MAX_STUDENT_IMPORT_ROWS = 20_000;
const MAX_STUDENT_IMPORT_FILE_BYTES = 20 * 1024 * 1024;
const MAX_STUDENT_IMPORT_BATCH_ROWS = 200;
const MAX_STUDENT_IMPORT_BATCH_BYTES = 700 * 1024;
const roleLabels = { admin: 'Administrator', faculty: 'Faculty', student: 'Student' };
const navByRole = {
  admin: [
    ['overview', 'Overview', LayoutDashboard], ['departments', 'Departments', BookOpen],
    ['courses', 'Courses', NotebookTabs], ['users', 'People', Users], ['students', 'Students', GraduationCap],
    ['offerings', 'Course sections', GraduationCap], ['timetable', 'Timetable', CalendarDays], ['fees', 'Fees & exams', CircleDollarSign],
    ['service-registration', 'Service registration', CircleDollarSign],
    ['assistant', 'Student assistant', Search], ['announcements', 'Announcements', Megaphone]
  ],
  faculty: [
    ['overview', 'Overview', LayoutDashboard], ['students', 'Students', Users],
    ['assistant', 'Student assistant', Search], ['attendance', 'Attendance', ClipboardCheck],
    ['marks', 'Assessments & marks', NotebookTabs], ['materials', 'Study materials', BookOpen],
    ['analytics', 'Student analytics', Activity], ['at-risk', 'At-risk list', AlertTriangle], ['announcements', 'Announcements', Megaphone]
  ],
  student: [
    ['overview', 'Overview', LayoutDashboard], ['attendance', 'My attendance', ClipboardCheck],
    ['exams', 'Exam schedule', CalendarDays], ['grades', 'Course marks & GPA', NotebookTabs],
    ['fees', 'Fee status', CircleDollarSign], ['service-registration', 'Service registration', CircleDollarSign],
    ['materials', 'Study materials', BookOpen],
    ['announcements', 'Announcements', Megaphone]
  ]
};

async function request(path, { method = 'GET', body, token, headers = {} } = {}) {
  if (isDemoToken(token)) return demoRequest(path, { method, token });
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body instanceof FormData ? {} : body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined
  });
  const result = response.status === 204 ? {} : await response.json().catch(() => {
    throw new Error('The campus API is unavailable. Start the API server or use the local demo preview.');
  });
  if (!response.ok) {
    const error = new Error(result?.error?.message || 'Something went wrong. Please try again.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function PasswordInput({ visibilityLabel = 'password', ...inputProps }) {
  const [visible, setVisible] = useState(false);
  return (
    <span className="password-input-wrap">
      <input {...inputProps} type={visible ? 'text' : 'password'} />
      <button
        type="button"
        className="password-toggle"
        aria-label={`${visible ? 'Hide' : 'Show'} ${visibilityLabel}`}
        aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
      </button>
    </span>
  );
}

// Vercel serves the same shell for the three role prefixes.
function navigate(path) {
  if (path === location.pathname + location.search) return;
  history.pushState(null, '', path);
  window.dispatchEvent(new Event('workspace-navigation'));
}

function App() {
  const [, renderRoute] = useState(0);
  useEffect(() => {
    function update() { renderRoute(n => n + 1); }
    window.addEventListener('popstate', update);
    window.addEventListener('workspace-navigation', update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener('workspace-navigation', update);
    };
  }, []);
  const studentPortal = location.pathname.replace(/\/+$/, '') === '/student/login';
  const [token, setToken] = useState(() => sessionStorage.getItem('cms_token'));
  const [user, setUser] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('cms_user') || 'null'); } catch { return null; }
  });
  const [initializing, setInitializing] = useState(Boolean(token));
  const [sessionError, setSessionError] = useState('');
  const resetToken = new URLSearchParams(location.search).get('token');

  useEffect(() => {
    if (!token) return;
    request('/auth/me', { token }).then(({ user: current }) => {
      setUser(current);
      sessionStorage.setItem('cms_user', JSON.stringify(current));
    }).catch(error => {
      if (error.status !== 401 && error.status !== 403) {
        setSessionError(error.message);
        return;
      }
      sessionStorage.removeItem('cms_token');
      sessionStorage.removeItem('cms_user');
      setToken(null);
      setUser(null);
    }).finally(() => setInitializing(false));
  }, []);

  const onLogin = (result) => {
    sessionStorage.setItem('cms_token', result.token);
    sessionStorage.setItem('cms_user', JSON.stringify(result.user));
    setToken(result.token);
    setUser(result.user);
  };
  const onLogout = () => {
    history.replaceState(null, '', '/');
    sessionStorage.removeItem('cms_token');
    sessionStorage.removeItem('cms_user');
    setToken(null);
    setUser(null);
  };

  if (initializing) return <div className="boot-screen"><div className="brand-mark"><GraduationCap /></div><p>Opening your campus workspace…</p></div>;
  if (resetToken) return <ResetPassword token={resetToken} returnPath={studentPortal ? '/student/login' : '/'} />;
  if (sessionError) return <div className="boot-screen" role="alert">
    <p>Unable to verify your session. {sessionError}</p>
    <button className="button button-primary" onClick={() => location.reload()}>Try again</button>
    <button className="text-button" onClick={() => { setSessionError(''); onLogout(); }}>Sign out</button>
  </div>;
  const wrongStudentSession = studentPortal && token && user && user.role !== 'student';
  if (!token || !user || wrongStudentSession) {
    return <Login onLogin={onLogin} studentOnly={studentPortal} currentRoleMismatch={Boolean(wrongStudentSession)} />;
  }
  return <Workspace key={location.pathname + location.search} token={token} user={user} setUser={setUser} onLogout={onLogout} />;
}

function Login({ onLogin, studentOnly = false, currentRoleMismatch = false }) {
  const mode = new URLSearchParams(location.search).has('forgot') ? 'forgot' : 'login';
  const setMode = next => navigate(location.pathname + (next === 'forgot' ? '?forgot' : ''));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      if (mode === 'forgot') {
        const result = await request('/auth/password/forgot', { method: 'POST', body: { email } });
        setMessage(result.message);
      } else {
        const endpoint = studentOnly ? '/auth/student/login' : '/auth/login';
        const demo = demoLogin(email, password, studentOnly);
        onLogin(demo || await request(endpoint, { method: 'POST', body: { email, password } }));
      }
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }

  return (
    <main className="login-shell">
      <section className="login-aside">
        <div className="brand campus-brand"><span className="brand-mark"><GraduationCap size={23} /></span><span>SLNora</span><span className="brand-divider" /><small>College workspace</small></div>
        <div className="aside-copy">
          <div className="campus-kicker"><span /> CAMPUS OPERATIONS</div>
          <h1>Your campus,<br /><em>in focus.</em></h1>
          <p>Bring academics, attendance and campus services together in one connected workspace.</p>
          <div className="workspace-preview" aria-label="Illustrative campus workspace preview">
            <div className="preview-top"><span className="preview-logo"><GraduationCap size={16} /></span><strong>Campus overview</strong><span className="preview-tag">PREVIEW</span></div>
            <div className="preview-body">
              <div className="preview-chart">
                <div className="preview-caption">Attendance activity</div>
                <div className="preview-bars" aria-hidden="true">
                  {[43, 68, 54, 83, 65, 92, 76].map((height, index) => <i key={index} style={{ height: height + '%' }} />)}
                </div>
                <div className="preview-days" aria-hidden="true"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>
              </div>
              <div className="preview-side"><span className="preview-icon"><CalendarDays size={19} /></span><strong>Academic planner</strong><small>Classes and schedules</small><span className="preview-line" /><span className="preview-line short" /></div>
            </div>
          </div>
        </div>
        <div className="aside-bottom"><span className="campus-status" /> Designed for students, faculty and administrators</div>
      </section>
      <section className="login-main">
        <div className="mobile-brand brand"><span className="brand-mark"><GraduationCap size={20} /></span>SLNora</div>
        <div className="login-card">
          <div className="eyebrow">{studentOnly ? 'STUDENT PORTAL' : 'SLNORA / ACCOUNT ACCESS'}</div>
          <h2>{mode === 'forgot' ? 'Reset your password' : studentOnly ? 'Student sign in' : 'Welcome back.'}</h2>
          <p className="muted">{mode === 'forgot'
            ? 'We’ll send a secure reset link to your college email.'
            : studentOnly
              ? 'Use the student login details provided by your school. Temporary passwords must be changed before continuing.'
              : 'Sign in with your college account to continue.'}</p>
          {mode === 'login' && <div className="demo-account-picker live-demo-picker">
            <small>EXPLORE A READ-ONLY DEMO</small>
            {(studentOnly ? ['student'] : ['admin', 'faculty', 'student']).map(role =>
              <button type="button" key={role} onClick={() => onLogin(createDemoSession(role))}>
                {roleLabels[role]} demo
              </button>)}
            <p>Sample data only. No college account needed.</p>
          </div>}
          {currentRoleMismatch && <div className="alert alert-error" role="alert">This link is for student accounts. Sign in with a student account to continue.</div>}
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          {message && <div className="alert alert-success" role="status">{message}</div>}
          <form onSubmit={submit} className="form-stack">
            <label>Email address<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@college.edu" required /></label>
            {mode === 'login' && <label>Password<PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" required /></label>}
            <button className="button button-primary button-full" disabled={busy}>{busy ? 'Please wait…' : mode === 'forgot' ? 'Send reset link' : studentOnly ? 'Sign in to student portal' : 'Sign in'}<span aria-hidden="true">→</span></button>
          </form>
          <button className="text-button login-switch" onClick={() => { setMode(mode === 'forgot' ? 'login' : 'forgot'); setError(''); setMessage(''); }}>
            {mode === 'forgot' ? 'Back to sign in' : 'Forgot password?'}
          </button>
          <a className="text-button login-switch" href={studentOnly ? '/' : '/student/login'}>
            {studentOnly ? 'Staff and administrator sign in' : 'Student portal sign in'}
          </a>
          <div className="login-foot"><ShieldCheck size={15} /> Your account is protected with secure sign-in</div>
        </div>
      </section>
    </main>
  );
}

function ResetPassword({ token, returnPath }) {
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      const result = await request('/auth/password/reset', { method: 'POST', body: { token, password } });
      setMessage(result.message);
      history.replaceState(null, '', location.pathname);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  return <main className="reset-shell"><div className="login-card reset-card">
    <div className="brand"><span className="brand-mark"><GraduationCap size={20} /></span>SLNora</div>
    <div className="eyebrow">ACCOUNT SECURITY</div><h2>Choose a new password</h2>
    <p className="muted">Use at least 12 characters for a stronger password.</p>
    {error && <div className="alert alert-error">{error}</div>}
    {message ? <div className="alert alert-success">{message} <a href={returnPath}>Return to sign in</a></div> :
      <form className="form-stack" onSubmit={submit}>
        <label>New password<PasswordInput visibilityLabel="new password" minLength="12" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        <button className="button button-primary button-full" disabled={busy}>{busy ? 'Saving…' : 'Set new password'}<span>→</span></button>
      </form>}
  </div></main>;
}

function loadDirectory(path, token, params = new URLSearchParams()) {
  return allPages(page => {
    params.set('page', String(page));
    params.set('limit', '100');
    return request(path + '?' + params, { token });
  });
}

function Workspace({ token, user, setUser, onLogout }) {
  const navigation = user.role === 'admin'
    ? [...navByRole.admin, ...(user.collegeId === null ? [['colleges', 'Colleges', BookOpen]] : [])]
    : navByRole[user.role] || navByRole.student;
  const [, role, view, ...rest] = location.pathname.replace(/\/+$/, '').split('/');
  const allowed = role === user.role && !rest.length && navigation.some(([key]) => key === view);
  const page = allowed ? view : 'overview';
  const params = new URLSearchParams(allowed ? location.search : '');
  const section = params.get('section');
  const threshold = page === 'at-risk' ? params.get('marksThreshold') ?? '40' : '40';
  const selectedOffering = user.role === 'faculty' && /^\d+$/.test(section) ? section : '';
  const [data, setData] = useState({});
  const courseFilter = data.courseFilter;
  useEffect(() => {
    if (!allowed) history.replaceState(null, '', `/${user.role}/overview`);
  }, [allowed, user.role]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [mobileNav, setMobileNav] = useState(false);
  const selectedNav = navigation.find(([key]) => key === page) || navigation[0];

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      let next = {};
      if (user.mustChangePassword) {
        setData({});
      } else if (user.role === 'admin') {
        if (page === 'overview') {
          const [users, departments, courses, offerings] = await Promise.all([
            request('/admin/users?limit=1', { token }), request('/admin/departments', { token }),
            request('/admin/courses', { token }), request('/admin/offerings', { token })
          ]);
          next = { users, departments, courses, offerings };
        } else if (page === 'colleges') next = await request('/admin/colleges', { token });
        else if (page === 'departments') {
          const [departments, colleges] = await Promise.all([request('/admin/departments', { token }), request('/admin/colleges', { token })]);
          next = { departments: departments.data, colleges: colleges.data };
        } else if (page === 'students') {
          const colleges = await request('/admin/colleges', { token });
          next = { colleges: colleges.data };
        }
        else if (page === 'courses') {
          const [courses, departments] = await Promise.all([request('/admin/courses', { token }), request('/admin/departments', { token })]);
          next = { courses: courses.data, departments: departments.data };
        } else if (page === 'users') {
          const [users, departments, colleges] = await Promise.all([
            loadDirectory('/admin/users', token), request('/admin/departments', { token }), request('/admin/colleges', { token })
          ]);
          next = { users: users.data, departments: departments.data, colleges: colleges.data };
        } else if (page === 'timetable') {
          const [offerings,colleges] = await Promise.all([request('/admin/offerings',{token}),request('/admin/colleges',{token})]);
          next = {offerings:offerings.data,colleges:colleges.data};
        } else if (page === 'offerings') {
          const [offerings, courses, terms, users] = await Promise.all([
            request('/admin/offerings', { token }), request('/admin/courses', { token }),
            request('/admin/terms', { token }), loadDirectory('/admin/users', token)
          ]);
          next = { offerings: offerings.data, courses: courses.data, terms: terms.data, faculty: users.data.filter((person) => person.role === 'faculty'), students: users.data.filter((person) => person.role === 'student') };
        } else if (page === 'fees') {
          const [fees, terms, departments, exams, offerings, invoices, colleges] = await Promise.all([
            request('/admin/fees', { token }), request('/admin/terms', { token }), request('/admin/departments', { token }),
            request('/admin/exams', { token }), request('/admin/offerings', { token }), request('/admin/invoices', { token }),
            request('/admin/colleges', { token })
          ]);
          next = { fees: fees.data, terms: terms.data, departments: departments.data, exams: exams.data, offerings: offerings.data, invoices: invoices.data, colleges: colleges.data };
        } else if (page === 'announcements') {
          const [announcements, departments, colleges] = await Promise.all([
            request('/admin/announcements', { token }), request('/admin/departments', { token }), request('/admin/colleges', { token })
          ]);
          next = { announcements: announcements.data, departments: departments.data, colleges: colleges.data };
        } else if (page === 'service-registration') next = await request('/admin/service-registration?all=true', { token });
      } else if (user.role === 'faculty') {
        if (page === 'students' || page === 'assistant') {
          next = {};
        } else {
        const offerings = await request('/faculty/offerings', { token });
        next.offerings = offerings.data;
        const currentId = offerings.data.find(item => String(item.id) === selectedOffering)?.id ?? offerings.data[0]?.id;
        if (currentId) {
          next.selectedOffering = Number(currentId);
          if (page === 'attendance' || page === 'marks' || page === 'materials') {
            const students = await request(`/faculty/offerings/${currentId}/students`, { token });
            next.students = students.data;
            if (page === 'marks') next.assessments = (await request(`/faculty/offerings/${currentId}/assessments`, { token })).data;
            if (page === 'materials') next.materials = (await request(`/faculty/offerings/${currentId}/materials`, { token })).data;
          } else if (page === 'at-risk') {
            next.risk = await request(`/faculty/offerings/${currentId}/at-risk?marksThreshold=${encodeURIComponent(threshold)}`, { token });
          } else if (page === 'analytics') next.analytics = await request(`/faculty/offerings/${currentId}/analytics`, { token });
        }
        if (page === 'announcements') next.announcements = (await request('/faculty/announcements', { token })).data;
        }
      } else {
        if (page === 'overview') next = await request('/student/dashboard', { token });
        else if (page === 'attendance') next = await request('/student/attendance', { token });
        else if (page === 'exams') next = await request('/student/exams', { token });
        else if (page === 'grades') next = await request('/student/grades', { token });
        else if (page === 'fees') next = await request('/student/fees', { token });
        else if (page === 'materials') next = await request('/student/materials', { token });
        else if (page === 'service-registration') next = await request('/student/service-registration', { token });
        else if (page === 'announcements') next = await request('/student/announcements', { token });
      }
      if (page === 'overview' && user.role !== 'admin' && !user.mustChangePassword) {
        next.today = await request('/' + user.role + '/timetable/today',{token});
      }
      const course = new URLSearchParams(location.search).get('course');
      if (user.role === 'student' && course && ['materials','attendance','grades'].includes(page)) {
        const dashboard = await request('/student/dashboard', { token });
        next.courseFilter = dashboard.attendance.find(row => String(row.id) === course);
      }
      setData(next);
    } catch (reason) { setError(reason.message); }
    finally { setLoading(false); }
  }, [token, user.role, user.collegeId, user.mustChangePassword, page, selectedOffering, threshold, refreshKey]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (page !== 'overview' || !data.today) return;
    const check = () => {
      if (indiaDate() !== data.today.date) setRefreshKey(key => key + 1);
    };
    const timer = setInterval(check, 30000);
    window.addEventListener('focus', check);
    return () => { clearInterval(timer); window.removeEventListener('focus', check); };
  }, [page, data.today]);
  const refresh = (message) => { setNotice(message); setRefreshKey((key) => key + 1); window.setTimeout(() => setNotice(''), 3500); };
  const changePage = (nextPage, course = null) => {
    const query = course ? '?course=' + course.id : selectedOffering ? '?section=' + selectedOffering : '';
    navigate('/' + user.role + '/' + nextPage + query);
    setMobileNav(false);
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <div className="brand sidebar-brand"><span className="brand-mark"><GraduationCap size={21} /></span><span>SLNora</span><button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><X size={18} /></button></div>
        <div className="workspace-label">WORKSPACE</div>
        <div className="role-chip"><span className={`role-dot ${user.role}`} />{roleLabels[user.role]}</div>
        <nav className="side-nav" aria-label="Main navigation">
          {navigation.map(([key, title, Icon]) => <button key={key} className={`nav-item ${page === key ? 'active' : ''}`} onClick={() => changePage(key)}>
            <Icon size={18} strokeWidth={1.8} /><span>{title}</span>{page === key && <span className="nav-active-dot" />}
          </button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><div className="help-icon"><ShieldCheck size={17} /></div><strong>Campus, in sync.</strong><p>Your academic workspace is up to date.</p></div>
          <div className="user-profile">
            <div className={`user-avatar ${user.role}`}>{initials(user.fullName)}</div>
            <div className="profile-copy"><strong>{user.fullName}</strong><span>{user.email}</span></div>
            <button className="icon-button logout-button" title="Sign out" aria-label="Sign out" onClick={onLogout}><LogOut size={17} /></button>
          </div>
        </div>
      </aside>
      {mobileNav && <button className="nav-backdrop" onClick={() => setMobileNav(false)} aria-label="Close navigation" />}
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left"><button className="icon-button mobile-menu" onClick={() => setMobileNav(true)} aria-label="Open menu"><Menu size={20} /></button><div className="breadcrumbs">Campus / <strong>{selectedNav[1]}</strong></div></div>
          <div className="topbar-actions"><span className="today-label"><CalendarDays size={15} />{new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date())}</span><div className={`user-avatar small ${user.role}`}>{initials(user.fullName)}</div></div>
        </header>
        <div className="page-content">
          {isDemoToken(token) && <div className="demo-mode-banner" role="status"><ShieldCheck size={17} /> <span><strong>Read-only demo</strong> · You are viewing fictional campus data. Changes are disabled.</span><button type="button" onClick={onLogout}>Switch role</button></div>}
          <div className="page-heading">
            <div><div className="eyebrow">{user.role === 'admin' ? 'CAMPUS ADMINISTRATION' : user.role === 'faculty' ? 'TEACHING WORKSPACE' : 'STUDENT PORTAL'}</div><h1>{pageTitle(page, user.role)}</h1><p>{pageSubtitle(page, user.role)}</p></div>
            {user.role === 'faculty' && data.offerings?.length > 0 && <label className="offering-select"><span>Course section</span><select value={data.selectedOffering} onChange={e => navigate(location.pathname + '?section=' + e.target.value + (page === 'at-risk' ? '&marksThreshold=' + encodeURIComponent(threshold) : ''))}>{data.offerings.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.section}</option>)}</select><ChevronDown size={15} /></label>}
          </div>
          {user.mustChangePassword && <ChangePassword token={token} user={user} setUser={setUser} />}
          {notice && <div className="toast"><Check size={17} />{notice}</div>}
          {error && <div className="alert alert-error page-alert" role="alert"><span>{error}</span><button className="text-button" onClick={load}>Try again</button></div>}
          {user.mustChangePassword ? <EmptyState title="Password change required" text="Update your temporary password above before opening campus features." /> : loading ? <Loading /> : error ? null : <PageView courseFilter={courseFilter} page={page} role={user.role} user={user} data={data} token={token} onRefresh={refresh} onNavigate={changePage} />}
          <footer className="page-footer"><span>SLNora College Management</span><span>Secure academic workspace <ShieldCheck size={13} /></span></footer>
        </div>
      </main>
    </div>
  );
}

function ChangePassword({ token, user, setUser }) {
  const [currentPassword, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  async function submit(event) {
    event.preventDefault(); setError('');
    try {
      await request('/auth/password/change', { method: 'POST', token, body: { currentPassword, password } });
      const updated = { ...user, mustChangePassword: false };
      setUser(updated); sessionStorage.setItem('cms_user', JSON.stringify(updated)); setDone(true);
    } catch (reason) { setError(reason.message); }
  }
  return <section className="security-banner"><div><ShieldCheck size={19} /><div><strong>{done ? 'Password updated' : 'Set a personal password'}</strong><p>{done ? 'Your account is ready to use.' : 'Your administrator provided a temporary password. Change it before continuing.'}</p></div></div>{!done && <form className="inline-password" onSubmit={submit}><PasswordInput visibilityLabel="current password" placeholder="Current password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} required /><PasswordInput visibilityLabel="new password" minLength="12" placeholder="New password (12+ characters)" value={password} onChange={(e) => setPassword(e.target.value)} required /><button className="button button-primary button-small">Update password</button>{error && <small className="field-error">{error}</small>}</form>}</section>;
}

function PageView({ page, role, user, data, token, onRefresh, onNavigate, courseFilter }) {
  if (role === 'admin') return <AdminPage page={page} user={user} data={data} token={token} onRefresh={onRefresh} onNavigate={onNavigate} />;
  if (role === 'faculty') return <FacultyPage page={page} data={data} token={token} onRefresh={onRefresh} />;
  return <StudentPage courseFilter={courseFilter} user={user} page={page} data={data} token={token} onRefresh={onRefresh} onNavigate={onNavigate} />;
}

function AdminPage({ page, user, data, token, onRefresh, onNavigate }) {
  if (page === 'overview') return <AdminOverview data={data} onNavigate={onNavigate} />;
  if (page === 'colleges') return <Colleges data={data.data || []} token={token} onRefresh={onRefresh} />;
  if (page === 'students') return <StudentsRoster data={data} token={token} endpoint="/admin/students" />;
  if (page === 'departments') return <Departments data={data.departments || []} colleges={data.colleges || []} user={user} token={token} onRefresh={onRefresh} />;
  if (page === 'courses') return <Courses data={data} token={token} onRefresh={onRefresh} />;
  if (page === 'users') return <People data={data} user={user} token={token} onRefresh={onRefresh} />;
  if (page === 'timetable') return data.colleges ? <Timetable data={data} token={token} request={request} readOnly={isDemoToken(token)}/> : null;
  if (page === 'offerings') return <Offerings data={data} token={token} onRefresh={onRefresh} />;
  if (page === 'fees') return <FeesAndExams data={data} user={user} token={token} onRefresh={onRefresh} />;
  if (page === 'service-registration') return <ServiceRegistrationAdmin data={data} user={user} token={token} onRefresh={onRefresh} />;
  if (page === 'assistant') return <StudentLookupAssistant token={token} />;
  return <Announcements data={data.announcements || []} departments={data.departments || []} colleges={data.colleges || []} user={user} token={token} onRefresh={onRefresh} admin />;
}

function AdminOverview({ data, onNavigate }) {
  const totalUsers = data.users?.total ?? 0;
  return <>
    <div className="welcome-strip"><div className="welcome-icon"><LayoutDashboard size={21} /></div><div><strong>Your campus at a glance</strong><p>Here’s what’s happening across your academic workspace.</p></div><div className="welcome-date">{new Date().toLocaleDateString('en', { month: 'long', year: 'numeric' })}</div></div>
    <div className="stat-grid">
      <StatCard label="People" value={totalUsers} note="Accounts across campus" icon={Users} tone="violet" />
      <StatCard label="Departments" value={data.departments?.data?.length || 0} note="Academic departments" icon={BookOpen} tone="blue" />
      <StatCard label="Courses" value={data.courses?.data?.length || 0} note="Across all semesters" icon={NotebookTabs} tone="amber" />
      <StatCard label="Course sections" value={data.offerings?.data?.length || 0} note="Active teaching sections" icon={GraduationCap} tone="green" />
    </div>
    <section className="panel"><div className="panel-heading"><div><h2>Quick links</h2><p>Keep academic operations moving.</p></div></div><div className="quick-links">
      {[
        ['departments','Add department','Organize your academic units',BookOpen],
        ['courses','Create course','Set up a course catalog',NotebookTabs],
        ['users','Invite people','Onboard students and faculty',Users],
        ['offerings','Assign faculty','Create course sections',GraduationCap]
      ].map(([key,title,description,Icon]) => <button className="quick-link" key={key} onClick={()=>onNavigate(key)}><span className="quick-icon"><Icon size={18} /></span><div><strong>{title}</strong><p>{description}</p></div><span className="quick-arrow">↗</span></button>)}
    </div></section>
  </>;
}

function Departments({ data, colleges, user, token, onRefresh }) {
  const globalAdmin = user.collegeId === null;
  const fields = [
    { name:'code',label:'Department code',placeholder:'e.g. SCI',required:true },
    { name:'name',label:'Department name',placeholder:'e.g. School of Science',required:true },
    ...(globalAdmin ? [{ name:'collegeId',label:'College',type:'select',options:colleges.map((item)=>[item.id,item.name]),required:true }] : [])
  ];
  return <div className="content-grid"><section className="panel"><PanelHeading title="Departments" description={`${data.length} academic units`} /><DataTable rows={data} columns={[[ 'code','Code'],['name','Department']]} empty="No departments added yet." /></section><FormPanel title="Add a department" description="Create an academic unit for this college." onSubmit={async (values) => request('/admin/departments', { method: 'POST', token, body: { ...values, collegeId: values.collegeId ? Number(values.collegeId) : undefined } })} onRefresh={onRefresh} fields={fields} submit="Add department" /></div>;
}

function Colleges({ data, token, onRefresh }) {
  return <div className="content-grid">
    <section className="panel"><PanelHeading title="Colleges & campuses" description={`${data.length} colleges available to the global admin`} /><DataTable rows={data} columns={[['code','Code'],['name','College / campus']]} empty="Create a college before importing students." /></section>
    <FormPanel title="Add a college" description="College admins and student imports will be scoped to this college." onSubmit={(values)=>request('/admin/colleges',{method:'POST',token,body:values})} onRefresh={onRefresh} fields={[
      {name:'name',label:'College or campus name',required:true},
      {name:'code',label:'Unique code',required:true}
    ]} submit="Add college" />
  </div>;
}

function StudentsRoster({ data, token, endpoint }) {
  const [gradeFilter, setGradeFilter] = useState('');
  const [collegeFilter, setCollegeFilter] = useState('');
  const [retry, setRetry] = useState(0);
  const [roster, setRoster] = useState({ data: [], page: 1, limit: 100, total: 0, colleges: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (gradeFilter) params.set('gradeLevel', gradeFilter);
    if (collegeFilter) params.set('collegeId', collegeFilter);
    setLoading(true);
    setError('');
    loadDirectory(endpoint, token, params)
      .then((result) => { if (active) setRoster(result); })
      .catch((reason) => { if (active) setError(reason.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [endpoint, token, retry, gradeFilter, collegeFilter]);
  const students = roster.data || [];
  const colleges = roster.colleges?.length ? roster.colleges : data.colleges || [];
  const extraKeys = [...new Set(students.flatMap((student) => Object.keys(student.additionalData || {})))].sort();
  const rows = students.map((student) => ({
    ...student,
    ...Object.fromEntries(extraKeys.map((key, index) => [`extra_${index}`, student.additionalData?.[key]]))
  }));
  const columns = [
    ['fullName','Student name'],['email','Email'],['studentNo','Student ID'],
    ['gradeLevel','Class'],['collegeName','College'],
    ...extraKeys.map((key, index) => [`extra_${index}`,key])
  ];
  return <section className="panel">
    <PanelHeading title="Student records" description={`${roster.total || 0} student(s) match · imported fields are displayed as CSV columns`} />
    <div className="roster-filters">
      <label>Class<select value={gradeFilter} onChange={(event)=>{setGradeFilter(event.target.value);}}><option value="">All classes</option>{Array.from({length:12},(_,index)=>String(index+1)).map((grade)=><option key={grade} value={grade}>Class {grade}</option>)}</select></label>
      <label>College<select value={collegeFilter} onChange={(event)=>{setCollegeFilter(event.target.value);}}><option value="">All colleges</option>{colleges.map((college)=><option key={college.id} value={college.id}>{college.name}</option>)}</select></label>
    </div>
    {error ? <div className="alert alert-error" role="alert">{error}
      <button className="text-button" onClick={() => setRetry(n => n + 1)}>Try again</button>
    </div> : loading ? <Loading /> : <DataTable rows={rows} columns={columns}
      formatters={{gradeLevel:(value)=>value?`Class ${value}`:'—'}} empty="No students match these filters." guidance="Choose All classes and All colleges to widen your search." />}
  </section>;
}

function ServiceRegistrationAdmin({ data, user, token, onRefresh }) {
  const colleges = data.colleges || [];
  const [collegeId, setCollegeId] = useState(user.collegeId === null
    ? String(colleges[0]?.id || '') : String(user.collegeId));
  const settings = data.settings || [];
  const currentSetting = settings.find((setting) => String(setting.collegeId) === collegeId && setting.isOpen)
    || settings.find((setting) => String(setting.collegeId) === collegeId);
  const [academicYear, setAcademicYear] = useState(currentSetting?.academicYear || '');
  const [isOpen, setIsOpen] = useState(Boolean(currentSetting?.isOpen));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    setAcademicYear(currentSetting?.academicYear || '');
    setIsOpen(Boolean(currentSetting?.isOpen));
  }, [currentSetting?.id, currentSetting?.academicYear, currentSetting?.isOpen]);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await request('/admin/service-registration/settings', {
        method: 'PUT',
        token,
        body: {
          ...(user.collegeId === null ? { collegeId: Number(collegeId) } : {}),
          academicYear,
          isOpen
        }
      });
      setSuccess('Service registration settings saved.');
      onRefresh('Service registration settings saved');
    } catch (reason) {
      setError(reason.message);
    } finally {
      setSaving(false);
    }
  }

  const registrations = (data.registrations || []).filter((row) =>
    user.collegeId === null ? String(row.collegeId) === collegeId : true
  );
  return <div className="service-admin-grid">
    <section className="panel">
      <PanelHeading title="Student Service Registration" description="Set the academic-year label and open or close registration for this college." />
      {user.collegeId === null && <label className="service-college-select">College<select value={collegeId} onChange={(event) => setCollegeId(event.target.value)} required>
        <option value="">Choose a college</option>
        {colleges.map((college) => <option key={college.id} value={college.id}>{college.name}</option>)}
      </select></label>}
      <form className="form-stack service-settings-form" onSubmit={save}>
        <label>Academic year<input value={academicYear} onChange={(event) => setAcademicYear(event.target.value)} placeholder="e.g. 2026-27" minLength={4} maxLength={30} required /></label>
        <p className="muted">Fee: ₹100 INR per student for the academic year. Only one year can be open at a time.</p>
        <label className="service-open-toggle"><input type="checkbox" checked={isOpen} onChange={(event) => setIsOpen(event.target.checked)} /> Registration is open</label>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        {success && <div className="alert alert-success" role="status">{success}</div>}
        <button className="button button-primary" disabled={saving || !collegeId}>{saving ? 'Saving…' : 'Save settings'}</button>
      </form>
    </section>
    <section className="panel">
      <PanelHeading title="Registration requests" description={`${registrations.length} recent request(s); demo QR registrations remain pending payment.`} />
      <DataTable rows={registrations} columns={[
        ['studentName','Student'],['studentNo','Student ID'],['gradeLevel','Class'],
        ['collegeName','College'],['academicYear','Academic year'],['currency','Currency'],['amount','Fee'],['status','Status']
      ]} formatters={{
        gradeLevel:(value)=>value?`Class ${value}`:'—',
        amount:(value,row)=>money(value,row.currency),
        status:(value)=><StatusPill value={value==='pending_payment'?'Pending payment':capitalize(value)}/>
      }} empty="No registration requests have been submitted." guidance="Open registration for the academic year to accept student requests." />
    </section>
  </div>;
}

function StudentLookupAssistant({ token }) {
  const [search, setSearch] = useState('');
  const [hasNext, setHasNext] = useState(false);
  const [matchedQuery, setMatchedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [students, setStudents] = useState([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submit(event, nextPage = 1) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setSearched(false);
    try {
      const query = event.type === 'submit' ? search.trim() : matchedQuery;
      const result = await request(`/agent/students?query=${encodeURIComponent(query)}&page=${nextPage}`, { token });
      setPage(nextPage);
      setMatchedQuery(query);
      setHasNext(Boolean(result.hasNext));
      setStudents(result.data);
      setSearched(true);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  return <div className="student-assistant">
    <section className="panel">
      <PanelHeading title="Student records assistant" description="Search students by name or student number within your authorized scope." />
      <p className="muted">This is a private database lookup. Student records are not sent to an external AI service.</p>
      <form className="assistant-search" onSubmit={submit}>
        <label className="visually-hidden" htmlFor="student-assistant-search">Student name or student number</label>
        <input id="student-assistant-search" value={search} onChange={(event) => setSearch(event.target.value)} minLength={2} maxLength={100} placeholder="Enter a student name or ID" required />
        <button className="button button-primary" disabled={loading}>{loading ? 'Searching…' : 'Search'}<Search size={16}/></button>
      </form>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
    </section>
    {loading && <Loading />}
    {searched && <section className="panel">
      <PanelHeading title="Matching student records" description={`Page ${page} · ${students.length} result(s) for “${matchedQuery}”`} />
      {students.length ? <div className="assistant-results">{students.map((student) => <article className="assistant-result" key={student.id}>
        <div className="assistant-result-heading">
          <div><strong>{student.fullName}</strong><span>{student.studentNo} · {student.gradeLevel ? `Class ${student.gradeLevel}` : 'Class not set'} · {student.collegeName}</span></div>
          {student.serviceRegistration && <StatusPill value={`${student.serviceRegistration.academicYear}: ${student.serviceRegistration.status === 'pending_payment' ? 'Pending payment' : capitalize(student.serviceRegistration.status)}`} />}
        </div>
        {Object.keys(student.additionalData).length > 0 && <dl className="assistant-details">{Object.entries(student.additionalData).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>}
      </article>)}</div> : <EmptyState title="No matching students" text="Check the spelling or search by the student number."/>}
      {(page > 1 || hasNext) && <div className="roster-pagination">
        <button className="button button-secondary" disabled={page === 1} onClick={e => submit(e, page-1)}>Previous</button>
        <button className="button button-secondary" disabled={!hasNext} onClick={e => submit(e, page+1)}>Next</button>
      </div>}
    </section>}
  </div>;
}

function Courses({ data, token, onRefresh }) {
  const departments = data.departments || [];
  return <div className="content-grid"><section className="panel"><PanelHeading title="Course catalog" description={`${(data.courses || []).length} courses`} /><DataTable rows={data.courses || []} columns={[['code','Code'],['title','Course'],['department','Department'],['semester','Semester'],['credits','Credits']]} empty="No courses in the catalog yet." /></section><FormPanel title="Create a course" description="Map a course to its department and semester." onSubmit={async (values) => request('/admin/courses', { method: 'POST', token, body: { ...values, departmentId:Number(values.departmentId),semester:Number(values.semester),credits:Number(values.credits) } })} onRefresh={onRefresh} fields={[
    { name:'code',label:'Course code',placeholder:'e.g. SCI101',required:true },
    { name:'title',label:'Course title',placeholder:'Introduction to Biology',required:true },
    { name:'departmentId',label:'Department',type:'select',options:departments.map((item) => [item.id,item.name]),required:true },
    { name:'semester',label:'Semester',type:'number',min:1,max:12,required:true },
    { name:'credits',label:'Credits',type:'number',min:1,max:12,required:true }
  ]} submit="Create course" /></div>;
}

function People({ data, user, token, onRefresh }) {
  const departments = data.departments || [];
  const colleges = data.colleges || [];
  const globalAdmin = user.collegeId === null;
  const [importResult, setImportResult] = useState(null);
  const [file, setFile] = useState(null);
  const [selectedCollegeId, setSelectedCollegeId] = useState('');
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(null);
  async function importCsv(event) {
    event.preventDefault();
    if (!file) return;
    if (globalAdmin && !selectedCollegeId) {
      setImportResult({ created: [], errors: [], classCounts: {}, error: 'Choose a college before importing this CSV.' });
      return;
    }
    setImporting(true);
    setImportResult(null);
    setImportProgress({ complete: 0, total: null });
    const summary = { created: [], errors: [], classCounts: {} };
    try {
      if (file.size > MAX_STUDENT_IMPORT_FILE_BYTES) {
        throw new Error('CSV file must be no larger than 20 MB.');
      }
      const parsed = await new Promise((resolve, reject) => Papa.parse(file, {
        header: true,
        skipEmptyLines: 'greedy',
        complete: resolve,
        error: reject
      }));
      if (parsed.errors.length) {
        const firstError = parsed.errors[0];
        throw new Error(`CSV parsing failed near row ${(firstError.row ?? 0) + 2}: ${firstError.message}`);
      }
      if (!parsed.meta.fields?.length) throw new Error('The CSV file must include a header row.');
      const rows = parsed.data.filter((row) => Object.values(row).some((value) => String(value ?? '').trim()));
      if (!rows.length) throw new Error('The CSV file contains no student rows.');
      if (rows.length > MAX_STUDENT_IMPORT_ROWS) {
        throw new Error('Import is limited to 20,000 student rows per file.');
      }
      setImportProgress({ complete: 0, total: rows.length });

      const encoder = new TextEncoder();
      let offset = 0;
      while (offset < rows.length) {
        const batch = [];
        let payloadSize = 256;
        while (offset + batch.length < rows.length && batch.length < MAX_STUDENT_IMPORT_BATCH_ROWS) {
          const row = rows[offset + batch.length];
          const rowSize = encoder.encode(JSON.stringify(row)).length + 1;
          if (batch.length && payloadSize + rowSize > MAX_STUDENT_IMPORT_BATCH_BYTES) break;
          if (payloadSize + rowSize > MAX_STUDENT_IMPORT_BATCH_BYTES) {
            throw new Error(`CSV row ${offset + 2} is too large to upload.`);
          }
          batch.push(row);
          payloadSize += rowSize;
        }
        const result = await request('/admin/users/import', {
          method: 'POST',
          token,
          body: {
            rows: batch,
            startRow: offset + 2,
            totalRows: rows.length,
            collegeId: globalAdmin ? Number(selectedCollegeId) : undefined
          }
        });
        summary.created.push(...result.created);
        summary.errors.push(...result.errors);
        for (const [grade, count] of Object.entries(result.classCounts)) {
          summary.classCounts[grade] = (summary.classCounts[grade] || 0) + count;
        }
        offset += batch.length;
        setImportProgress({ complete: offset, total: rows.length });
      }
      setImportResult(summary);
      onRefresh('CSV import completed');
    } catch (error) {
      setImportResult({ ...summary, error: error.message });
      if (summary.created.length) onRefresh('CSV import partially completed');
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  }
  function downloadCredentials(items) {
    const studentLoginUrl = new URL('/student/login', location.origin).href;
    const csv = [
      ['Row', 'Email', 'Temporary password', 'Student login link'].map(csvCell).join(','),
      ...items.map((item) => [item.row, item.user.email, item.temporaryPassword, studentLoginUrl].map(csvCell).join(','))
    ].join('\r\n');
    saveCsv('student-import-credentials.csv', csv);
  }
  async function createAccount(values) {
    if (values.role === 'student' && !values.studentNo) throw new Error('Student number is required.');
    if (values.role === 'faculty' && !values.employeeNo) throw new Error('Employee number is required.');
    if (values.role === 'faculty' && !values.departmentId) throw new Error('Choose a department for faculty.');
    const body = {
      ...values,
      departmentId: values.departmentId ? Number(values.departmentId) : undefined,
      collegeId: globalAdmin ? Number(values.collegeId) : undefined
    };
    return request('/admin/users',{method:'POST',token,body});
  }
  return <div className="people-layout"><div className="people-main">
    <section className="panel"><PanelHeading title="People" description={`${(data.users || []).length} accounts shown`} /><DataTable rows={data.users || []} columns={[['id','Account ID'],['fullName','Name'],['email','Email'],['role','Role'],['collegeName','College'],['externalId','Campus ID'],['isActive','Status']]} formatters={{ role:(v)=>capitalize(v), isActive:(v,row)=><AccountStatus self={Number(row.id) === Number(user.id)} user={row} token={token} onRefresh={onRefresh}/> }} empty="No accounts yet." /></section>
    <section className="panel import-panel"><div className="panel-heading"><div><h2>Import students</h2><p>CSV headers are mapped automatically; unrecognized fields are retained. Up to 20,000 rows and 20 MB.</p></div><span className="import-tag">CSV</span></div>
      <p className="csv-columns">Required: unique email, student name, student ID · Optional: class/grade 1–12 · Other columns are retained</p>
      <form className="import-form" onSubmit={importCsv}>
        {globalAdmin && <label>College<select value={selectedCollegeId} onChange={(event)=>setSelectedCollegeId(event.target.value)} required><option value="">Choose college…</option>{colleges.map((college)=><option value={college.id} key={college.id}>{college.name}</option>)}</select></label>}
        <input type="file" accept=".csv,text/csv" onChange={(e)=>setFile(e.target.files?.[0]||null)} aria-label="CSV file" required />
        <button className="button button-secondary button-small" disabled={importing || (globalAdmin && !colleges.length)}>{importing ? importProgress?.total ? `Importing ${importProgress.complete.toLocaleString()} / ${importProgress.total.toLocaleString()}…` : 'Reading CSV…' : 'Import CSV'}</button>
      </form>
      {importResult && <div className={`import-result ${importResult.error?'is-error':''}`}>
        {importResult.error && <p>{importResult.error}</p>}
        {(importResult.created.length > 0 || importResult.errors.length > 0) && <>
          <strong>{importResult.created.length} student(s) imported · {importResult.errors.length} row(s) skipped</strong>
          {Object.keys(importResult.classCounts).length > 0 && <p>Class groups: {Object.entries(importResult.classCounts).map(([grade,count])=>`${grade==='Unspecified'?'Class not specified':`Class ${grade}`}: ${count}`).join(' · ')}</p>}
          {importResult.created.length > 0 && <>
            <p className="credentials-warning">Download the temporary credentials and share each one securely with its student. Students must change the password at first sign-in using the student portal link in the CSV.</p>
            <button type="button" className="button button-secondary button-small" onClick={()=>downloadCredentials(importResult.created)}>Download credentials CSV ({importResult.created.length})</button>
            <div className="table-scroll"><table><thead><tr><th>Email</th><th>Temporary password</th></tr></thead><tbody>{importResult.created.slice(0,20).map((item)=><tr key={item.user.id}><td>{item.user.email}</td><td><code>{item.temporaryPassword}</code></td></tr>)}</tbody></table></div>
            {importResult.created.length > 20 && <p>Showing the first 20 credentials; the download contains all {importResult.created.length}.</p>}
          </>}
          {importResult.errors.slice(0,50).map((item)=><p key={item.row} className="field-error">Row {item.row}: {item.message}</p>)}
          {importResult.errors.length > 50 && <p>Showing the first 50 row errors; {importResult.errors.length - 50} more were skipped.</p>}
        </>}
      </div>}
    </section>
  </div>
  <FormPanel title="Create account" description={globalAdmin?'Create a college admin, faculty, or student.':'Create a faculty or student account for your college.'} onSubmit={createAccount} onRefresh={onRefresh} fields={[
    {name:'name',label:'Full name',placeholder:'Jordan Lee',required:true},
    {name:'email',label:'College email',type:'email',placeholder:'name@college.edu',required:true},
    {name:'role',label:'Account type',type:'select',options:[['student','Student'],['faculty','Faculty'],...(globalAdmin?[['admin','College admin']]:[])],required:true},
    ...(globalAdmin?[{name:'collegeId',label:'College',type:'select',options:colleges.map((item)=>[item.id,item.name]),required:true}]:[]),
    {name:'departmentId',label:'Department (required for faculty)',type:'select',options:departments.map((item)=>[item.id,item.name])},
    {name:'studentNo',label:'Student number',placeholder:'Required for students'},
    {name:'employeeNo',label:'Employee number',placeholder:'Required for faculty'}
  ]} submit="Create account" /></div>;
}

function AccountStatus({ user, self, token, onRefresh }) {
  const dialog = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const action = user.isActive ? 'Disable' : 'Enable';
  const demo = isDemoToken(token);
  async function confirm() {
    if (self || demo || busy) return;
    setBusy(true);
    setError('');
    try {
      await request(`/admin/users/${user.id}/status`, {
        method: 'PATCH', token, body: { isActive: !user.isActive }
      });
      dialog.current?.close();
      onRefresh('Account status updated');
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  return <div className="account-status">
    <span className={`status-pill ${user.isActive ? 'positive' : 'negative'}`}>{user.isActive ? 'Active' : 'Inactive'}</span>
    {self ? <small>Your account</small> : <button className="button button-secondary button-small"
      disabled={demo || busy} aria-label={action + ' ' + user.email}
      onClick={() => { setError(''); dialog.current.showModal(); }}>{action}</button>}
    <dialog className="account-dialog" ref={dialog} aria-labelledby={'confirm-' + user.id}
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <h2 id={'confirm-' + user.id}>{action} {user.fullName}?</h2>
      <p>{user.email} {user.isActive ? 'will lose access to the workspace.' : 'will be able to sign in again.'}</p>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button className="button button-secondary" disabled={busy} onClick={() => dialog.current.close()}>Cancel</button>
        <button className="button button-primary" disabled={busy} onClick={confirm}>{busy ? 'Saving…' : action}</button>
      </div>
    </dialog>
  </div>;
}

function Offerings({ data, token, onRefresh }) {
  const [studentId, setStudentId] = useState('');
  const [offeringId, setOfferingId] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState('');
  async function enroll(event) {
    event.preventDefault(); setError(''); setEnrolling(true);
    try { await request(`/admin/offerings/${offeringId}/students`, { method:'POST',token,body:{studentIds:studentId.split(',').map((id)=>Number(id.trim()))} }); onRefresh('Student(s) enrolled in the course section'); setStudentId(''); }
    catch(reason){setError(reason.message);} finally{setEnrolling(false);}
  }
  return <div className="content-grid"><section className="panel"><PanelHeading title="Course sections" description="Course, term, and faculty assignments." /><DataTable rows={data.offerings||[]} columns={[['code','Code'],['title','Course'],['section','Section'],['term','Term'],['faculty','Faculty'],['students','Students']]} empty="No course sections yet." />
    <div className="enroll-box"><h3>Enroll students</h3><p>Enrollment updates the timetable tomorrow. Enter account IDs separated by commas or load a CSV.</p>
      <EnrollmentCsv onIds={setStudentId} onError={setError}/><form className="enroll-form" onSubmit={enroll}><select value={offeringId} onChange={(e)=>setOfferingId(e.target.value)} required><option value="">Choose section…</option>{(data.offerings||[]).filter(item=>!item.retired).map((item)=><option value={item.id} key={item.id}>{item.code} · {item.section}</option>)}</select><input value={studentId} onChange={(e)=>setStudentId(e.target.value)} placeholder="Student IDs, e.g. 12, 14" required /><button className="button button-secondary button-small" disabled={enrolling}>{enrolling?'Enrolling…':'Enroll'}</button></form>{error&&<p className="field-error">{error}</p>}</div>
  </section><FormPanel title="Create a section" description="Assign a faculty member to a course and term." onSubmit={async(values)=>request('/admin/offerings',{method:'POST',token,body:{...values,courseId:Number(values.courseId),termId:Number(values.termId),facultyId:Number(values.facultyId)}})} onRefresh={onRefresh} fields={[
    {name:'courseId',label:'Course',type:'select',options:(data.courses||[]).map((item)=>[item.id,`${item.code} · ${item.title}`]),required:true},
    {name:'termId',label:'Academic term',type:'select',options:(data.terms||[]).map((item)=>[item.id,item.name]),required:true},
    {name:'section',label:'Section',placeholder:'A',required:true},
    {name:'facultyId',label:'Faculty',type:'select',options:(data.faculty||[]).map((item)=>[item.id,item.fullName]),required:true}
  ]} submit="Create section" /></div>;
}

function FeesAndExams({ data, user, token, onRefresh }) {
  const requested = new URLSearchParams(location.search).get('tab');
  const tab = ['payments', 'exams'].includes(requested) ? requested : 'fees';
  const setTab = value => navigate('/admin/fees' + (value === 'fees' ? '' : '?tab=' + value));
  const [showTerm, setShowTerm] = useState(false);
  const [termError, setTermError] = useState('');
  const globalAdmin = user.collegeId === null;
  async function createTerm(values) {
    setTermError('');
    try { await request('/admin/terms',{method:'POST',token,body:{...values,collegeId:globalAdmin?Number(values.collegeId):undefined}}); onRefresh('Academic term created'); setShowTerm(false); }
    catch(reason){setTermError(reason.message);throw reason;}
  }
  return <div className="panel">
    <div className="panel-heading panel-heading-tabs"><div><h2>Academic operations</h2><p>Manage terms, fee schedules, and examination dates.</p></div><div className="segmented"><button className={tab==='fees'?'selected':''} onClick={()=>setTab('fees')}>Fee structures</button><button className={tab==='payments'?'selected':''} onClick={()=>setTab('payments')}>Invoices & payments</button><button className={tab==='exams'?'selected':''} onClick={()=>setTab('exams')}>Exams</button></div></div>
    <div className="operations-grid">
      {tab==='fees' ? <><div className="operations-list"><DataTable rows={data.fees||[]} columns={[['department','Department'],['term','Term'],['amount','Amount'],['currency','Currency'],['dueDate','Due date']]} empty="No fee structures added." /></div><div>
        <FormPanel title="Add fee structure" description="Creates invoices for the department’s students." onSubmit={async(values)=>request('/admin/fees',{method:'POST',token,body:{...values,departmentId:Number(values.departmentId),termId:Number(values.termId),amount:Number(values.amount)}})} onRefresh={onRefresh} fields={[
          {name:'departmentId',label:'Department',type:'select',options:(data.departments||[]).map((item)=>[item.id,item.name]),required:true},
          {name:'termId',label:'Term',type:'select',options:(data.terms||[]).map((item)=>[item.id,item.name]),required:true},
          {name:'amount',label:'Amount',type:'number',min:0,step:'0.01',required:true},
          {name:'currency',label:'Currency',defaultValue:'INR',required:true},
          {name:'dueDate',label:'Due date',type:'date',required:true}
        ]} submit="Add fees" compact />
        {showTerm ? <FormPanel title="Create academic term" description="Define term dates." onSubmit={createTerm} onRefresh={()=>{}} fields={[
          ...(globalAdmin?[{name:'collegeId',label:'College',type:'select',options:(data.colleges||[]).map((item)=>[item.id,item.name]),required:true}]:[]),
          {name:'name',label:'Term name',required:true},{name:'startsOn',label:'Starts',type:'date',required:true},{name:'endsOn',label:'Ends',type:'date',required:true}
        ]} submit="Save term" compact /> :
          <button className="text-button term-toggle" onClick={()=>setShowTerm(true)}><Plus size={15}/> Add academic term</button>}
        {termError&&<p className="field-error">{termError}</p>}
      </div></> : tab==='payments' ? <><div className="operations-list"><DataTable rows={data.invoices||[]} columns={[['student','Student'],['studentNo','Student ID'],['term','Term'],['currency','Currency'],['amountDue','Due'],['paid','Paid'],['balance','Balance'],['dueDate','Due date']]} formatters={{amountDue:(value,row)=>money(value,row.currency),paid:(value,row)=>money(value,row.currency),balance:(value,row)=>money(value,row.currency),dueDate:(value)=>new Date(`${value}T00:00:00`).toLocaleDateString()}} empty="No invoices have been issued." guidance="Add a fee structure for a department and term to issue invoices." /></div><FormPanel title="Record a payment" description="Record an offline payment against an invoice." onSubmit={async(values)=>request(`/admin/invoices/${values.invoiceId}/payments`,{method:'POST',token,body:{amount:Number(values.amount),reference:values.reference||undefined}})} onRefresh={onRefresh} fields={[
          {name:'invoiceId',label:'Outstanding invoice',type:'select',options:(data.invoices||[]).filter((item)=>item.balance>0).map((item)=>[item.id,`${item.student} · ${money(item.balance,item.currency)} due`]),required:true},
          {name:'amount',label:'Payment amount',type:'number',min:0.01,step:'0.01',required:true},
          {name:'reference',label:'Payment reference',placeholder:'Receipt or transaction ID'}
        ]} submit="Record payment" compact /></> : <><div className="operations-list"><DataTable rows={data.exams||[]} columns={[['code','Course'],['title','Exam'],['examType','Type'],['scheduledAt','Date & time'],['room','Room']]} formatters={{scheduledAt:(v)=>v?new Date(v).toLocaleString():'—',examType:capitalize}} empty="No exams scheduled." /></div><FormPanel title="Schedule an exam" description="Publish a course examination." onSubmit={async(values)=>request('/admin/exams',{method:'POST',token,body:{...values,offeringId:Number(values.offeringId),scheduledAt:new Date(values.scheduledAt).toISOString()}})} onRefresh={onRefresh} fields={[
          {name:'offeringId',label:'Course section',type:'select',options:(data.offerings||[]).map((item)=>[item.id,`${item.code} · ${item.section}`]),required:true},
          {name:'title',label:'Exam title',placeholder:'Mid-semester exam',required:true},
          {name:'examType',label:'Assessment type',type:'select',options:[['internal','Internal'],['mid_sem','Mid-semester'],['end_sem','End-semester']],required:true},
          {name:'scheduledAt',label:'Date & time',type:'datetime-local',required:true},
          {name:'room',label:'Room',placeholder:'e.g. Hall 204'}
        ]} submit="Schedule exam" compact /></>}
    </div>
  </div>;
}

function Announcements({ data, token, onRefresh, admin = false, departments = [], colleges = [], user }) {
  const globalAdmin = admin && user?.collegeId === null;
  return <div className="content-grid announcement-grid"><section className="panel"><PanelHeading title="Campus notices" description={`${data.length} recent announcements`} />
    {data.length ? <div className="notice-list">{data.map((notice)=><article className="notice-item" key={notice.id}><div className="notice-top"><span className="notice-icon"><Megaphone size={16}/></span><time>{notice.createdAt?new Date(notice.createdAt).toLocaleDateString():'Just now'}</time></div><h3>{notice.title}</h3><p>{notice.body}</p><div className="notice-meta">    {notice.audience&&<StatusPill value={notice.audience==='all'?'Everyone':capitalize(notice.audience)} />}{notice.department&&<span>{notice.department}</span>}{notice.author&&<span>By {notice.author}</span>}</div></article>)}</div> : <EmptyState title="No announcements yet" text="New campus notices will appear here." />}</section>
    {admin && <FormPanel title="Publish an announcement" description="Choose who should see this notice." onSubmit={async(values)=>request('/admin/announcements',{method:'POST',token,body:{...values,departmentId:values.departmentId?Number(values.departmentId):null,collegeId:globalAdmin?Number(values.collegeId):undefined}})} onRefresh={onRefresh} fields={[
      ...(globalAdmin?[{name:'collegeId',label:'College',type:'select',options:colleges.map((item)=>[item.id,item.name]),required:true}]:[]),
      {name:'title',label:'Announcement title',placeholder:'Campus update',required:true},
      {name:'body',label:'Message',type:'textarea',placeholder:'Write a clear message for your audience…',required:true},
      {name:'audience',label:'Audience',type:'select',options:[['all','Everyone'],['students','Students'],['faculty','Faculty'],['department','Department']],required:true},
      {name:'departmentId',label:'Department (when audience is Department)',type:'select',options:departments.map((item)=>[item.id,item.name])}
    ]} submit="Publish announcement" />}
  </div>;
}

function FacultyPage({ page, data, token, onRefresh }) {
  if (page === 'overview') return <FacultyOverview data={data} />;
  if (page === 'students') return <StudentsRoster data={data} token={token} endpoint="/faculty/students" />;
  if (page === 'assistant') return <StudentLookupAssistant token={token} />;
  if (page === 'announcements') return <Announcements data={data.announcements||[]} />;
  if (!data.selectedOffering) return <EmptyState title="No course sections assigned" text="Ask an administrator to assign you to a course section." />;
  if (page === 'attendance') return <AttendanceTool students={data.students||[]} offeringId={data.selectedOffering} token={token} onRefresh={onRefresh} />;
  if (page === 'marks') return <MarksTool students={data.students||[]} assessments={data.assessments||[]} offeringId={data.selectedOffering} token={token} onRefresh={onRefresh} />;
  if (page === 'materials') return <MaterialsTool materials={data.materials||[]} offeringId={data.selectedOffering} token={token} onRefresh={onRefresh} />;
  if (page === 'at-risk') return data.risk ? <AtRisk data={data.risk} section={data.selectedOffering}/> : null;
  return <Analytics data={data.analytics} />;
}

function FacultyOverview({ data }) {
  return <>
    <div className="welcome-strip faculty-welcome"><div className="welcome-icon"><BookOpen size={21} /></div><div><strong>Your teaching, in focus</strong><p>Choose a course section to take attendance, grade work, or share resources.</p></div><span className="welcome-date">{data.offerings?.length||0} assigned section(s)</span></div>
    <Today schedule={data.today}/>
    <section className="panel"><PanelHeading title="Assigned course sections" description="Your current teaching assignments." />
      {data.offerings?.length ? <div className="course-cards">{data.offerings.map((item)=><article className="course-card" key={item.id}><div className="course-card-top"><span className="course-code">{item.code}</span><span className="course-semester">SEM {item.semester}</span></div><h3>{item.title}</h3><p>{item.term} · Section {item.section}</p><div className="course-card-bottom"><span><Users size={15}/>{item.students} students</span><span>{item.credits} credits</span></div></article>)}</div> : <EmptyState title="No sections yet" text="Your assigned sections will appear here." />}
    </section>
  </>;
}

function formatSingleTime(value) {
  if (!value) return '';
  const parsed = new Date(`2000-01-01T${value}`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatClassTime(startTime, endTime) {
  if (startTime && endTime) return `${formatSingleTime(startTime)} – ${formatSingleTime(endTime)}`;
  if (startTime) return `Starts ${formatSingleTime(startTime)}`;
  if (endTime) return `Ends ${formatSingleTime(endTime)}`;
  return 'Timing not recorded';
}

function AttendanceTool({ students, offeringId, token, onRefresh }) {
  const [date, setDate] = useState(today());
  const [period, setPeriod] = useState('1');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [records, setRecords] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState('');
  const [reading, setReading] = useState(true);
  const [retry, setRetry] = useState(0);
  const setStatus = (id,status)=>setRecords((current)=>({...current,[id]:status}));
  useEffect(()=>{
    let active = true;
    setReading(true);
    setError('');
    setReadError('');
    setRecords({});
    setStartTime('');
    setEndTime('');
    request(`/faculty/offerings/${offeringId}/attendance?date=${date}&period=${period}`,{token})
      .then(({data,session})=>{
        if (!active) return;
        setRecords(Object.fromEntries(data.map((item)=>[item.studentId,item.status])));
        setStartTime(session?.startTime || '');
        setEndTime(session?.endTime || '');
      })
      .catch(reason => { if (active) setReadError(reason.message); })
      .finally(() => { if (active) setReading(false); });
    return () => { active = false; };
  },[offeringId,date,period,token,retry]);
  async function save(event) {
    event.preventDefault();
    if (reading || readError) return;
    setError('');
    setBusy(true);
    try {
      if(students.some((student)=>!records[student.id]))throw new Error('Choose a status for every student before saving.');
      if(startTime && endTime && endTime <= startTime)throw new Error('End time must be after start time.');
      await request(`/faculty/offerings/${offeringId}/attendance`, {
        method:'POST',
        token,
        body:{
          date,
          period:Number(period),
          startTime: startTime || null,
          endTime: endTime || null,
          records:students.map((student)=>({studentId:student.id,status:records[student.id]}))
        }
      });
      onRefresh('Attendance saved for this course section');
    } catch(reason){setError(reason.message);} finally{setBusy(false);}
  }
  return <section className="panel"><div className="panel-heading"><div><h2>Mark daily attendance</h2><p>Choose a date, period, and class timing, then update each student’s status.</p></div><span className="icon-soft blue"><ClipboardCheck size={18}/></span></div>
    {students.length ? <form onSubmit={save}><div className="attendance-controls"><label>Class date<input type="date" value={date} max={today()} onChange={(e)=>setDate(e.target.value)} required /></label><label>Period<input type="number" min="1" max="20" value={period} onChange={(e)=>setPeriod(e.target.value)} required /></label><label>Start time<input type="time" value={startTime} onChange={(e)=>setStartTime(e.target.value)} /></label><label>End time<input type="time" value={endTime} onChange={(e)=>setEndTime(e.target.value)} /></label></div>
      {reading ? <Loading /> : readError ? <ReadFailure error={readError} retry={() => setRetry(n => n + 1)}/> : <>
      <div className="attendance-tools"><button className="text-button" type="button" onClick={()=>setRecords(Object.fromEntries(students.map((student)=>[student.id,'present'])))}>Mark all present</button><span>Review each status before saving</span></div>
      <DataTable rows={students.map(student => ({ ...student, status: records[student.id] ?? '' }))}
        columns={[['fullName','Student'],['studentNo','Student number'],['status',`Attendance status`]]}
        formatters={{
          fullName: value => <div className="table-person"><span className="user-avatar tiny student">{initials(value)}</span><strong>{value}</strong></div>,
          status: (_,student) => <select aria-label={`Attendance for ${student.fullName}`} className={`status-select ${records[student.id]||''}`} value={records[student.id]||''} onChange={(e)=>setStatus(student.id,e.target.value)} required><option value="" disabled>Choose status…</option><option value="present">Present</option><option value="absent">Absent</option><option value="excused">Excused</option></select>
        }} />
      {error&&<p className="field-error">{error}</p>}<div className="form-actions"><span>{students.length} enrolled students</span><button className="button button-primary" disabled={busy}>{busy?'Saving…':'Save attendance'}<Check size={16}/></button></div>
    </>}
    </form> : <EmptyState title="No students in this section" text="Ask an administrator to enroll students." />}
  </section>;
}

function MarksTool({ students, assessments, offeringId, token, onRefresh }) {
  const [selected, setSelected] = useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [marks,setMarks]=useState({});
  const [readError, setReadError] = useState('');
  const [reading, setReading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(()=>{if(!assessments.some((item)=>String(item.id)===String(selected)))setSelected(assessments.length?String(assessments[0].id):'');},[assessments,selected]);
  const assessment=assessments.find((item)=>String(item.id)===String(selected));
  useEffect(()=>{
    let active = true;
    setMarks({});
    setError('');
    setReadError('');
    if (!selected) return;
    setReading(true);
    request(`/faculty/assessments/${selected}/marks`,{token})
      .then(({data}) => {
        if (active) setMarks(Object.fromEntries(data.map(item => [item.studentId,String(item.marksObtained)])));
      })
      .catch(reason => { if (active) setReadError(reason.message); })
      .finally(() => { if (active) setReading(false); });
    return () => { active = false; };
  },[selected,token,retry]);
  async function createAssessment(values) {
    await request(`/faculty/offerings/${offeringId}/assessments`,{method:'POST',token,body:{...values,maxMarks:Number(values.maxMarks)}});
  }
  async function saveMarks(event) {
    event.preventDefault();if(!selected)return;
    setError('');setBusy(true);
    try {
      const values=students.filter((student)=>marks[student.id]!==undefined&&marks[student.id]!=='').map((student)=>({studentId:student.id,marksObtained:Number(marks[student.id])}));
      if(values.some(item => !Number.isFinite(item.marksObtained) || item.marksObtained < 0 || item.marksObtained > assessment.maxMarks))
        throw new Error('Check the marks on every page against the assessment maximum.');
      if(!values.length)throw new Error('Enter marks for at least one student.');
      await request(`/faculty/assessments/${selected}/marks`,{method:'PUT',token,body:{marks:values}});
      onRefresh('Assessment marks saved');
    } catch(reason){setError(reason.message);}finally{setBusy(false);}
  }
  return <div className="marks-layout"><div className="marks-main"><section className="panel"><div className="panel-heading"><div><h2>Assessments</h2><p>Create internal, mid-semester, or end-semester assessments.</p></div></div>
    {assessments.length ? <div className="assessment-list">{assessments.map((item)=><button onClick={()=>setSelected(String(item.id))} className={`assessment-row ${String(item.id)===String(selected)?'selected':''}`} key={item.id}><span className="assessment-type">{capitalize(item.assessmentType.replace('_',' '))}</span><span className="assessment-name">{item.title}<small>{item.marked} marks recorded</small></span><span className="assessment-max">/{item.maxMarks}</span></button>)}</div>:<EmptyState title="No assessments" text="Create an assessment to enter marks."/>}
  </section>{assessment&&<section className="panel"><PanelHeading title={`Enter marks · ${assessment.title}`} description={`Scores are out of ${assessment.maxMarks}. Leave blank to skip a student.`}/>{reading ? <Loading /> : readError ? <ReadFailure error={readError} retry={() => setRetry(n => n + 1)}/> : <form onSubmit={saveMarks}><DataTable rows={students.map(student => ({ ...student, score: marks[student.id] ?? '' }))}
        columns={[['fullName','Student'],['studentNo','Student number'],['score',`Marks / ${assessment.maxMarks}`]]}
        formatters={{
          fullName: value => <div className="table-person"><span className="user-avatar tiny student">{initials(value)}</span><strong>{value}</strong></div>,
          score: (_,student) => <input className="mark-input" type="number" min="0" max={assessment.maxMarks} step="0.01" value={marks[student.id]??''} onChange={(e)=>setMarks((old)=>({...old,[student.id]:e.target.value}))} aria-label={`Marks for ${student.fullName}`}/>
        }} />{error&&<p className="field-error">{error}</p>}<div className="form-actions"><span>{students.length} students</span><button className="button button-primary" disabled={busy}>{busy?'Saving…':'Save marks'}<Check size={16}/></button></div></form>}</section>}</div>
    <FormPanel title="New assessment" description="Create a graded activity." onSubmit={createAssessment} onRefresh={onRefresh} fields={[
      {name:'title',label:'Assessment name',placeholder:'Quiz 1',required:true},
      {name:'assessmentType',label:'Type',type:'select',options:[['internal','Internal test'],['mid_sem','Mid-semester'],['end_sem','End-semester']],required:true},
      {name:'maxMarks',label:'Maximum marks',type:'number',min:0.01,step:'0.01',required:true},
      {name:'assessmentDate',label:'Assessment date',type:'date',required:true}
    ]} submit="Create assessment" />
  </div>;
}

function MaterialsTool({ materials, offeringId, token, onRefresh }) {
  return <div className="content-grid"><section className="panel"><PanelHeading title="Shared study materials" description="Resources available to students in this section." />
    {materials.length ? <div className="material-list">{materials.map((item)=><article className="material-row" key={item.id}><span className="material-icon"><BookOpen size={18}/></span><div><strong>{item.title}</strong><span>Added {new Date(item.createdAt).toLocaleDateString()}</span></div><a className="button button-quiet button-small" href={item.url} target="_blank" rel="noreferrer">Open ↗</a></article>)}</div>:<EmptyState title="No materials shared" text="Add a URL to a reading, document, or study resource."/>}
  </section><FormPanel title="Share a resource" description="Share a secure HTTP(S) link with your section." onSubmit={async(values)=>request(`/faculty/offerings/${offeringId}/materials`,{method:'POST',token,body:values})} onRefresh={onRefresh} fields={[{name:'title',label:'Resource title',placeholder:'Week 1 lecture notes',required:true},{name:'url',label:'Resource link',type:'url',placeholder:'https://…',required:true}]} submit="Share resource" /></div>;
}

function AtRisk({ data, section }) {
  const [filter, setFilter] = useState('At risk');
  const flagged = data.students.filter(s => s.reasons.length);
  const incomplete = data.students.filter(s => !s.hasData || !s.marks);
  const unknown = incomplete.filter(s => !s.hasData && !s.marks);
  const groups = { 'At risk': flagged, 'Incomplete data': incomplete, 'Insufficient data': unknown };
  const rows = groups[filter].map(s => {
    const marks = s.marks;
    const percent = marks?.lowMarks && marks.percentage >= data.marksThreshold
      ? '<' + data.marksThreshold : marks?.percentage;
    return {
      ...s, reason: s.reasons.join(' + ') || (s.hasData || marks ? 'No flag' : 'Insufficient data'),
      attendance: s.hasData ? attendanceLabel(s) + ' (' + s.present + '/' + s.classes + ')' : 'No counted attendance',
      scoreLabel: marks ? percent + '% (' + marks.earned + '/' + marks.possible + ')' : 'No marks yet'
    };
  });
  function apply(event) {
    event.preventDefault();
    const value = Number(event.currentTarget.elements.threshold.value);
    navigate('/faculty/at-risk?section=' + section + '&marksThreshold=' + value);
  }
  return <>
    <div className="stat-grid three-stats">
      <StatCard label="At risk" value={flagged.length} note={'Of ' + data.enrolled + ' enrolled students'} icon={AlertTriangle} tone="amber"/>
      <StatCard label="Low attendance" value={flagged.filter(s => s.warning).length} note="Below 75%" icon={ClipboardCheck}/>
      <StatCard label="Low marks" value={flagged.filter(s => s.marks?.lowMarks).length} note={'Below ' + data.marksThreshold + '%'} icon={Activity} tone="violet"/>
    </div>
    <section className="panel">
      <PanelHeading title="Students to review" description="Either measure can flag a student. Marks use total points earned out of all graded points. Missing results do not count as zero."/>
      <div className="risk-controls">
        <label>Show<select value={filter} onChange={e => setFilter(e.target.value)}>
          {Object.entries(groups).map(([key, list]) => <option key={key} value={key}>{key} ({list.length})</option>)}
        </select></label>
        <form onSubmit={apply}>
          <label>Marks threshold (%)<input type="number" name="threshold" required min="0" max="100" step="0.01" defaultValue={data.marksThreshold}/></label>
          <button className="button button-primary">Apply</button>
        </form>
      </div>
      {filter !== 'At risk' && <p className="muted">{filter === 'Incomplete data' ? 'Missing one or both measures. Students may also appear in At risk.' : 'Neither attendance nor marks are available. These students are excluded from the at-risk count.'}</p>}
      <DataTable key={filter} rows={rows} columns={[[ 'fullName','Student'],['reason','Reason'],['attendance','Attendance'],['scoreLabel','Marks'],['studentNo','Student ID']]}
        formatters={{fullName:value => <strong>{value}</strong>, reason:(value,s) => <span className={s.reasons.length ? 'text-danger' : 'muted'}>{value}</span>}}
        empty={data.enrolled ? 'No students in this group' : 'No students enrolled'}
        guidance={data.enrolled ? 'Check the other groups for missing records or adjust the marks threshold.' : 'Choose another course section.'}/>
    </section>
  </>;
}

function Analytics({ data }) {
  const students = data?.students || [];
  const summary = data?.attendanceSummary;
  return <><div className="stat-grid three-stats"><StatCard label="Enrolled students" value={students.length} note="In this course section" icon={Users} tone="blue"/><StatCard label="Overall attendance" value={attendanceLabel(summary)} note="Across counted student periods" icon={ClipboardCheck} tone={summary?.warning ? 'amber' : summary?.hasData ? 'green' : 'blue'}/><StatCard label="Average assessment" value={`${data?.averageMarks||0}%`} note="Across marked assessments" icon={Activity} tone="violet"/></div>
    <section className="panel"><PanelHeading title="Student performance" description="Attendance and assessment overview for this section."/><DataTable rows={students} columns={[['fullName','Student'],['classes','Classes'],['present','Present'],['attendancePercentage','Attendance']]} formatters={{fullName:(v,row)=><div className="table-person"><span className="user-avatar tiny student">{initials(v)}</span><strong>{v}</strong></div>,attendancePercentage: (_,row) => <AttendanceProgress row={row}/>}} empty="No student performance data yet."/></section>
  </>;
}

function StudentPage({ page, data, token, onRefresh, onNavigate, user, courseFilter }) {
  let scoped = data;
  if (courseFilter && page === 'attendance') scoped = { ...data, attendanceSummary: data.data?.find(row => row.id === courseFilter.id), data: (data.data || []).filter(row => row.id === courseFilter.id), absentClasses: (data.absentClasses || []).filter(row => row.offeringId === courseFilter.id) };
  if (courseFilter && page === 'grades') scoped = { ...data, data: (data.data || []).filter(row => row.offeringId === courseFilter.id) };
  if (courseFilter && page === 'materials') scoped = { ...data, data: (data.data || []).filter(row => row.code === courseFilter.code && row.section === courseFilter.section) };
  return <>
    {courseFilter && <div className="course-filter-banner"><span>Viewing {courseFilter.code} · {courseFilter.title}</span><button className="text-button" onClick={() => onNavigate(page)}>Show all courses ×</button></div>}
    <StudentPageContent page={page} data={scoped} token={token} onRefresh={onRefresh} onNavigate={onNavigate} user={user}/>
  </>;
}

function StudentPageContent({ page, data, token, onRefresh, onNavigate, user }) {
  if (page === 'overview') return <StudentOverview data={data} user={user} onNavigate={onNavigate}/>;
  if (page === 'attendance') return <StudentAttendance summary={data.attendanceSummary} data={data.data||[]} absentClasses={data.absentClasses}/>;
  if (page === 'exams') return <section className="panel"><PanelHeading title="Upcoming exams" description="Your published examination schedule."/><DataTable rows={data.data||[]} columns={[['scheduledAt','Date & time'],['code','Course'],['title','Examination'],['examType','Type'],['room','Room']]} formatters={{scheduledAt:(value)=><span className="exam-date">{new Date(value).toLocaleString([], {dateStyle:'medium',timeStyle:'short'})}</span>,examType:capitalize}} empty="No exams scheduled for your courses."/></section>;
  if (page === 'grades') return <Grades data={data}/>;
  if (page === 'fees') return <FeeStatus data={data.data||[]}/>;
  if (page === 'service-registration') return <StudentServiceRegistration data={data} token={token} onRefresh={onRefresh}/>;
  if (page === 'materials') return <StudentMaterials data={data.data||[]}/>;
  if (page === 'announcements') return <Announcements data={data.data||[]}/>;
  return <Announcements data={data.data||[]}/>;
}

function StudentServiceRegistration({ data, token, onRefresh }) {
  const [registration, setRegistration] = useState(data.registration);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const service = data.service;

  useEffect(() => setRegistration(data.registration), [data.registration]);

  async function register() {
    setBusy(true);
    setError('');
    try {
      const result = await request('/student/service-registration', { method: 'POST', token });
      setRegistration(result.registration);
      onRefresh('Registration request created; payment remains pending');
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  if (!service) return <section className="panel"><EmptyState title="Registration is not open" text="Your college has not opened Student Service Registration for an academic year yet."/></section>;
  const demoQrValue = `DEMO ONLY | ${service.serviceName} | ${service.academicYear} | ${service.currency} ${Number(service.amount).toFixed(2)} | No payment is processed`;

  return <section className="panel student-service-panel">
    <PanelHeading title={service.serviceName} description={`${service.academicYear} · ${money(service.amount, service.currency)} per student`} />
    {registration ? <div className="service-registration-state">
      {registration.status === 'paid' ? <div className="alert alert-success" role="status">Payment verified for {registration.academicYear}.</div> : <>
        <div className="alert alert-warning" role="status">Registration request saved. Payment is pending; this demo QR cannot accept or verify a payment.</div>
        <div className="demo-qr-card">
          <QRCodeSVG value={demoQrValue} size={208} level="M" title="Demo-only registration QR code" />
          <strong>DEMO QR — NOT A PAYMENT QR</strong>
          <span>Scanning displays a test message only. No payment is taken and registration is not activated.</span>
        </div>
      </>}
    </div> : <div className="service-registration-start">
      <p>Register for this academic year. Your request will stay pending until a real payment provider and verified payment confirmation are configured.</p>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <button className="button button-primary" onClick={register} disabled={busy}>{busy ? 'Submitting…' : `Register · ${money(service.amount, service.currency)}`}</button>
    </div>}
  </section>;
}

function StudentOverview({ data, user, onNavigate }) {
  const attendance=data.attendance||[];
  return <>
    <section className="student-identity">
      <div className="identity-pattern" aria-hidden="true" />
      <div className="identity-avatar" aria-hidden="true">{initials(user.fullName)}</div>
      <div className="identity-copy"><span className="identity-kicker">STUDENT PROFILE</span><h2>{user.fullName}</h2>
        <p>{user.collegeName || 'College workspace'} · Student</p><span className="identity-email">{user.email}</span>
      </div>
      <div className="identity-count"><strong>{attendance.length}</strong><span>Enrolled courses</span></div>
    </section>
    <Today schedule={data.today}/>
    <section className="panel student-courses">
      <div className="course-section-heading"><div><div className="eyebrow">ACADEMIC WORKSPACE</div><h2>My courses</h2><p>Access attendance, marks and learning resources for each course.</p></div><span className="course-count">{attendance.length} courses</span></div>
      {attendance.length ? <div className="course-directory">
        <div className="course-directory-head"><span>Course</span><span>Attendance</span><span>Quick access</span></div>
        {attendance.map((course, index) => <article className="course-directory-row" key={course.id || course.code}>
          <div className="directory-course"><span className={'directory-icon tone-' + index % 3}><BookOpen size={19}/></span><div><strong>{course.title}</strong><small>{course.code}{course.section ? ' · Section ' + course.section : ''}</small></div></div>
          <div className={'directory-attendance' + (course.warning ? ' is-warning' : '')}><strong>{attendanceLabel(course)}</strong>{course.classes > 0 && <span className="directory-track"><i style={{ width: Math.min(100, Math.max(0, Number(course.percentage))) + '%' }}/></span>}</div>
          <div className="directory-actions">
            <button onClick={() => onNavigate('materials', course)}>Resources</button>
            <button onClick={() => onNavigate('attendance', course)}>Attendance</button>
            <button onClick={() => onNavigate('grades', course)}>Marks</button>
          </div>
        </article>)}
      </div> : <EmptyState title="No courses enrolled" text="Your enrolled courses will appear here."/>}
    </section>
    <div className="stat-grid three-stats"><StatCard label="Overall attendance" value={attendanceLabel(data.attendanceSummary)} note={!data.attendanceSummary?.hasData ? "No counted classes yet" : data.attendanceShortages?`${data.attendanceShortages} subject(s) below 75%`:'You’re on track this semester'} icon={ClipboardCheck} tone={!data.attendanceSummary?.hasData?'blue':data.attendanceShortages?'amber':'green'} onClick={()=>onNavigate('attendance')}/><StatCard label="Upcoming exams" value={(data.upcomingExams||[]).length} note="Published exam schedules" icon={CalendarDays} tone="blue" onClick={()=>onNavigate('exams')}/><StatCard label="Fee invoices" value={(data.fees||[]).length} note="View payments and due dates" icon={CircleDollarSign} tone="violet" onClick={()=>onNavigate('fees')}/></div>
    <section className="panel"><PanelHeading title="Coming up" description="Your next scheduled exams." action={<button className="text-button" onClick={()=>onNavigate('exams')}>All exams →</button>}/>{data.upcomingExams?.length?<div className="upcoming-list">{data.upcomingExams.map((exam)=><div className="upcoming-row" key={exam.id}><div className="date-block"><strong>{new Date(exam.scheduledAt).getDate()}</strong><span>{new Date(exam.scheduledAt).toLocaleString('en',{month:'short'})}</span></div><div><strong>{exam.title}</strong><p>{exam.code} · {exam.room||'Room TBA'}</p></div></div>)}</div>:<EmptyState title="No exams coming up" text="New schedules will appear here."/>}</section>
    <section className="panel"><PanelHeading title="Latest announcements" description="Stay up to date with campus news." action={<button className="text-button" onClick={()=>onNavigate('announcements')}>View notices →</button>}/>{data.announcements?.length?<div className="announcement-preview">{data.announcements.slice(0,2).map((item)=><div key={item.id}><span className="notice-icon"><Megaphone size={15}/></span><div><strong>{item.title}</strong><p>{item.body}</p></div></div>)}</div>:<EmptyState title="All caught up" text="There are no new announcements."/>}</section>
  </>;
}

function AttendanceProgress({ row }) {
  if (!row.hasData) return <span className="muted">No data</span>;
  return <div className="progress-cell">
    <div className="progress-track"><span className={row.warning ? 'shortage' : ''} style={{ width: row.percentage + '%' }}/></div>
    <strong className={row.warning ? 'text-danger' : ''}>{attendanceLabel(row)}</strong>
  </div>;
}

function attendanceAdvice({ classesNeeded, canMiss }) {
  if (classesNeeded != null) return 'Attend the next ' + classesNeeded + (classesNeeded === 1 ? ' class' : ' classes');
  if (canMiss == null) return 'No counted classes yet';
  if (!canMiss) return 'Cannot miss a class';
  return 'Can miss ' + canMiss + (canMiss === 1 ? ' class' : ' classes');
}

function StudentAttendance({ data, absentClasses, summary }) {
  const [expandedOffering, setExpandedOffering] = useState(null);
  const shortages=data.filter((item)=>item.warning).length;
  const absentList = Array.isArray(absentClasses)
    ? absentClasses
    : data
        .flatMap((item) =>
          (item.sessions || [])
            .filter((session) => session.status === 'absent')
            .map((session) => ({
              offeringId: item.id,
              code: item.code,
              title: item.title,
              section: item.section,
              ...session
            }))
        )
        .sort((a, b) => String(b.classDate).localeCompare(String(a.classDate)) || b.period - a.period);
  return <><div className="attendance-summary"><div><span className="summary-icon"><ClipboardCheck size={19}/></span><div><strong>{attendanceLabel(summary)}</strong><span>Overall attendance</span></div></div><div className={shortages?'shortage-summary':''}><span className="summary-icon"><Activity size={19}/></span><div><strong>{shortages}</strong><span>Subjects below 75%</span></div></div><div><span className="summary-icon"><CalendarDays size={19}/></span><div><strong>{absentList.length}</strong><span>Absent classes</span></div></div><p>Excused periods are excluded from the percentage calculation.</p></div>
    <section className="panel"><PanelHeading title="Attendance by subject" description="The 75% target assumes consecutive counted classes. Excused periods do not count."/><DataTable
      rows={data.map(item => ({ ...item, subject: item.code + ' · ' + item.title, attended: item.present + ' / ' + item.classes,
        advice: attendanceAdvice(item.calculator), status: !item.hasData ? 'No data' : item.warning ? 'Shortage' : 'On track', records: item.sessions?.length ?? 0 }))}
      columns={[['subject','Subject'],['advice','75% target'],['attended','Classes attended'],['percentage','Attendance'],['status','Status'],['records','Class records']]}
      empty="Attendance will appear after your faculty marks a class."
      formatters={{
        advice: value => <span className="attendance-advice">{value}</span>,
        subject: (_,item) => <div className="subject-cell"><strong>{item.code}</strong><span>{item.title}</span></div>,
        percentage: (_,item) => <AttendanceProgress row={item}/>,
        status: value => <StatusPill value={value}/>,
        records: (_,item) => <button className="text-button" aria-expanded={expandedOffering===item.id}
          onClick={()=>setExpandedOffering(expandedOffering===item.id?null:item.id)}>{expandedOffering===item.id?'Hide':'View'} records</button>
      }}
      detail={item => expandedOffering===item.id&&<tr className="attendance-detail-row"><td colSpan="6">{item.sessions?.length?<div className="attendance-session-list">{item.sessions.map((session,index)=><div className="attendance-session" key={`${session.classDate}-${session.period}-${index}`}><div className="attendance-session-meta"><strong>{new Date(`${session.classDate}T00:00:00`).toLocaleDateString()} · Period {session.period}</strong><span>{formatClassTime(session.startTime,session.endTime)}</span></div><StatusPill value={capitalize(session.status)}/></div>)}</div>:<p className="muted">No individual class records are available for this course yet.</p>}</td></tr>} /></section>
    <section className="panel"><PanelHeading title="Absent classes" description="Classes where you were marked absent and their class timing."/>{absentList.length ? <DataTable
      rows={absentList.map(item => ({ ...item, subject: [item.code,item.title,item.section].filter(Boolean).join(' · '),
        timing: formatClassTime(item.startTime,item.endTime), status:'Absent' }))}
      columns={[['subject','Class'],['classDate','Date'],['period','Period'],['timing','Class timing'],['status','Status']]}
      formatters={{classDate: value => new Date(value + 'T00:00:00').toLocaleDateString(), status: value => <StatusPill value={value}/>}} />:<EmptyState title="No absences recorded" text="You have not been marked absent in any recorded class."/>}</section>
  </>;
}

function AttendanceBars({ rows }) {
  if (!rows.length) return <EmptyState title="No attendance recorded" text="Your subject attendance will appear here." />;
  return <div className="attendance-bars">{rows.map((item)=><div className="attendance-bar-row" key={`${item.code}-${item.section}`}><div className="attendance-bar-label"><strong>{item.code}</strong><span>{item.title}</span><b className={item.warning?'text-danger':''}>{attendanceLabel(item)}</b></div><div className="progress-track"><span className={item.warning?'shortage':''} style={{width:`${item.percentage}%`}}/></div>{item.warning&&<small>Below the 75% attendance requirement</small>}</div>)}</div>;
}

function Grades({ data }) {
  return <><div className="cgpa-card"><div className="cgpa-icon"><NotebookTabs size={20}/></div><div><span>CUMULATIVE GPA</span><strong>{data.cgpa===null?'—':Number(data.cgpa).toFixed(2)}<small> / 4.00</small></strong></div><p>Calculated from entered assessment averages, weighted by course credits.</p></div>
    <section className="panel"><PanelHeading title="Course grades" description="Assessment scores and course averages."/>
      {data.data?.length?<div className="grade-list">{data.data.map((course)=><article className="grade-course" key={course.offeringId}><div className="grade-course-header"><div><span>{course.code} · {course.term}</span><h3>{course.title}</h3></div><div className="grade-score">{course.gradePoint===null?'—':course.gradePoint.toFixed(1)}<small> GPA</small></div></div><div className="grade-assessments">{course.assessments.length?course.assessments.map((assessment,index)=><div key={`${assessment.title}-${index}`}><span>{assessment.title}<small>{capitalize(assessment.assessmentType.replace('_',' '))}</small></span><strong>{assessment.marksObtained===null?'Not graded':`${assessment.marksObtained} / ${assessment.maxMarks}`}</strong></div>):<p>No assessments entered yet.</p>}</div><div className="grade-course-foot"><span>Course average</span><strong>{course.averagePercentage===null?'—':`${course.averagePercentage}%`}</strong></div></article>)}</div>:<EmptyState title="No grades published" text="Your courses and assessment results will appear here."/>}
    </section>
  </>;
}

function FeeStatus({ data }) {
  const [receipt, setReceipt] = useState(null);
  const totalDue=data.reduce((sum,item)=>sum+item.amountDue,0);
  const totalPaid=data.reduce((sum,item)=>sum+item.paid,0);
  const currencies=[...new Set(data.map((item)=>item.currency))];
  const dueLabel=currencies.length>1?'Multiple currencies':money(totalDue,currencies[0]);
  const paidLabel=currencies.length>1?'Multiple currencies':money(totalPaid,currencies[0]);
  const balanceLabel=currencies.length>1?'Multiple currencies':money(Math.max(0,totalDue-totalPaid),currencies[0]);
  return <><div className="stat-grid three-stats"><StatCard label="Total billed" value={data.length?dueLabel:'—'} note="Across all fee invoices" icon={CircleDollarSign} tone="violet"/><StatCard label="Payments received" value={data.length?paidLabel:'—'} note="Payments credited to date" icon={Check} tone="green"/><StatCard label="Outstanding" value={data.length?balanceLabel:'—'} note="Remaining invoice balance" icon={Activity} tone={totalDue>totalPaid?'amber':'blue'}/></div>
    <section className="panel"><PanelHeading title="Fee payment status" description="Check invoice totals, payments, and due dates. Print a receipt for any payment already recorded."/><DataTable rows={data} columns={[[ 'term','Academic term'],['currency','Currency'],['amountDue','Amount due'],['paid','Paid'],['balance','Balance'],['dueDate','Due date'],['status','Status'],['payments','Receipts']]} formatters={{amountDue:(value,row)=>money(value,row.currency),paid:(value,row)=>money(value,row.currency),balance:(value,row)=>money(value,row.currency),dueDate:(value)=>new Date(`${value}T00:00:00`).toLocaleDateString(),status:(value)=><StatusPill value={capitalize(value)}/>,payments:(payments,row)=>payments?.length?<div className="receipt-links">{payments.map((payment)=><button className="text-button" key={payment.id} onClick={()=>setReceipt({invoice:row,payment})}>Receipt {payment.reference||`#${payment.id}`}</button>)}</div>:<span className="muted">No payments yet</span>}} empty="No fee invoices have been issued to your account." guidance="Payments and receipts will appear here once your college issues an invoice."/></section>
    {receipt&&<ReceiptDialog invoice={receipt.invoice} payment={receipt.payment} onClose={()=>setReceipt(null)}/>}
  </>;
}

function ReceiptDialog({ invoice, payment, onClose }) {
  const receiptNumber = payment.reference || `RCPT-${payment.id}`;
  return <div className="receipt-backdrop" role="presentation" onClick={(event)=>event.target===event.currentTarget&&onClose()}>
    <section className="receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
      <div className="receipt-print">
        <div className="receipt-brand"><GraduationCap size={22}/><span>SLNora</span></div>
        <div className="eyebrow">PAYMENT RECEIPT</div>
        <h2 id="receipt-title">Fee payment received</h2>
        <p className="receipt-reference">Receipt {receiptNumber}</p>
        <dl className="receipt-details">
          <div><dt>Student</dt><dd>{invoice.studentName}</dd></div>
          <div><dt>Student ID</dt><dd>{invoice.studentNo}</dd></div>
          <div><dt>Academic term</dt><dd>{invoice.term}</dd></div>
          <div><dt>Payment date</dt><dd>{new Date(payment.paidAt).toLocaleString()}</dd></div>
          <div><dt>Invoice total</dt><dd>{money(invoice.amountDue,invoice.currency)}</dd></div>
          <div><dt>Amount received</dt><dd>{money(payment.amount,invoice.currency)}</dd></div>
          {payment.reference&&<div><dt>Payment reference</dt><dd>{payment.reference}</dd></div>}
        </dl>
        <p className="receipt-note">This receipt confirms a payment recorded by your college.</p>
      </div>
      <div className="receipt-actions"><button className="button button-secondary" onClick={onClose}>Close</button><button className="button button-primary" onClick={()=>window.print()}><Printer size={15}/> Print / Save as PDF</button></div>
    </section>
  </div>;
}

function StudentMaterials({ data }) {
  return <section className="panel"><PanelHeading title="Study materials" description="Resources shared by your course faculty."/>
    {data.length?<div className="resource-grid">{data.map((item)=><article className="resource-card" key={item.id}><span className="resource-icon"><BookOpen size={19}/></span><span className="resource-course">{item.code} · {item.section}</span><h3>{item.title}</h3><p>Shared by {item.faculty}</p><a href={item.url} target="_blank" rel="noreferrer" className="button button-quiet button-small">Open resource ↗</a></article>)}</div>:<EmptyState title="No study materials yet" text="Resources shared by your faculty will appear here."/>}
  </section>;
}

function FormPanel({ title, description, fields, onSubmit, onRefresh, submit, compact = false }) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const [result,setResult]=useState(null);
  async function handleSubmit(event) {
    event.preventDefault();setBusy(true);setError('');setSuccess('');setResult(null);
    const form=event.currentTarget;
    const values=Object.fromEntries(new FormData(form).entries());
    try {
      const response=await onSubmit(values);
      setResult(response);
      if(response?.temporaryPassword){setSuccess('Account created. Copy this temporary password now; it will not be shown again.');}
      else setSuccess('Saved successfully.');
      form.reset();
      onRefresh?.('Changes saved');
    } catch(reason){setError(reason.message);}
    finally{setBusy(false);}
  }
  return <section className={`panel form-panel ${compact?'compact':''}`}><div className="panel-heading"><div><h2>{title}</h2><p>{description}</p></div><span className="form-plus"><Plus size={16}/></span></div>
    <form className="form-stack" onSubmit={handleSubmit}>{fields.map((field)=><Field key={field.name} field={field}/>)}
      {error&&<div className="alert alert-error compact-alert" role="alert">{error}</div>}
      {success&&<div className="alert alert-success compact-alert" role="status">{success}{result?.temporaryPassword&&<div className="password-reveal"><code>{result.temporaryPassword}</code></div>}</div>}
      <button className="button button-primary button-full" disabled={busy}>{busy?'Saving…':submit}<span aria-hidden="true">→</span></button>
    </form>
  </section>;
}

function Field({ field }) {
  const {name,label,type='text',options=[],...props}=field;
  const labelText = <>{label}{field.required&&<span className="required-mark"> *</span>}</>;
  return <label className="field-label">{labelText}
    {type==='select'?<select name={name} defaultValue="" required={field.required}><option value="" disabled>Select…</option>{options.map(([value,text])=><option value={value} key={value}>{text}</option>)}</select>:
      type==='textarea'?<textarea name={name} rows="4" required={field.required} placeholder={field.placeholder}/>:
        <input name={name} type={type} required={field.required} defaultValue={field.defaultValue} min={field.min} max={field.max} step={field.step} placeholder={field.placeholder} autoComplete={field.type==='email'?'email':'off'}/>}
  </label>;
}

function saveCsv(name, csv) {
  const url = URL.createObjectURL(new Blob([ '\uFEFF', csv ], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function DataTable({ rows, columns, formatters = {}, empty, guidance, detail }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(null);
  const [page, setPage] = useState(1);
  const scroller = useRef(null);
  const matches = useMemo(() => matchingRows(rows, columns, query, sort), [rows, columns, query, sort]);
  const pages = Math.max(1, Math.ceil(matches.length / 10));
  const current = Math.min(page, pages);
  const start = (current - 1) * 10;
  const visible = matches.slice(start, start + 10);
  const [wide, setWide] = useState(false);
  const hasRows = matches.length > 0;
  useEffect(() => {
    const region = scroller.current;
    if (!region) return;
    const observer = new ResizeObserver(() => setWide(region.scrollWidth > region.clientWidth));
    observer.observe(region);
    observer.observe(region.querySelector('table'));
    return () => observer.disconnect();
  }, [hasRows]);
  function search(value) {
    setQuery(value);
    setPage(1);
    scroller.current?.scrollTo(0, 0);
  }
  function order(key) {
    setSort({ key, direction: sort?.key === key ? -sort.direction : 1 });
    setPage(1);
  }
  if (!rows.length) return <EmptyState title={empty || 'No records found'}
    text={guidance || (location.pathname.startsWith('/admin/') ? 'Use the form on this page to add the first record.' : 'Check your course selection or contact your college if something is missing.')} />;
  return <div className="data-grid">
    <div className="grid-tools">
      <input type="search" aria-label="Search all rows" placeholder="Search all rows" value={query}
        onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
        onChange={e => search(e.target.value)} />
      <button type="button" className="button button-secondary button-small" disabled={!matches.length}
        onClick={() => saveCsv('SLNora-' + location.pathname.split('/').pop() + '.csv', tableCsv(matches, columns))}>
        Export CSV ({matches.length})
      </button>
    </div>
    {!matches.length ? <div className="empty-state" role="status">
      <strong>No matching rows</strong>
      <button type="button" className="text-button" onClick={() => search('')}>Clear search</button>
    </div> : <>
      {wide && <div className="scroll-hint">Scroll sideways for more columns <span aria-hidden="true">↔</span></div>}
      <div ref={scroller} className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable table">
        <table>
          <thead><tr>{columns.map(([key, label]) => <th key={key}
            aria-sort={sort?.key === key ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}>
            <button type="button" onClick={() => order(key)}>{label}
              <span aria-hidden="true">{sort?.key !== key ? '↕' : sort.direction === 1 ? '↑' : '↓'}</span>
            </button>
          </th>)}</tr></thead>
          <tbody>{visible.map((row,index) => <Fragment key={row.id ?? start + index}>
            <tr>{columns.map(([key]) => <td key={key}>{formatters[key]
              ? formatters[key](row[key],row) : cellText(row,key) || '—'}</td>)}</tr>
            {detail?.(row)}
          </Fragment>)}</tbody>
        </table>
      </div>
      <div className="roster-pagination">
        <span aria-live="polite">{start + 1}–{start + visible.length} of {matches.length}</span>
        {pages > 1 && <div>
          <button className="button button-secondary button-small" type="button" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button>
          <button className="button button-secondary button-small" type="button" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button>
        </div>}
      </div>
    </>}
  </div>;
}


function PanelHeading({ title, description, action }) {
  return <div className="panel-heading"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div>{action}</div>;
}

function StatCard({ label, value, note, icon:Icon, tone='blue', onClick }) {
  return <article className={`stat-card ${onClick?'clickable':''}`} onClick={onClick} onKeyDown={(e)=>e.key==='Enter'&&onClick?.()} role={onClick?'button':undefined} tabIndex={onClick?0:undefined}><span className={`stat-icon ${tone}`}><Icon size={18}/></span><span className="stat-label">{label}</span><strong className="stat-value">{value}</strong><span className="stat-note">{note}</span></article>;
}

function StatusPill({ value }) {
  const normalized=String(value).toLowerCase();
  const tone=['active','paid','on track','everyone'].includes(normalized)?'positive':['shortage','unpaid','inactive'].includes(normalized)?'negative':['partial','students','faculty','department'].includes(normalized)?'warning':'neutral';
  return <span className={`status-pill ${tone}`}>{value}</span>;
}

function EmptyState({ title, text }) {
  return <div className="empty-state"><span className="empty-icon"><Search size={19}/></span><strong>{title}</strong><p>{text}</p></div>;
}

function ReadFailure({ error, retry }) {
  return <div className="alert alert-error" role="alert">
    <span>{error}</span><button type="button" className="text-button" onClick={retry}>Try again</button>
  </div>;
}

function Loading() {
  return <div className="loading-state" role="status" aria-label="Loading records">
    <span>Loading records…</span><i/><i/><i/><i/>
  </div>;
}

function initials(s='') { return s.trim().split(/\s+/).slice(0,2).map((part)=>part[0]||'').join('').toUpperCase()||'U'; }
function capitalize(value='') { return String(value).replaceAll('_',' ').replace(/\b\w/g,(char)=>char.toUpperCase()); }
function money(value,currency='INR') { return new Intl.NumberFormat(undefined,{style:'currency',currency:currency||'INR',maximumFractionDigits:2}).format(Number(value)||0); }
function pageTitle(page,role) {
  const labels={overview:role==='student'?'Welcome back':role==='faculty'?'Good morning':'Campus overview',colleges:'Colleges & campuses',students:'Student records',departments:'Academic departments',courses:'Course catalog',users:'People & accounts',timetable:'Timetable',offerings:'Course sections',fees:role==='student'?'My fees':'Fees & examinations',announcements:'Campus announcements',attendance:role==='student'?'Attendance overview':'Daily attendance',marks:'Assessments & marks',materials:'Study materials','at-risk':'At-risk students',analytics:'Student analytics',exams:'Exam schedule',grades:role==='student'?'Course marks & GPA':'Grades & GPA','service-registration':'Student Service Registration',assistant:'Student records assistant'};
  return labels[page]||'Campus workspace';
}
function pageSubtitle(page,role) {
  const content={
    admin:{timetable:'Manage weekly classes and teaching assignments.',overview:'A clear view of your academic community.',colleges:'Create colleges and campuses, then assign college admins.',students:'Browse student records by class and college, including imported CSV fields.',departments:'Organize the departments that power your campus.',courses:'Build and maintain the academic course catalog.',users:'Manage college admins, faculty, student accounts, and CSV imports.',offerings:'Connect courses, terms, faculty, and students.',fees:'Manage fee structures and published exam schedules.',announcements:'Share important updates with your campus community.','service-registration':'Set the academic year for the ₹100 annual service registration and review requests.',assistant:'Look up students in your authorized scope. Contact and address data stay inside this application.'},
    faculty:{overview:'Your courses, students, and teaching tools.',students:'Browse students across colleges and inspect their imported CSV fields.',assistant:'Search your assigned students. Contact and address data stay inside this application.',attendance:'Record date-wise attendance for your assigned section.',marks:'Manage assessments and record student scores.',materials:'Share helpful learning resources with students.','at-risk':'Review attendance and marks for the selected section.',analytics:'Understand attendance and assessment trends.'},
    student:{overview:'A little progress each day adds up.',attendance:'Track each class record, subject attendance, and shortages.',exams:'Know what’s coming and plan your study time.',grades:'Review assessment marks and academic progress for each course.',fees:'See your invoices, payment history, balances, and printable receipts.','service-registration':'Submit your annual service registration request and view its payment status.',materials:'Find resources shared by your course faculty.',announcements:'The latest updates from your campus.'}
  };
  return content[role]?.[page]||'Your academic workspace, all in one place.';
}

export default App;
