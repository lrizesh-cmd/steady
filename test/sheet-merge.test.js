const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const merge = require('../sheet-merge.js');

function log(partial) {
  return {
    id: partial.id,
    timestamp: partial.timestamp,
    dateStr: partial.dateStr || '',
    category: partial.category || 'strength',
    actionId: partial.actionId || 'str_row',
    actionName: partial.actionName || '记录',
    isBodyweight: partial.isBodyweight === true,
    weightKg: partial.weightKg == null ? '' : partial.weightKg,
    reps: partial.reps == null ? '' : partial.reps,
    sets: partial.sets == null ? '' : partial.sets,
    durationMin: partial.durationMin == null ? '' : partial.durationMin,
    bodyWeightSnap: partial.bodyWeightSnap == null ? '' : partial.bodyWeightSnap,
    effort: partial.effort || '',
    dose: partial.dose || 0,
    note: partial.note || ''
  };
}

test('sheet rows overwrite the same id, new sheet ids are added, phone-only rows stay', () => {
  const phoneOnly = log({ id: 'phone', timestamp: 300, actionName: '手机独有', note: '只在手机' });
  const shared = log({ id: 'shared', timestamp: 200, actionName: '共享', note: '手机旧备注', dose: 0.5 });
  const sheetShared = log({ id: 'shared', timestamp: 200, actionName: '共享', note: '表格改过', dose: 1 });
  const sheetNew = log({ id: 'sheet', timestamp: 100, actionName: '表格新增', note: '助手追加', dose: 0.26 });

  const result = merge.mergeLogsById([phoneOnly, shared], [sheetShared, sheetNew]);

  assert.equal(result.added, 1);
  assert.equal(result.overwritten, 1);
  assert.deepEqual(result.logs.map(item => item.id), ['phone', 'shared', 'sheet']);
  assert.equal(result.logs[0], phoneOnly);
  assert.equal(result.logs[1].note, '表格改过');
  assert.equal(result.logs[1].dose, 1);
  assert.equal(result.logs[2].actionName, '表格新增');
});

test('an empty sheet does not drop phone logs', () => {
  const phoneOnly = log({ id: 'phone', timestamp: 5, note: '留下' });
  const result = merge.mergeLogsById([phoneOnly], []);
  assert.equal(result.added, 0);
  assert.equal(result.overwritten, 0);
  assert.deepEqual(result.logs, [phoneOnly]);
});

test('rows without an id are ignored', () => {
  const phoneOnly = log({ id: 'phone', timestamp: 5 });
  const result = merge.mergeLogsById([phoneOnly], [{ actionName: '无 id' }, { id: '', note: '空' }]);
  assert.deepEqual(result.logs, [phoneOnly]);
  assert.equal(result.added, 0);
});

test('identical sheet rows do not replace the phone object', () => {
  const shared = log({ id: 'shared', timestamp: 8, note: '一样', dose: 0.26, weightKg: 40, reps: 10, sets: 3 });
  const result = merge.mergeLogsById([shared], [{
    ...shared,
    isBodyweight: 'false',
    weightKg: '40',
    reps: '10',
    sets: '3',
    dose: '0.26'
  }]);
  assert.equal(result.overwritten, 0);
  assert.equal(result.logs[0], shared);
});

test('sheet booleans and blank numbers normalize the way the manual pull did', () => {
  const result = merge.mergeLogsById([], [{
    id: 'bw',
    timestamp: 9,
    isBodyweight: 'TRUE',
    weightKg: '',
    reps: null,
    sets: '3',
    dose: '',
    note: ''
  }]);
  assert.equal(result.logs[0].isBodyweight, true);
  assert.equal(result.logs[0].weightKg, '');
  assert.equal(result.logs[0].reps, '');
  assert.equal(result.logs[0].sets, 3);
  assert.equal(result.logs[0].dose, 0);
});

