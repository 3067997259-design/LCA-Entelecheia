'use strict';
const { createHash } = require('node:crypto');
const { copy, freeze, exact, same, requireThat: must } = require('../../e1/journal.js');
const plan = freeze(require('./plan.json'));
const digest = x => createHash('sha256').update(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)).digest('hex');
const bytes = x => Buffer.byteLength(JSON.stringify(x));
const own = (o, key) => typeof key === 'string' && Object.hasOwn(o, key);
const natural = n => Number.isSafeInteger(n) && n >= 0;
const token = s => typeof s === 'string' && /^[a-zA-Z][a-zA-Z0-9-]{0,47}$/.test(s);
function strict(raw) {
  // Syntax, depth and duplicate keys, including equivalent JSON escapes.
  must(typeof raw === 'string' && Buffer.byteLength(raw) <= plan.caps.replyBytes, 'format');
  let value;
  try { value = JSON.parse(raw); } catch { throw Error('format'); }
  must(value && Object.getPrototypeOf(value) === Object.prototype, 'format');
  const levels = [];
  for (const match of raw.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]/g)) {
    const part = match[0];
    if (part === '{' || part === '[') {
      must(levels.length < 6, 'format');
      levels.push(new Set());
    } else if (part === '}' || part === ']') levels.pop();
    else if (/^\s*:/.test(raw.slice(match.index + part.length))) {
      const key = JSON.parse(part);
      must(!levels.at(-1).has(key), 'duplicate-key');
      levels.at(-1).add(key);
    }
  }
  return freeze(value);
}
function capped(entries, limit) {
  const rows = entries.slice(-limit);
  must(rows.every(row => bytes(row) <= plan.caps.recordBytes), 'overflow');
  return rows;
}
function pack(body, cap = plan.caps.entranceBytes) {
  must(natural(cap) && bytes(body) <= Math.min(cap, plan.caps.entranceBytes), 'overflow');
  return freeze(copy(body));
}
module.exports = { copy, freeze, exact, same, must, plan, digest, bytes, own, natural, token, strict, pack, capped };
