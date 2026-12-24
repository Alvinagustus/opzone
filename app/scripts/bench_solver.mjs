/**
 * Auto-Solver benchmark for the committed bundle.
 *
 * Usage:
 *   node scripts/bench_solver.mjs [slice] [radius] [warmups] [runs]
 *
 * Defaults to the Haven defense slice (1,342 sightlines), radius 410,
 * 30 warmup runs and 51 measured runs for both k=1 and k=2. Reports the
 * median, min, p90 and max milliseconds over the measured runs.
 *
 * The module is loaded through Vite's SSR loader so the TypeScript source in
 * app/src is measured directly, with no build step.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const bundlePath = path.join(appDir, 'public', 'data', 'opzone_bundle.json');

const [, , sliceArg = 'haven', radiusArg = '410', warmupsArg = '30', runsArg = '51'] = process.argv;
const radius = Number(radiusArg);
const warmups = Number(warmupsArg);
const runs = Number(runsArg);

const raw = JSON.parse(fs.readFileSync(bundlePath, 'utf-8'));
const fieldIndex = {};
raw.field_order.kills.forEach((name, index) => {
  fieldIndex[name] = index;
});
const kills = raw.kills
  .filter((row) => row[fieldIndex.map] === sliceArg && row[fieldIndex.side] === 'defense')
  .map((row) => ({
    series_id: row[fieldIndex.series_id],
    round_id: row[fieldIndex.round_id],
    clock_s: row[fieldIndex.clock_s],
    map: row[fieldIndex.map],
    side: row[fieldIndex.side],
    team_id: row[fieldIndex.team_id],
    player: row[fieldIndex.player],
    agent: row[fieldIndex.agent],
    op_x: row[fieldIndex.op_x],
    op_y: row[fieldIndex.op_y],
    vic_x: row[fieldIndex.vic_x],
    vic_y: row[fieldIndex.vic_y],
  }));

const server = await createServer({
  configFile: path.join(appDir, 'vite.config.ts'),
  root: appDir,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});
const { optimizeSmokes } = await server.ssrLoadModule('/src/data/solver.ts');

function median(sorted) {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

console.log(`slice: ${sliceArg} defense, sightlines: ${kills.length}, radius: ${radius}`);
for (const k of [1, 2]) {
  for (let i = 0; i < warmups; i++) {
    optimizeSmokes(kills, radius, k);
  }
  const times = [];
  let result = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    result = optimizeSmokes(kills, radius, k);
    times.push(performance.now() - start);
  }
  const sorted = [...times].sort((a, b) => a - b);
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  console.log(
    `k=${k}: median ${median(sorted).toFixed(3)} ms, min ${sorted[0].toFixed(3)} ms, p90 ${p90.toFixed(3)} ms, max ${sorted[sorted.length - 1].toFixed(3)} ms over ${runs} runs after ${warmups} warmups`,
  );
  console.log(`  result: ${JSON.stringify(result)}`);
}
await server.close();
