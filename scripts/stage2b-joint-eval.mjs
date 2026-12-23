// Stage 2B Cross-Repo Runner: LCA-Entelecheia × LCA-Atelier v3.3 (v2-p07)
// Feeds real Stage 1D emerged visual anchors + real Hanaikada dual-POV visual-snapshot/2 into Atelier v2-p07 ($0.00 spend).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
let anchorSource;
if (existsSync(anchorsFile) && statSync(anchorsFile).isFile()) {
  env.STAGE2B_ANCHORS_FILE = anchorsFile;
  anchorSource = 'stage1d_file';
} else if (process.env.STAGE2B_ANCHORS_FILE === undefined && process.env.STAGE2B_ALLOW_CATALOG === '1') {
  delete env.STAGE2B_ANCHORS_FILE;
  anchorSource = 'catalog';
} else {
  throw new Error(
    `Stage 1D anchors file not found: ${anchorsFile}. Set STAGE2B_ANCHORS_FILE to the file, or STAGE2B_ALLOW_CATALOG=1 for an explicitly labeled catalog-only run.`
  );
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

const receipt = { ...JSON.parse(readFileSync(outPath, 'utf8')), anchorSource };
writeFileSync(outPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
console.log(
  JSON.stringify(
    {
      ok: receipt.ok,
      anchorSource: receipt.anchorSource,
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