test('logs edited or deleted during the request are not overwritten by that response', () => {
  const before = [
    log({ id: 'edit', timestamp: 4, note: '旧' }),
    log({ id: 'gone', timestamp: 3, note: '将删除' }),
    log({ id: 'same', timestamp: 2, note: '不变' })
  ];
  const after = [
    log({ id: 'edit', timestamp: 4, note: '刚改' }),
    log({ id: 'same', timestamp: 2, note: '不变' }),
    log({ id: 'new-phone', timestamp: 5, note: '刚记' })
  ];
  const keep = merge.idsToKeepLocal(before, after);
  assert.deepEqual([...keep].sort(), ['edit', 'gone']);

  const result = merge.mergeLogsById(after, [
    log({ id: 'edit', timestamp: 4, note: '表格旧值' }),
    log({ id: 'gone', timestamp: 3, note: '不该复活' }),
    log({ id: 'same', timestamp: 2, note: '表格更新' }),
    log({ id: 'sheet-new', timestamp: 1, note: '表格新增' })
  ], keep);

  const byId = Object.fromEntries(result.logs.map(item => [item.id, item]));
  assert.equal(byId.edit.note, '刚改');
  assert.equal(byId.gone, undefined);
  assert.equal(byId.same.note, '表格更新');
  assert.equal(byId['new-phone'].note, '刚记');
  assert.equal(byId['sheet-new'].note, '表格新增');
});

test('duplicate sheet ids count as one add and the later row wins', () => {
  const result = merge.mergeLogsById([], [
    log({ id: 'dup', timestamp: 1, note: '先' }),
    log({ id: 'dup', timestamp: 1, note: '后' })
  ]);
  assert.equal(result.added, 1);
  assert.equal(result.logs.length, 1);
  assert.equal(result.logs[0].note, '后');
});

test('auto pull is skipped when there is no url, a pull is in flight, or the last pull was under a minute ago', () => {
  const cooldown = merge.SHEET_PULL_COOLDOWN_MS;
  assert.equal(cooldown, 60000);
  assert.equal(merge.shouldAutoPull({ hasUrl: false, now: 100, lastPullAt: 0, inFlight: false }), false);
  assert.equal(merge.shouldAutoPull({ hasUrl: true, now: 100, lastPullAt: 0, inFlight: true }), false);
  assert.equal(merge.shouldAutoPull({ hasUrl: true, now: 90_000, lastPullAt: 30_001, inFlight: false, cooldownMs: cooldown }), false);
  assert.equal(merge.shouldAutoPull({ hasUrl: true, now: 90_000, lastPullAt: 30_000, inFlight: false, cooldownMs: cooldown }), true);
  assert.equal(merge.shouldAutoPull({ hasUrl: true, now: 90_000, lastPullAt: 0, inFlight: false }), true);
});

test('the page wires a silent GET merge on open and when shown again, and does not push', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /<script src="sheet-merge\.js"><\/script>/);
  assert.match(html, /id="btn-pull-sheet" onclick="pullFromSheet\(\)"/);
  assert.match(html, /function scheduleAutoPull\(\) \{\s*pullFromSheet\(\{ silent: true \}\);/);
  assert.match(html, /document\.addEventListener\('visibilitychange'/);
  assert.match(html, /window\.addEventListener\('pageshow'/);
  assert.match(html, /scheduleAutoPull\(\)/);

  const start = html.indexOf('async function fetchAndMergeSheet');
  const end = html.indexOf('async function pullFromSheet');
  assert.ok(start > 0 && end > start);
  const body = html.slice(start, end);
  assert.match(body, /method:\s*'GET'/);
  assert.match(body, /cache:\s*'no-store'/);
  assert.equal(body.includes('sendSheetPost'), false);
  assert.equal(body.includes('syncAll'), false);
  assert.equal(body.includes('action: \'add\''), false);
  assert.match(html, /sendLogToSheet\(\{ action: 'add'/);
  assert.match(html, /sendLogToSheet\(\{ action: 'delete'/);
});
