import Papa from 'papaparse';

export function enrollmentIds(csv) {
  const result = Papa.parse(csv,{header:true, delimiter:',', skipEmptyLines:'greedy'});
  const ids = result.data.map(row => row.studentId?.trim());
  if (result.errors.length || !ids.length || ids.length>500 ||
      ids.some(id=>!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id)<1)) {
    throw new Error('Use a studentId column with 1–500 positive account IDs.');
  }
  return [...new Set(ids.map(Number))];
}

export function indiaDate(now=new Date()) {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(now);
}
