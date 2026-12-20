$OutputEncoding=[System.Text.UTF8Encoding]::new($false)
@'
const assert = require('node:assert/strict')
const { World } = require('./prototype/e2/engine.cjs')
const { prepare } = require('./prototype/e2/blind/transcript.cjs')
const { compile, limits } = require('./prototype/e2/blind/program.cjs')
const { exportKnown, exact, setup } = require('./prototype/e2/blind/known.cjs')
const base = require('./prototype/e2/growth/registry/hydrology.json')
const json = value => Buffer.from(JSON.stringify(value))
assert.deepEqual(limits.seeds, [17, 43, 107])
let total = 0
for (const water of [true, false]) {
  const b = structuredClone(base)
  if (!water) {
    b.entities = b.entities.filter(e => e.id !== 'channel')
    b.links = b.links.filter(r => r.from !== 'channel' && r.to !== 'channel')
  }
  const i = b.entities.findIndex(e => e.id === 'r2')
  assert.equal(b.entities[i].v.duration, 3)
  const query = { kind: 'link', relation: 'uses', from: 'r3', to: 's3', at: 4 }
  const sample = { id: 'public', setup: setup(b, 12),
    checks: [exact('test', query, true)], newEffects: [] }
  const { raw, parts } = exportKnown([sample])
  const map = JSON.parse(parts['mapping.json'])
  const ref = map.rows.find(r => r.path === 'public/entity/' + i)
  const lines = raw.original.toString().split('\r\n')
  const key = ref.from - 1
  lines[key] = lines[key].replace('"duration":3', '"duration":"短暂工作，时长未明"')
  assert.ok(lines[key].includes('时长未明'))
  raw.original = Buffer.from(lines.join('\r\n'))
  for (const duration of [1, 2, 3]) {
    const data = JSON.parse(parts['worlds.json'])
    data.cases[0].setup.entities[i].v.duration = duration
    ref.because = '公开样本敏感性分析，时长尚未确定，假设 ' + duration + ' 格'
    const p = prepare(raw, { ...parts, 'worlds.json': json(data), 'mapping.json': json(map) })
    const s = p.worlds[0].setup
    const id = name => s.entities[b.entities.findIndex(e => e.id === name)].id
    for (const seed of limits.seeds) {
      const w = new World(compile(s, seed).book)
      w.advance(12, { limit: limits.events })
      assert.equal(w.settled, 12)
      const used = (who, at) => w.links('uses', id(who), null, at).map(r =>
        b.entities[s.entities.findIndex(e => e.id === r.to)].id)
      const observed = [used('r2', 3), used('r3', 4)]
      assert.deepEqual(observed, [[water ? 's2' : 's1'], [water && duration > 1 ? 's3' : 's2']])
      console.log(water, duration, seed, observed)
      total++
    }
  }
}
assert.equal(total, 18)
'@ | node -
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
