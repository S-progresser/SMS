export function attendanceLabel(row) {
  if (!row?.hasData) return 'No data';
  if (row.warning && row.percentage === 75) return '<75%';
  return row.percentage.toFixed(1) + '%';
}

// Apply the page window only after matching and ordering the full result set.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function cellText(row, key) {
  if ((key === 'attendancePercentage' || key === 'percentage') && row.calculator) return attendanceLabel(row);
  const value = row[key];
  if (key === 'isActive') return value ? 'Active' : 'Inactive';
  if (key === 'payments') return value?.map(p => p.reference || '#' + p.id).join(', ') || '';
  if (key === 'status') return String(value ?? '').replaceAll('_', ' ');
  return String(value ?? '');
}

export function matchingRows(rows, columns, query, sort) {
  const term = query.trim().toLowerCase();
  const matches = term ? rows.filter(row => columns.some(([key]) =>
    cellText(row, key).toLowerCase().includes(term))) : rows;
  if (!sort) return matches;
  const { key, direction } = sort;
  return [...matches].sort((a, b) => {
    // At-risk cells include counts and labels. Order by the underlying ratios.
    if (key === 'scoreLabel' || key === 'attendance') {
      const ratio = row => key === 'scoreLabel'
        ? row.marks && row.marks.earned / row.marks.possible
        : row.classes ? row.present / row.classes : null;
      const left = ratio(a), right = ratio(b);
      if (left == null || right == null) return Number(left == null) - Number(right == null);
      return direction * (left - right);
    }
    const x = a[key], y = b[key];
    if (['amount','amountDue','score','paid','balance','percentage'].includes(key) && x !== '' && y !== ''
        && Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
      return direction * (Number(x) - Number(y));
    }
    const order = typeof x === 'number' && typeof y === 'number'
      ? x - y : collator.compare(cellText(a, key), cellText(b, key));
    return direction * order;
  });
}

// Quote every cell, including imported column names. Quoting alone does not
// prevent spreadsheet applications from interpreting a value as a formula.
export function csvCell(value) {
  const text = String(value ?? '');
  const dangerous = /^[\s\p{Cf}]*[=+\-@＝＋－＠\t\r\n]/u.test(text);
  return '"' + (dangerous ? "'" : '') + text.replaceAll('"', '""') + '"';
}

export function tableCsv(rows, columns) {
  const line = cells => cells.map(csvCell).join(',');
  return [line(columns.map(([, label]) => label)),
    ...rows.map(row => line(columns.map(([key]) => cellText(row, key))))].join('\r\n');
}

export async function allPages(fetchPage) {
  const first = await fetchPage(1);
  const data = [...first.data];
  for (let page = 2; data.length < first.total; page++) {
    const next = await fetchPage(page);
    if (!next.data.length || next.total !== first.total || Number(next.page) !== page) {
      throw new Error('The list changed while loading. Retry to refresh the records.');
    }
    data.push(...next.data);
  }
  if (data.length !== first.total || new Set(data.map(row => row.id)).size !== data.length) {
    throw new Error('The list changed while loading. Retry to refresh the records.');
  }
  return { ...first, data };
}
