import { useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { enrollmentIds } from './schedule.js';

const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const caveat = 'Weekly schedule only. Holidays and cancelled classes are not reflected.';

export function Today({ schedule }) {
  if (!schedule) return null;
  return <section className="panel timetable">
    <div className="panel-heading"><div><h2>Today’s classes</h2><p>{schedule.date} · India Standard Time</p></div><CalendarDays size={22}/></div>
    {schedule.data.length ? schedule.data.map(row => <Meeting key={row.id} row={row}/>) : <p>No classes scheduled today.</p>}
    <p className="tt-note">{caveat}</p>
  </section>;
}

function Meeting({row, children}) {
  return <article className="tt-row">
    <div className="tt-time">{children && <strong>{days[row.weekday-1]}</strong>}{row.starts} – {row.ends}</div>
    <div><strong>{row.code} · {row.title} · {row.section}</strong><p>{row.teacher} · {row.room}</p>
      {children && <p>{row.first} to {row.last}</p>}
    </div>
    {children}
  </article>;
}

export function Timetable({ data, token, request, readOnly }) {
  const [college,setCollege] = useState(data.colleges.length===1 ? String(data.colleges[0].id) : '');
  const options = data.offerings.filter(o => String(o.collegeId)===college);
  const [selected,setSelected] = useState('');
  const oid = selected || options[0]?.id;
  const [schedule,setSchedule] = useState(null);
  const [edit,setEdit] = useState(null);
  const [confirm,setConfirm] = useState(null);
  const [refresh,setRefresh] = useState(0);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const path = '/admin/timetable/slots';
  const scope = '?collegeId=' + college;
  useEffect(() => {
    let active=true;
    setSchedule(null); setEdit(null); setConfirm(null); setError('');
    if (oid) request(path + scope + '&offeringId=' + oid,{token}).then(value => {
      if (active) setSchedule(value);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active=false; };
  },[oid,scope,token,refresh,request]);
  async function save(endpoint,method,body,message) {
    setBusy(true); setError(''); setNotice('');
    try {
      await request(endpoint + scope,{token,method,body});
      setNotice(message); setRefresh(v=>v+1);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); setConfirm(null); }
  }
  function submit(e) {
    e.preventDefault();
    const values=Object.fromEntries(new FormData(e.target));
    save(edit.id ? path+'/'+edit.id : path,edit.id?'PATCH':'POST',
      {...values,offeringId:oid,revision:edit.revision},'Schedule saved.');
  }
  function changeSection(body) {
    save('/admin/offerings/'+oid+'/schedule','PATCH',{...body,previousFacultyId:schedule.facultyId},'Section updated. Timetable changes start tomorrow.');
  }
  const rows = schedule?.data || [];
  const current = rows.filter(r => r.editable);
  const past = rows.filter(r => !r.editable);
  const min = edit?.id ? schedule?.tomorrow : schedule?.today;
  const first = [min,schedule?.first,edit?.first].sort().filter(Boolean).at(-1);
  return <section className="panel timetable">
    <div className="tt-actions">
      <label>College<select disabled={busy} value={college} onChange={e=>{setCollege(e.target.value);setSelected('');setNotice('');}}>
        <option value="">Select college</option>{data.colleges.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      <label>Course section<select disabled={!options.length||busy} value={oid || ''} onChange={e=>{setSelected(e.target.value);setNotice('');}}>
        {!options.length && <option>No sections</option>}
        {options.map(o=><option key={o.id} value={o.id}>{o.code} · {o.section} · {o.term}</option>)}
      </select></label>
    </div>
    {error && <div role="alert" className="alert alert-error">{error} <button className="text-button" onClick={()=>setRefresh(v=>v+1)}>Refresh</button></div>}
    {notice && <p role="status">{notice}</p>}
    {oid && !schedule && !error && <p role="status">Loading timetable…</p>}
    {schedule && <>
      <div className="panel-heading"><div><h2>Weekly timetable</h2><p>{schedule.first} to {schedule.last} · India Standard Time</p></div>
        {!readOnly && !schedule.retired && <button className="button button-primary" disabled={busy} onClick={()=>{setEdit({});setConfirm(null);}}>Add slot</button>}
      </div>
      {schedule.retired && <p>This section is retired.</p>}
      {edit && <form className="tt-editor" key={edit.id||'new'} onSubmit={submit}>
        <label>Weekday<select name="weekday" defaultValue={edit.weekday}>{days.map((d,i)=><option key={d} value={i+1}>{d}</option>)}</select></label>
        <label>Room<input name="room" required maxLength={100} defaultValue={edit.room}/></label>
        <label>Start time<input name="starts" type="time" required defaultValue={edit.starts}/></label>
        <label>End time<input name="ends" type="time" required defaultValue={edit.ends}/></label>
        <label>From<input name="first" type="date" min={min} max={schedule.last} required defaultValue={first}/></label>
        <label>Through<input name="last" type="date" min={min} max={schedule.last} required defaultValue={edit.last||schedule.last}/></label>
        <div className="tt-actions"><button disabled={busy} className="button button-primary">Save slot</button>
          <button type="button" className="button button-secondary" onClick={()=>setEdit(null)}>Cancel</button></div>
      </form>}
      {!current.length && <p>No editable slots scheduled.</p>}
      {current.map(row=><Meeting key={row.id} row={row}><div className="tt-actions">
        {!readOnly && <><button disabled={busy} className="button button-secondary" onClick={()=>{setEdit(row);setConfirm(null);}}>Edit</button>
          <button disabled={busy} className="text-button" onClick={()=>{setConfirm(row);setEdit(null);}}>Delete</button></>}
      </div></Meeting>)}
      <p className="tt-note">Edits, removals, roster and teacher changes affect the timetable from tomorrow. Today’s existing classes stay unchanged. Academic access changes immediately. {caveat}</p>
      {!!past.length && <details><summary>Fixed and earlier versions ({past.length})</summary>
        {past.map(row=><Meeting key={row.id+row.revision} row={row}><span>Read only</span></Meeting>)}</details>}
      {!readOnly && !schedule.retired && <form className="tt-actions tt-assignment" onSubmit={e=>{
        e.preventDefault(); changeSection({facultyId:e.target.elements.faculty.value});
      }}>
        <label>Assigned faculty<select name="faculty" defaultValue={schedule.facultyId} required>
          {schedule.faculty.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>
        <button disabled={busy} className="button button-secondary">Update faculty</button>
        <button type="button" disabled={busy} className="text-button" onClick={()=>setConfirm({retire:true})}>Retire section</button>
      </form>}
      {confirm && <div className="tt-actions" role="alert">
        <strong>{confirm.retire?'Retire this section and end all future slots?':'End future classes in '+confirm.room+'?'}</strong>
        <button disabled={busy} className="button button-primary" onClick={()=>confirm.retire ? changeSection({retire:true}) :
          save(path+'/'+confirm.id,'DELETE',{revision:confirm.revision},'Future slot removed.')}>Confirm</button>
        <button className="text-button" onClick={()=>setConfirm(null)}>Cancel</button>
      </div>}
    </>}
  </section>;
}

// CSV enrollment is one atomic batch of existing account IDs, unlike People account creation.
export function EnrollmentCsv({ onIds, onError }) {
  return <label>Load student account IDs from CSV (studentId column, up to 500)
    <input type="file" accept=".csv,text/csv" onChange={async e=>{
      const file=e.target.files[0];
      if (!file) return;
      onIds(''); onError('');
      try {
        onIds(enrollmentIds(await file.text()).join(', '));
      } catch (error) { onError(error.message); }
    }}/>
  </label>;
}
