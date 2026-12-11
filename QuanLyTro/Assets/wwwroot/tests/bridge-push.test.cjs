const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function bridge() {
  let receive;
  const sent = [], events = [];
  const window = {
    chrome: { webview: { addEventListener: (_, fn) => { receive = fn; }, postMessage: message => sent.push(message) } },
    dispatchEvent: event => events.push(event),
    crypto: { randomUUID: () => 'request-1' }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/js/bridge.js'), 'utf8'), {
    window, setTimeout, clearTimeout, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } }
  });
  return { window, sent, events, receive: data => receive({ data }) };
}

test('native change metadata dispatches without consuming a pending response', async () => {
  const b = bridge();
  const response = b.window.QuanLyTroBridge.invoke('PHONG_LAY_TAT_CA', {});
  b.receive({ requestId: '', eventType: 'dataChanged', topics: ['rooms'], revision: 8, extra: 'discard' });
  b.receive({ requestId: 'request-1', success: true, data: [1] });
  assert.deepEqual((await response).data, [1]);
  assert.equal(b.events.length, 1);
  assert.equal(b.events[0].type, 'quanlytro:data-changed');
  assert.equal(JSON.stringify(b.events[0].detail), JSON.stringify({ topics: ['rooms'], revision: 8 }));
});

test('malformed change messages cannot dispatch or consume a pending response', async () => {
  const b = bridge();
  const response = b.window.QuanLyTroBridge.invoke('PHONG_LAY_TAT_CA', {});
  for (const value of [
    '{bad json', null, [],
    { requestId: 'request-1', eventType: 'dataChanged', topics: ['rooms'], revision: 1 },
    { requestId: '', eventType: 'dataChanged', topics: ['unknown'], revision: 1 },
    { requestId: '', eventType: 'dataChanged', topics: [], revision: 1 },
    { requestId: '', eventType: 'dataChanged', topics: ['rooms'], revision: 0 },
    { requestId: '', eventType: 'dataChanged', topics: ['rooms'], revision: '1' }
  ]) assert.doesNotThrow(() => b.receive(value));
  b.receive({ requestId: 'request-1', success: true, data: 'ok' });
  assert.equal((await response).data, 'ok');
  assert.equal(b.events.length, 0);
});
