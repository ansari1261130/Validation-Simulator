'use strict';
// Live-bridge smoke test: starts the PowerShell worker and exercises the protocol. No data is changed.
const live = require('../lib/live');

(async () => {
  const t0 = Date.now();
  try {
    const pong = await live.call({ server: 'GPSHUBAS', catalog: '' }, 'ping', {}, 60000);
    console.log(`ping ok in ${Date.now() - t0} ms ->`, JSON.stringify(pong));
  } catch (e) { console.log('ping FAILED:', e.message); }

  const server = process.argv[2] || 'GPSHUBAS';
  const t1 = Date.now();
  try {
    const r = await live.call({ server, catalog: '' }, 'catalogs', {}, 90000);
    console.log(`catalogs ok in ${Date.now() - t1} ms ->`, JSON.stringify(r).slice(0, 500));
  } catch (e) { console.log(`catalogs error after ${Date.now() - t1} ms ->`, e.message); }
  live.shutdown();
})();
