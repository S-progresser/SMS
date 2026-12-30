import test from 'node:test';
import assert from 'node:assert/strict';
import { allPages, matchingRows, tableCsv, csvCell } from '../../client/src/table.js';

test('matches, numeric order and CSV include records beyond both page boundaries', async () => {
  const columns = [['id','ID'],['name','Name']];
  const rows = Array.from({length:213}, (_,id) => ({id,name:id%2 ? 'Other' : 'Match'}));
  const result = await allPages(async page => ({
    total:rows.length, page, data:rows.slice(100*(page-1),100*page)
  }));
  const matches = matchingRows(result.data, columns, 'MATCH', { key:'id', direction:-1 });
  assert.equal(matches.length, 107);
  assert.equal(matches[0].id, 212);
  assert.equal(matches.at(-1).id, 0);
  assert.equal(tableCsv(matches, columns).split('\r\n').length,108);
  assert.equal(matchingRows(result.data,columns,'212')[0].id,212);
  await assert.rejects(allPages(async page => ({page, total:2, data:[{id:1}]})), /Retry/);
});

test('CSV guards formulas in values and imported headers and quotes delimiters', () => {
  for (const v of ['=1','  +1','-1','@A','\t1','\r1','\n1','\u200b=1','＝1']) {
    assert.equal(csvCell(v), '"' + "'" + v + '"');
  }
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(tableCsv([{x:'=1'}],[['x','+title']]), '"\'+title"\r\n"\'=1"');
});

test('decimal database amounts sort by value without changing their currency', () => {
  const rows = [{ amount:'2.35', currency:'USD' }, { amount:'2.5', currency:'INR' }];
  const sorted = matchingRows(rows, [['amount','Amount']], '', { key:'amount', direction:1 });
  assert.equal(sorted[0].currency, 'USD');
});
