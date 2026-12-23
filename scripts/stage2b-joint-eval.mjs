// Stage 2B Cross-Repo Runner: LCA-Entelecheia × LCA-Atelier v3.3 (v2-p07)
// Feeds real Stage 1D emerged visual anchors + real Hanaikada dual-POV visual-snapshot/2 into Atelier v2-p07 ($0.00 spend).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const entelecheiaRoot = resolve(import.meta.dirname, '..');
const atelierRoot = resolve(entelecheiaRoot, '..', 'LCA-Atelier');
const atelierPython = resolve(atelierRoot, 'v2-p07', '.local', 'atelier-v2', 'runtime', 'python', 'python.exe');
const jointPyTest = resolve(atelierRoot, 'v2-p07', 'v2', 'tests', 'test_stage2b_entelecheia_joint.py');

const anchorsFile = resolve(
  process.env.STAGE2B_ANCHORS_FILE ??
    resolve(entelecheiaRoot, '.local', 'stage1', '1D_emerged_visual_anchors.json')
);
const outPath = resolve(
  process.env.STAGE2B_OUT ??
    resolve(entelecheiaRoot, '.local', 'stage2b', '2B_results.json')
);

if (!existsSync(atelierPython)) {
  throw new Error(`Atelier private Python not found: ${atelierPython}`);
}
if (!existsSync(jointPyTest)) {
  throw new Error(`Stage 2B joint Python suite not found: ${jointPyTest}`);
}
mkdirSync(dirname(outPath), { recursive: true });

const env = { ...process.env };
if (existsSync(anchorsFile)) {
  env.STAGE2B_ANCHORS_FILE = anchorsFile;
}

const proc = spawnSync(atelierPython, ['-I', '-B', '-X', 'utf8', jointPyTest, '--emit-json', outPath], {
  cwd: resolve(atelierRoot, 'v2-p07', 'v2'),
  env,
  encoding: 'utf8',
  timeout: 180_000,
});

if (proc.stdout) process.stdout.write(proc.stdout);
if (proc.stderr) process.stderr.write(proc.stderr);
if (proc.status !== 0) {
  process.exit(proc.status ?? 1);
}

const receipt = JSON.parse(readFileSync(outPath, 'utf8'));
console.log(
  JSON.stringify(
    {
      ok: receipt.ok,
      externalApiSpendUsd: receipt.externalApiSpendUsd,
      imageSpendUsd: receipt.imageSpendUsd,
      suite2B1: {
        passed: receipt.suites['2B-1'].passed,
        interceptedWireCalls: receipt.suites['2B-1'].interceptedWireCalls,
        rc1CompatState: receipt.suites['2B-1'].rc1Compat.state,
      },
      suite2B2: {
        passed: receipt.suites['2B-2'].passed,
        interceptedWireCalls: receipt.suites['2B-2'].interceptedWireCalls,
        debutSolidification: receipt.suites['2B-2'].debutSolidification,
      },
      outPath,
    },
    null,
    2
  )
);
