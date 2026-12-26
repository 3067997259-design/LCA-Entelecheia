import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';
const TSC_NAME = IS_WIN ? 'tsc.cmd' : 'tsc';

function findTsc() {
  const jsCandidates = [
    process.env.TSC_JS,
    join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'),
    resolve(ROOT, '..', 'love, college&agent', 'node_modules', 'typescript', 'bin', 'tsc'),
  ].filter(Boolean);

  for (const c of jsCandidates) {
    if (existsSync(c)) return { cmd: process.execPath, prefixArgs: [c] };
  }

  const binCandidates = [
    process.env.TSC_BIN,
    join(ROOT, 'node_modules', '.bin', TSC_NAME),
  ].filter(Boolean);

  for (const c of binCandidates) {
    if (existsSync(c)) return { cmd: c, prefixArgs: [] };
  }
  return { cmd: TSC_NAME, prefixArgs: [] };
}

function findFallbackTypeRoots() {
  const localTypes = join(ROOT, 'node_modules', '@types');
  if (existsSync(join(localTypes, 'node'))) return null;
  const siblingTypes = resolve(ROOT, '..', 'love, college&agent', 'node_modules', '@types');
  if (existsSync(join(siblingTypes, 'node'))) return siblingTypes;
  return null;
}

function runTsc(tscBin, tsconfigFile, extraArgs = []) {
  const fallbackTypes = findFallbackTypeRoots();
  let configToUse = join(ROOT, tsconfigFile);
  let tempConfig = null;

  if (fallbackTypes) {
    tempConfig = join(ROOT, `.tsconfig.tmp.${tsconfigFile}`);
    const overlay = {
      extends: `./${tsconfigFile}`,
      compilerOptions: {
        typeRoots: [join(ROOT, 'node_modules', '@types'), fallbackTypes],
      },
    };
    writeFileSync(tempConfig, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8');
    configToUse = tempConfig;
  }

  try {
    const res = spawnSync(tscBin.cmd, [...tscBin.prefixArgs, '-p', configToUse, ...extraArgs], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (res.error) throw res.error;
    if (res.status !== 0) {
      process.exit(res.status ?? 1);
    }
  } finally {
    if (tempConfig && existsSync(tempConfig)) {
      rmSync(tempConfig, { force: true });
    }
  }
}

function main() {
  const args = new Set(process.argv.slice(2));
  const typecheckOnly = args.has('--typecheck');
  const tscBin = findTsc();

  if (typecheckOnly) {
    runTsc(tscBin, 'tsconfig.json', ['--noEmit']);
    process.stdout.write('Typecheck OK (strict, 0 errors)\n');
    return;
  }

  // 1. Strict full-repo typecheck (including tests)
  runTsc(tscBin, 'tsconfig.json', ['--noEmit']);

  // 2. Clean dist/
  const distDir = join(ROOT, 'dist');
  rmSync(distDir, { recursive: true, force: true });

  // 3. Emit ESM + declarations and CJS
  runTsc(tscBin, 'tsconfig.esm.json');
  runTsc(tscBin, 'tsconfig.cjs.json');

  // 4. Write dist/cjs/package.json marker so Node treats dist/cjs/*.js as CommonJS
  const cjsDir = join(distDir, 'cjs');
  mkdirSync(cjsDir, { recursive: true });
  writeFileSync(join(cjsDir, 'package.json'), '{"type":"commonjs"}\n', 'utf8');

  // Keep both distribution formats self-contained, including the offline atlas.
  for (const flavor of ['esm', 'cjs']) {
    const targetDir = join(distDir, flavor, 'workbench');
    mkdirSync(targetDir, { recursive: true });
    for (const name of ['ui.html', 'observatory.html', 'observatory.css', 'observatory.js', 'atlas.js']) {
      copyFileSync(join(ROOT, 'src', 'workbench', name), join(targetDir, name));
    }
  }

  process.stdout.write('Build OK: dist/esm (ESM + .d.ts) and dist/cjs (CJS)\n');
}

main();
