import { spawn } from 'node:child_process';
import {
  buildWorkbenchStateView,
  createRiverBendSession,
  defaultAdvanceTime,
  defaultDrawElement,
  defaultExportSnapshots,
  defaultSendDm,
  defaultSetPolicy,
} from './presets.ts';
import { startWorkbenchServer } from './server.ts';

export interface ProbeResult {
  ok: boolean;
  world: string;
  initialTick: number;
  settledTick: number;
  placesCount: number;
  spawnedIds: string[];
  taoziHeardCount: number;
  qingxiSeenCount: number;
  taoziSnapshotClean: boolean;
}

/**
 * Runs an in-process self-check of River-Bend Town presets, brush, H01/H05 DM,
 * L1-L4 consequence policy, and dual-POV Atelier snapshot export.
 */
export async function runWorkbenchProbe(): Promise<ProbeResult> {
  const session = createRiverBendSession();
  const initialTick = session.store.getCursor();

  const drawn = defaultDrawElement(session, {
    presetKey: 'spring-cherry',
    placeId: 'west-bank',
  });
  defaultAdvanceTime(session, { minutes: 15 });

  // H05 draft leaves 0 heard records for Taozi
  await defaultSendDm(session, {
    to: 't',
    text: '草稿：回水弯花瓣聚起来了',
    deliveryMode: 'draft_only',
  });

  // H01 delivered + read derives heard record for Taozi
  await defaultSendDm(session, {
    to: 't',
    text: '回水弯聚起花筏了，去木桥看看吧',
    deliveryMode: 'deliver_and_read',
  });

  defaultSetPolicy(session, { ceiling: 'L2', modelMode: 'offline' });
  const state = buildWorkbenchStateView(session);
  const westSnaps = defaultExportSnapshots(session, { placeId: 'west-bank' });

  // Move Taozi to west-bank temporarily to verify zero pouch leak in first-person snapshot
  defaultAdvanceTime(session, {
    minutes: 5,
    moveActor: { actorId: 't', toPlaceId: 'west-bank' },
  });
  const colocatedSnaps = defaultExportSnapshots(session, { placeId: 'west-bank' });
  const serializedTaoziSnap = JSON.stringify(colocatedSnaps.taoziFirstPerson.snapshot);
  const taoziSnapshotClean =
    !serializedTaoziSnap.includes('sketch-note') &&
    !serializedTaoziSnap.includes('saved-petal');

  const taoziHeardCount = state.taoziSlice.observations.filter((o) => o.mode === 'heard').length;
  const qingxiSeenCount = state.qingxiSlice.observations.filter((o) => o.mode === 'seen').length;

  void westSnaps;

  return {
    ok:
      state.places.length === 5 &&
      drawn.spawnedIds.length === 1 &&
      taoziHeardCount >= 1 &&
      qingxiSeenCount >= 2 &&
      taoziSnapshotClean,
    world: state.scope.world,
    initialTick,
    settledTick: session.store.getCursor(),
    placesCount: state.places.length,
    spawnedIds: drawn.spawnedIds,
    taoziHeardCount,
    qingxiSeenCount,
    taoziSnapshotClean,
  };
}

async function main(argv: string[]): Promise<void> {
  if (argv.includes('--probe')) {
    const res = await runWorkbenchProbe();
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    if (!res.ok) {
      process.exitCode = 1;
    }
    return;
  }

  const portFlagIdx = argv.indexOf('--port');
  const port =
    portFlagIdx >= 0 && argv[portFlagIdx + 1]
      ? Number(argv[portFlagIdx + 1])
      : Number(process.env.PORT || 4317);

  const cartridgeIdx = argv.indexOf('--cartridge');
  const rawCartridge =
    cartridgeIdx >= 0 && argv[cartridgeIdx + 1]
      ? argv[cartridgeIdx + 1]
      : (process.env.ENTELECHEIA_CARTRIDGE || 'coast_town');
  const cartridge = (
    ['coast_town', 'canal_rain_town', 'pine_snow_campus', 'hanaikada', 'minimal'].includes(
      rawCartridge
    )
      ? rawCartridge
      : 'coast_town'
  ) as 'coast_town' | 'canal_rain_town' | 'pine_snow_campus' | 'hanaikada' | 'minimal';

  const running = await startWorkbenchServer({
    port: Number.isFinite(port) ? port : 4317,
    host: '127.0.0.1',
    cartridge,
  });

  process.stdout.write(
    `[Entelecheia] 世界观察台已启动  ${running.url}\n` +
      `按 Ctrl+C 停止本地服务。\n`
  );

  if (argv.includes('--open') && process.platform === 'win32') {
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', running.url], {
      stdio: 'ignore', windowsHide: true, detached: true,
    });
    browser.once('error', () => process.stderr.write('请在浏览器中打开上方本机地址。\n'));
    browser.unref();
  }

  const shutdown = () => {
    void running.close().finally(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

const invokedPath = process.argv[1] ?? '';
if (invokedPath.endsWith('cli.ts') || invokedPath.endsWith('cli.js')) {
  void main(process.argv.slice(2));
}
