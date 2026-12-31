// Explicitly opt in with an isolated direct Neon test URL. No fallback to DATABASE_URL.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const url = new URL(process.env.TIMETABLE_TEST_URL);
assert.equal(url.host, process.env.TIMETABLE_TEST_HOST);
assert.match(url.host,/^ep-[a-z0-9-]+\.c-\d+\.[a-z0-9-]+\.aws\.neon\.tech$/);
assert(!url.host.includes('-pooler'));
const schema = 'tt_test_' + randomBytes(10).toString('hex');
url.searchParams.set('options','-c search_path=' + schema);
process.env.DATABASE_URL = url.href;
process.env.JWT_SECRET = randomBytes(40).toString('hex');
process.env.CLIENT_ORIGIN = '';
const { pool } = await import('./src/db/pool.js');
const { default:app } = await import('./src/app.js');
const db = new pg.Client({connectionString:url.href});
const sql = (text,values) => db.query(text,values);
const file = name => readFile(new URL('./src/db/'+name+'.sql',import.meta.url),'utf8');
const password = randomBytes(24).toString('hex');
let server;
await db.connect();
try {
  assert.equal((await sql('SHOW search_path')).rows[0].search_path,schema);
  await sql('CREATE SCHEMA '+schema);
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name,schema);
  await sql(await file('schema'));
  await sql(`INSERT INTO colleges(id,code,name) VALUES(11,'N','North College'),(12,'S','South College');
    INSERT INTO departments(id,college_id,code,name) VALUES(21,11,'CS','Computer Science'),(22,12,'MA','Math');
    INSERT INTO academic_terms(id,college_id,name,starts_on,ends_on)
      VALUES(31,11,'Spring',current_date-60,current_date+90),(32,12,'Spring',current_date-60,current_date+90);
    INSERT INTO courses(id,department_id,code,title,credits,semester) VALUES
      (41,21,'CS101','Algorithms',4,1),(42,21,'CS102','Database Systems',4,1),(43,22,'MA101','Calculus',4,1);`);
  const people = ['admin','faculty','student','faculty','student','admin','faculty'];
  const names = ['Riya Das','Arjun Mehta','Aanya Rao','Leena Shah','Dev Kumar','Jay Rao','Meera Singh'];
  const credentials = i => ({email:'test'+i+'@example.invalid',password});
  const hash = await bcrypt.hash(password, 10);
  for (const [i,role] of people.entries()) {
    await sql('INSERT INTO users(id,college_id,role,full_name,email,password_hash) VALUES($1,$2,$3,$4,$5,$6)',
      [101+i,i===6?12:11,role,names[i],credentials(i).email,hash]);
  }
  await sql(`INSERT INTO student_profiles(user_id,student_no) VALUES(103,'S1'),(105,'S2');
    INSERT INTO faculty_profiles(user_id,employee_no) VALUES(102,'F1'),(104,'F2'),(107,'F3');
    INSERT INTO course_offerings(id,course_id,term_id,section,faculty_id) VALUES
      (51,41,31,'A',102),(52,42,31,'B',104),(53,43,32,'C',107);
    INSERT INTO offering_students VALUES(51,103);`);
  const migration = await file('timetable');
  await sql(migration);
  assert.equal((await sql('SELECT count(*)::int AS n FROM timetable_memberships')).rows[0].n,1);
  assert.deepEqual((await sql("SELECT tt_today('2026-12-30 18:29:59+00')::text AS a,tt_today('2026-12-30 18:30+00')::text AS b")).rows[0],
    {a:'2026-12-30',b:'2026-12-31'});
  const {today,tomorrow,last,dow} = (await sql(`SELECT tt_today()::text AS today,(tt_today()+1)::text AS tomorrow,
    (tt_today()+50)::text AS last,extract(isodow FROM tt_today())::int AS dow`)).rows[0];
  server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const root = 'http://127.0.0.1:'+server.address().port;
  const tokens = [];
  async function call(i,path,body,method=body?'POST':'GET',status=200) {
    const res = await fetch(root+'/api/'+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+tokens[i]},body:JSON.stringify(body)});
    const result = await res.json();
    if (status) assert.equal(res.status,status,path+' '+JSON.stringify(result.error));
    return status ? result : res.status;
  }
  for (let i=0;i<people.length;i++) tokens.push((await call(i,'auth/login',credentials(i))).token);
  const base='admin/timetable/slots';
  const save = (body,status=200) => call(0,base,body,'POST',status);
  const enroll = (studentIds,status=200) => call(0,'admin/offerings/52/students',{studentIds},'POST',status);
  const assignment = (body,status=200) => call(0,'admin/offerings/52/schedule',body,'PATCH',status);
  const slot = {offeringId:51,weekday:dow,first:tomorrow,last,starts:'09:00',ends:'10:00',room:'Hall 204'};
  const other = {...slot,offeringId:52,room:'Studio 8'};
  await call(1,base,slot,'POST',403);
  await call(0,base+'?collegeId=12&offeringId=53',undefined,'GET',403);
  await call(0,base+'?offeringId=53',undefined,'GET',404);
  await call(2,'faculty/timetable/today',undefined,'GET',403);
  const imported = await call(0,'admin/users/import',{startRow:2,totalRows:1,rows:[
    {name:'Test Import',email:'csv@example.invalid',studentNo:'CSV-01',grade:'2'}]},'POST',201);
  assert.equal(imported.created.length,1);
  const extra = await call(0,'admin/offerings',{courseId:42,termId:31,section:'D',facultyId:104},'POST',201);
  // Hold the college lock until both real HTTP writes are waiting on distinct backend PIDs.
  await sql('BEGIN');
  await sql('SELECT tt_lock(11)');
  const pending = [0,5].map((actor,i)=>call(actor,base,i?{...other,room:'  hall   204 '}:slot,'POST',0));
  try {
    let waiting=0;
    for(let n=0;n<25 && waiting<2;n++) {
      waiting=(await sql(`SELECT count(distinct pid)::int AS n FROM pg_locks
        WHERE locktype='advisory' AND NOT granted AND objid=4294967285 AND classid=4294967295`)).rows[0].n;
    }
    assert.ok(waiting>=2,'Two distinct lock waiters required');
  } finally { await sql('ROLLBACK'); }
  assert.deepEqual((await Promise.all(pending)).sort(),[200,409]);
  console.log('Two admin connections, one commit and one 409');
  const winner=(await sql('SELECT * FROM timetable_slots')).rows[0];
  if (Number(winner.offering_id)===52) {
    await call(0,base+'/'+winner.slot_id,{revision:1},'DELETE');
    await save(slot);
  }
  await save({...other,room:'hall  204'},409);
  await save({...slot,room:'Other'},409);
  await save(other);
  await enroll([103],409);
  await enroll([105,103],409);
  assert.equal((await sql('SELECT count(*)::int AS n FROM offering_students WHERE offering_id=52')).rows[0].n,0);
  await assignment({previousFacultyId:104,facultyId:102},409);
  await enroll([105]);
  await enroll([105]);
  await save({...slot,starts:'10:00',ends:'11:00'});
  assert.equal((await sql("SELECT tt_occurs(date '2026-12-29',date '2027-01-01',1) AS hits")).rows[0].hits,false);
  // Simulate earlier creation only inside this disposable schema, then restore the real clock.
  const clock = migration.match(/CREATE FUNCTION tt_today[\s\S]*?\$\$;/)[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
  await sql(clock.replace('DEFAULT clock_timestamp()', "DEFAULT clock_timestamp()-interval '8 days'"));
  const first = (await sql('select tt_today()::text AS first')).rows[0].first;
  const past=await save({...slot,first,starts:'13:00',ends:'14:00',room:'Lab 3'});
  const second=await save({...slot,first,starts:'14:00',ends:'15:00',room:'Library'});
  await sql(clock);
  const edit={...slot,starts:'13:00',ends:'14:00',room:'Lab 4',revision:1};
  await call(0,base+'/'+past.id,edit,'PATCH');
  await call(0,base+'/'+past.id,edit,'PATCH',409);
  await call(0,base+'/'+second.id,{revision:1},'DELETE');
  const history=await call(0,base+'?offeringId=51');
  assert(history.data.some(r=>r.room==='Lab 4' && r.first===tomorrow));
  for(const room of ['Lab 3','Library']) assert(history.data.some(r=>r.room===room && r.last===today && r.first===first));
  for(const [i,role] of [[1,'faculty'],[2,'student']]) {
    const day=await call(i,role+'/timetable/today');
    assert.equal(day.date,today);
    assert.deepEqual(day.data.map(v=>v.room),['Lab 3','Library']);
  }
  assert.equal((await call(4,'student/timetable/today')).data.length,0);
  console.log('Roles, CSV, enrollment, clashes, edit, delete, history and today passed');
  await save({...slot,offeringId:53},400);
  await save({...slot,first:tomorrow,last:tomorrow},400);
  // A new section may either admit the student or save the conflicting meeting, never both.
  const extraId = extra.offering.id;
  const newSlot = {...other,offeringId:extraId,starts:'10:00',ends:'11:00'};
  const enrollRace = await Promise.all([
    call(5,'admin/offerings/'+extraId+'/students',{studentIds:[103]},'POST',0),
    save(newSlot,0)
  ]);
  assert.deepEqual(enrollRace.sort(),[200,409]);
  const reassignRace = await Promise.all([
    call(5,'admin/offerings/'+extraId+'/schedule',{previousFacultyId:104,facultyId:102},'PATCH',0),
    save({...newSlot,room:'Annex',starts:'13:00',ends:'14:00'},0)
  ]);
  assert.deepEqual(reassignRace.sort(),[200,409]);
  console.log('Concurrent enrollment and reassignment checks passed');
  const latest=(await call(0,base+'?offeringId=52')).data.find(r=>r.editable);
  await call(0,base+'/'+latest.id,{revision:latest.revision},'DELETE');
  await assignment({previousFacultyId:104,facultyId:102});
  await save({...other,starts:'16:00',ends:'17:00'});
  await assignment({previousFacultyId:102,facultyId:104});
  const replacement=(await call(0,base+'?offeringId=52')).data.find(r=>r.room==='Studio 8');
  assert.equal(replacement.teacher,'Leena Shah');
  assert.equal(replacement.revision,2);
  const retireAndEdit=await Promise.all([
    call(0,'admin/offerings/52/schedule',{previousFacultyId:104,retire:true},'PATCH',0),
    call(5,base+'/'+replacement.id,{...other,starts:'16:00',ends:'17:00',revision:2,room:'Lab 42'},'PATCH',0)
  ]);
  assert.equal(retireAndEdit[0],200);
  assert.ok([200,409].includes(retireAndEdit[1]));
  await enroll([103],409);
  assert.equal((await call(0,base+'?offeringId=52')).data.length,0);
  await sql('DELETE FROM offering_students WHERE offering_id=51 AND student_id=103');
  assert.equal((await call(2,'student/timetable/today')).data.length,2);
  await assert.rejects(sql('DELETE FROM timetable_slots'),/History cannot/);
  await assert.rejects(sql('DELETE FROM timetable_memberships'),/through the roster/);
  console.log('Reassignment, retirement versus edit, withdrawal and history guards passed');
} finally {
  server?.close();
  await pool.end();
  await sql('ROLLBACK');
  await sql('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
  await db.end();
  console.log('Removed isolated test schema');
}
