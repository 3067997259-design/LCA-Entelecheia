'use strict';
// One-shot UTF-8 transport to a local, stateless synthetic decision function.
// The peer receives the same serialized body we audit. No global session,
// HTTP listener, network fallback, credential loading or provider adapter.
const { MessageChannel } = require('node:worker_threads');
const { pack, freeze, must, plan } = require('./foundation.cjs');
function localCall(body, decide, { inspect, timeout = 2000, signal } = {}) {
  const data = Buffer.from(JSON.stringify(pack(body)));
  must(Number.isSafeInteger(timeout) && timeout >= 1 && timeout <= 10000, 'timeout-range');
  return new Promise((resolve, reject) => {
    const { port1: client, port2: peer } = new MessageChannel();
    let done = false;
    const close = (err, reply) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      client.close();
      peer.close();
      signal?.removeEventListener('abort', abort);
      if (err) reject(Error(err));
      else resolve(reply);
    };
    const abort = () => close('cancelled');
    const timer = setTimeout(() => close('timeout'), timeout);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) return abort();
    peer.once('message', async bytes => {
      try {
        const raw = Buffer.from(bytes).toString('utf8');
        inspect?.(raw);
        const answer = await decide(freeze(JSON.parse(raw)));
        const wire = typeof answer === 'string' ? answer : JSON.stringify(answer);
        if (done) return;
        if (!wire || Buffer.byteLength(wire) > plan.caps.replyBytes) return close('format');
        peer.postMessage(Buffer.from(wire));
      } catch { close('unknown'); }
    });
    client.once('message', bytes => close(null, Buffer.from(bytes).toString('utf8')));
    client.postMessage(data);
  });
}
module.exports = { localCall };
