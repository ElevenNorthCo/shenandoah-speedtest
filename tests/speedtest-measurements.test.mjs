import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const { outputText } = ts.transpileModule(
  readFileSync(new URL('../src/lib/speedtest.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
);

// All requests and timings are simulated. No external traffic or writes.
function fixture({ ping = [200], download = [200], upload = [200], empty = false } = {}) {
  const exports = {};
  let tick = 0;
  const counts = { ping: 0, download: 0, upload: 0 };
  const statuses = { ping, download, upload };
  const next = kind => {
    const attempts = statuses[kind];
    const code = attempts[Math.min(counts[kind]++, attempts.length - 1)];
    if (code === 'offline') throw new Error('Fixture connection failed');
    return code;
  };
  class XMLHttpRequest {
    upload = {};
    open() {}
    setRequestHeader() {}
    send() {
      try { this.status = next('upload'); }
      catch { this.onerror(); return; }
      this.onload();
    }
  }
  vm.runInNewContext(outputText, {
    exports, performance: { now: () => (tick += 40) }, Blob,
    crypto: { getRandomValues: view => view.fill(0x91) },
    XMLHttpRequest, setTimeout: cb => queueMicrotask(cb),
    fetch: async (_url, { method } = {}) => {
      const kind = method === 'HEAD' ? 'ping' : 'download';
      const status = next(kind);
      let read = false;
      return {
        ok: status >= 200 && status < 300,
        body: { getReader: () => ({
          read: async () => {
            if (read || empty) return { done: true };
            read = true;
            return { done: false, value: new Uint8Array(500_000) };
          },
        }) },
      };
    },
  });
  const progress = [];
  return {
    progress, counts,
    isComplete: exports.isCompleteSpeedTest,
    run: async () => ({ ...await exports.runSpeedTest(step => progress.push(step)) }),
  };
}

test('successful results keep all three measured metrics and permit opt-in', async () => {
  const f = fixture({ upload: [204] });
  const result = await f.run();
  assert.equal(f.isComplete(result), true);
  assert.ok(Object.values(result).every(value => Number.isFinite(value) && value > 0));
  assert.equal(f.progress.at(-1).statusMessage, 'ANALYSIS COMPLETE');
});

test('failed upload does not invent throughput and leaves measured metrics visible', async () => {
  const f = fixture({ upload: ['offline'] });
  const result = await f.run();
  assert.equal(result.uploadMbps, null);
  assert.ok(result.pingMs > 0 && result.downloadMbps > 0);
  assert.equal(f.isComplete(result), false);
  assert.equal(f.progress.at(-1).statusMessage, 'PARTIAL RESULTS');
});

test('HTTP failures are not valid ping or upload samples; zero payload is not throughput', async () => {
  const f = fixture({ ping: [503], upload: [503] });
  const result = await f.run();
  assert.deepEqual(result, { pingMs: null, uploadMbps: null, downloadMbps: 50 });
  assert.equal(f.progress.some(step => step.pingSampleMs !== undefined), false);
  const empty = fixture({ empty: true });
  assert.equal((await empty.run()).downloadMbps, null);
});

test('an unsuccessful first request does not discard subsequent valid samples', async () => {
  const f = fixture({ ping: [503, 200], download: [503, 200], upload: [503, 200] });
  assert.equal(f.isComplete(await f.run()), true);
  assert.deepEqual(f.counts, { ping: 5, download: 3, upload: 2 });
});

test('all transport failures show retry, with no complete result', async () => {
  const f = fixture({ ping: ['offline'], download: ['offline'], upload: ['offline'] });
  await assert.rejects(f.run(), /Couldn’t measure your connection. Please try again./);
  assert.equal(f.progress.some(step => step.phase === 'complete'), false);
});
