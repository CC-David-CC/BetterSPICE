// A worker of suite.mjs: takes items over IPC, runs them with their group's run(), answers with the checks. A throw
// becomes a failed check, so one bad item never stops the run.
import { closeVite } from './lib.mjs';
// stdout is the parent's JSON-lines stream: what the engines print (MCU print, JS fallback logs) goes to stderr
console.log = console.info = (...a) => process.stderr.write(a.join(' ') + '\n');
const mods = {};
process.on('message', async it => {
  if (it === null) { await closeVite(); process.exit(0); }
  const t0 = performance.now();
  let checks;
  try {
    mods[it.group] ??= await import(`./tests/${it.group}.mjs`);
    checks = await mods[it.group].run(it);
  } catch (e) {
    checks = [{ id: `LV-ERROR:${it.group}:${it.kind}:${it.name ?? it.files?.[0] ?? it.sessions?.[0]?.file ?? ''}`, ok: false, skip: false, ms: Math.round(performance.now() - t0), msg: String(e.stack ?? e).slice(0, 600) }];
  }
  process.send({ checks });
});
