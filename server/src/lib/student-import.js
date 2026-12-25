import { z } from 'zod';

export const MAX_STUDENT_IMPORT_ROWS = 20_000;
export const MAX_STUDENT_IMPORT_BATCH_ROWS = 200;

export const studentImportBatchSchema = z.object({
  rows: z.array(z.record(z.string(), z.string().nullable())).min(1).max(MAX_STUDENT_IMPORT_BATCH_ROWS),
  startRow: z.coerce.number().int().min(2).max(MAX_STUDENT_IMPORT_ROWS + 1),
  totalRows: z.coerce.number().int().min(1).max(MAX_STUDENT_IMPORT_ROWS),
  collegeId: z.coerce.number().int().positive().optional()
}).superRefine(({ rows, startRow, totalRows }, ctx) => {
  if (startRow + rows.length - 1 > totalRows + 1) {
    ctx.addIssue({ code: 'custom', path: ['rows'], message: 'Import batch exceeds the declared CSV row count' });
  }
});

const studentAliases = {
  email: new Set(['email', 'emailaddress', 'emailid', 'studentemail']),
  name: new Set(['name', 'fullname', 'studentname', 'pupilname']),
  studentNo: new Set([
    'studentno', 'studentnumber', 'studentid', 'admissionnumber', 'admissionno',
    'rollno', 'rollnumber', 'registrationnumber', 'regno'
  ]),
  grade: new Set(['class', 'classgrade', 'classname', 'grade', 'gradeclass', 'gradelevel', 'standard', 'schoolclass', 'std', 'yeargroup']),
  firstName: new Set(['firstname', 'givenname']),
  lastName: new Set(['lastname', 'surname', 'familyname'])
};

const knownHeaders = new Set(Object.values(studentAliases).flatMap((aliases) => [...aliases]));

function normalizeHeader(value) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function fieldValue(entries, aliases) {
  return entries.find(([header]) => aliases.has(header))?.[1]?.trim() || '';
}

export function parseGradeLevel(value) {
  const text = value.trim();
  if (!text) return null;
  const match = /^(?:(?:class|grade|standard|std)\s*)?(1[0-2]|[1-9])(?:st|nd|rd|th)?(?:\s*[-/]?\s*[a-z])?$/i.exec(text);
  if (!match) throw new Error('Class/grade must be a value from 1 to 12');
  return Number(match[1]);
}

export function mapStudentCsvRow(row) {
  const entries = Object.entries(row).map(([header, value]) => [normalizeHeader(header), value ?? '']);
  const explicitName = fieldValue(entries, studentAliases.name);
  const firstName = fieldValue(entries, studentAliases.firstName);
  const lastName = fieldValue(entries, studentAliases.lastName);
  const name = explicitName || [firstName, lastName].filter(Boolean).join(' ');
  const originalEntries = Object.entries(row);
  const additionalData = Object.fromEntries(originalEntries
    .filter(([header]) => !knownHeaders.has(normalizeHeader(header)))
    .map(([header, value]) => [header.trim(), value?.trim() || null]));

  return {
    email: fieldValue(entries, studentAliases.email),
    name,
    studentNo: fieldValue(entries, studentAliases.studentNo),
    gradeLevel: parseGradeLevel(fieldValue(entries, studentAliases.grade)),
    additionalData
  };
}
