const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

function tables() {
  const window = {};
  runInNewContext(readFileSync(join(__dirname, '../shared/js/tables.js'), 'utf8'), { window });
  return window.AppTables;
}

test('table requests cap page size and translate only configured sort keys', () => {
  const api = tables();
  const query = api.query({ draw: 3, start: 50, length: -1, search: { value: ' room ' }, order: [{ column: 1, dir: 'desc' }] }, ['hoTen', 'ngaySinh']);
  assert.equal(query.table, true);
  assert.equal(query.length, 25);
  assert.equal(query.start, 50);
  assert.equal(query.search, 'room');
  assert.equal(query.sortKey, 'ngaySinh');
  assert.equal(query.sortDir, 'desc');
  assert.equal(api.query({ order: [{ column: 9, dir: 'DROP' }] }, ['hoTen']).sortKey, '');
});

test('table loads serialize and supersede queued searches', async () => {
  const api = tables();
  const releases = [];
  const started = [];
  const load = api.serial(async value => {
    started.push(value);
    await new Promise(resolve => releases.push(resolve));
    return value;
  });
  const first = load('first');
  const obsolete = load('obsolete');
  const latest = load('latest');
  assert.deepEqual(started, ['first']);
  releases.shift()();
  assert.equal(await first, 'first');
  assert.equal(await obsolete, undefined);
  assert.deepEqual(started, ['first', 'latest']);
  releases.shift()();
  assert.equal(await latest, 'latest');
});

test('table response validation never reports malformed data as an empty success', () => {
  const api = tables();
  assert.throws(() => api.validate({ data: [], recordsTotal: 2, recordsFiltered: -1 }), /dữ liệu/i);
  assert.throws(() => api.validate({ data: [{ id: 1 }], recordsTotal: 0, recordsFiltered: 0 }), /dữ liệu/i);
  assert.throws(() => api.validate({ data: [], recordsTotal: 0, recordsFiltered: 0, draw: -1 }), /dữ liệu/i);
  assert.throws(() => api.validate({ data: Array.from({ length: 26 }, () => ({})), recordsTotal: 26, recordsFiltered: 26 }), /dữ liệu/i);
  assert.equal(api.validate({ draw: 2, data: [{ id: 4 }], recordsTotal: 3, recordsFiltered: 1 }).data[0].id, 4);
});
