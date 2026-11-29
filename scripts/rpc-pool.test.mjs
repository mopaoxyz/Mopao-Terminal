import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const serve = handler => new Promise(resolve => { const s = http.createServer((req, res) => { req.resume(); req.on('end', () => handler(res)); }); s.listen(0, '127.0.0.1', () => resolve(s)); });
const json = (res, status, body) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(body)); };
const url = s => `http://127.0.0.1:${s.address().port}/`;
let publicMode = 'ok';
const publicNode = await serve(res => publicMode === 'ok' ? json(res, 200, {jsonrpc: '2.0', id: 1, result: 'public'}) : json(res, 429, {error: 'slow down'}));
const keyed = await serve(res => json(res, 400, {jsonrpc: '2.0', id: 1, error: {code: -32600, message: 'Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range.'}}));
const spare = await serve(res => json(res, 200, {jsonrpc: '2.0', id: 1, result: 'spare'}));
process.env.ETHEREUM_RPC_URLS = url(keyed) + ',' + url(spare);
process.env.ETHEREUM_RPC_URL = url(publicNode);
const {buildPools} = await import('./rpc-pool.mjs');
const call = async target => (await (await fetch(target, {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'})).json());
test.after(() => { publicNode.close(); keyed.close(); spare.close(); });

test('the asked endpoint answers first, a keyed provider listed before it does not take over', async () => {
  buildPools(); publicMode = 'ok';
  assert.equal((await call(url(publicNode))).result, 'public');
});
test('when it is limited, a free-tier refusal is skipped for the next provider', async () => {
  buildPools(); publicMode = 'limited';
  assert.equal((await call(url(publicNode))).result, 'spare');
});
