export interface SpeedTestResult {
  downloadMbps: number | null;
  uploadMbps: number | null;
  pingMs: number | null;
}

export type CompleteSpeedTestResult = { [K in keyof SpeedTestResult]: number };

export function isCompleteSpeedTest(result: SpeedTestResult): result is CompleteSpeedTestResult {
  return [result.downloadMbps, result.uploadMbps, result.pingMs]
    .every(metric => metric !== null && Number.isFinite(metric) && metric >= 0);
}

export type TestPhase = 'idle' | 'ping' | 'download' | 'upload' | 'complete' | 'error';

export interface TestProgress {
  phase: TestPhase;
  progress: number; // 0–100
  currentMbps: number;
  statusMessage: string;
  pingSampleMs?: number; // individual latency sample as it's measured
  pingMs?: number; // final ping once measured
  downloadMbps?: number; // final download once measured
  uploadMbps?: number; // final upload once measured
}

type ProgressCallback = (progress: TestProgress) => void;

// Measure ping using HEAD requests to a fast CDN
async function measurePing(onSample?: (ms: number) => void): Promise<number | null> {
  const targets = [
    'https://www.cloudflare.com/cdn-cgi/trace',
    'https://speed.cloudflare.com/__down?bytes=1',
  ];
  const samples: number[] = [];

  for (let i = 0; i < 5; i++) {
    const url = targets[i % targets.length];
    try {
      const start = performance.now();
      const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      const duration = performance.now() - start;
      if (response.ok && Number.isFinite(duration) && duration > 0) {
        samples.push(duration);
        onSample?.(Math.round(duration));
      }
    } catch {
      // skip failed sample
    }
    await new Promise(r => setTimeout(r, 100));
  }

  if (samples.length === 0) return null;

  // Remove highest outlier if we have enough samples
  if (samples.length > 2) {
    samples.sort((a, b) => a - b);
    samples.pop();
  }

  const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
  return Math.round(avg);
}

// Download test using Cloudflare speed endpoint
async function measureDownload(onProgress: (mbps: number, progress: number) => void): Promise<number | null> {
  const testSizes = [
    { bytes: 5_000_000, url: 'https://speed.cloudflare.com/__down?bytes=5000000' },
    { bytes: 10_000_000, url: 'https://speed.cloudflare.com/__down?bytes=10000000' },
    { bytes: 25_000_000, url: 'https://speed.cloudflare.com/__down?bytes=25000000' },
  ];

  const results: number[] = [];

  for (let i = 0; i < testSizes.length; i++) {
    const { bytes, url } = testSizes[i];
    try {
      const start = performance.now();
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error('fetch failed');

      const reader = response.body?.getReader();
      if (!reader) throw new Error('no reader');

      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        const elapsed = (performance.now() - start) / 1000;
        const currentMbps = elapsed > 0.1 ? (received * 8) / elapsed / 1_000_000 : 0;
        const overallProgress = ((i / testSizes.length) + (received / bytes) / testSizes.length) * 100;
        onProgress(currentMbps, Math.min(overallProgress, 99));
      }

      const elapsed = (performance.now() - start) / 1000;
      const mbps = (received * 8) / elapsed / 1_000_000;
      if (Number.isFinite(mbps) && mbps > 0) results.push(mbps);
    } catch {
      // Skip failed size
    }
  }

  if (results.length === 0) return null;

  // Return the best result (max gives most accurate reading)
  return Math.round(Math.max(...results) * 100) / 100;
}

// Upload test using a POST to an echo-like endpoint
async function measureUpload(onProgress: (mbps: number, progress: number) => void): Promise<number | null> {
  const sizes = [1_000_000, 5_000_000]; // 1MB, 5MB
  const results: number[] = [];

  for (let i = 0; i < sizes.length; i++) {
    const size = sizes[i];
    try {
      // Generate random data
      const data = new Uint8Array(size);
      crypto.getRandomValues(data.subarray(0, Math.min(size, 65536)));
      // Fill the rest with the pattern (faster than full random)
      for (let j = 65536; j < size; j++) {
        data[j] = data[j % 65536];
      }
      const blob = new Blob([data]);

      const start = performance.now();

      // Use XMLHttpRequest for upload progress
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', 'https://speed.cloudflare.com/__up', true);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');

        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const elapsed = (performance.now() - start) / 1000;
            const currentMbps = elapsed > 0.1 ? (e.loaded * 8) / elapsed / 1_000_000 : 0;
            const overallProgress = ((i / sizes.length) + (e.loaded / size) / sizes.length) * 100;
            onProgress(currentMbps, Math.min(overallProgress, 99));
          }
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error('Upload request failed'));
        };
        xhr.onerror = () => reject(new Error('XHR error'));
        xhr.ontimeout = () => reject(new Error('XHR timeout'));
        xhr.timeout = 30000;
        xhr.send(blob);
      });

      const elapsed = (performance.now() - start) / 1000;
      const mbps = (size * 8) / elapsed / 1_000_000;
      if (Number.isFinite(mbps) && mbps > 0) results.push(mbps);
    } catch {
      // Skip failed size
    }
  }

  if (results.length === 0) return null;

  return Math.round(Math.max(...results) * 100) / 100;
}

export async function runSpeedTest(onProgress: ProgressCallback): Promise<SpeedTestResult> {
  // Phase 1: Ping
  onProgress({ phase: 'ping', progress: 5, currentMbps: 0, statusMessage: 'ESTABLISHING CONNECTION...' });
  await new Promise(r => setTimeout(r, 600));
  onProgress({ phase: 'ping', progress: 10, currentMbps: 0, statusMessage: 'MEASURING LATENCY...' });
  const pingMs = await measurePing(ms => {
    onProgress({ phase: 'ping', progress: 12, currentMbps: 0, statusMessage: 'MEASURING LATENCY...', pingSampleMs: ms });
  });
  onProgress({
    phase: 'ping', progress: 15, currentMbps: 0,
    statusMessage: pingMs === null ? 'LATENCY UNAVAILABLE' : `LATENCY: ${pingMs}ms`,
    pingMs: pingMs ?? undefined,
  });
  await new Promise(r => setTimeout(r, 300));

  // Phase 2: Download
  onProgress({ phase: 'download', progress: 15, currentMbps: 0, statusMessage: 'DOWNLOADING TEST PAYLOAD...' });
  const downloadMbps = await measureDownload((mbps, progress) => {
    onProgress({
      phase: 'download',
      progress: 15 + progress * 0.55,
      currentMbps: mbps,
      statusMessage: progress > 50 ? 'CALCULATING THROUGHPUT...' : 'DOWNLOADING TEST PAYLOAD...',
    });
  });
  onProgress({
    phase: 'download', progress: 70, currentMbps: downloadMbps ?? 0,
    statusMessage: downloadMbps === null ? 'DOWNLOAD UNAVAILABLE' : `DOWNLOAD: ${downloadMbps.toFixed(1)} Mbps`,
    downloadMbps: downloadMbps ?? undefined,
  });
  await new Promise(r => setTimeout(r, 300));

  // Phase 3: Upload
  onProgress({ phase: 'upload', progress: 70, currentMbps: 0, statusMessage: 'UPLOADING TEST PAYLOAD...' });
  const uploadMbps = await measureUpload((mbps, progress) => {
    onProgress({
      phase: 'upload',
      progress: 70 + progress * 0.28,
      currentMbps: mbps,
      statusMessage: progress > 50 ? 'MEASURING UPLOAD RATE...' : 'UPLOADING TEST PAYLOAD...',
    });
  });
  onProgress({
    phase: 'upload', progress: 98, currentMbps: uploadMbps ?? 0,
    statusMessage: uploadMbps === null ? 'UPLOAD UNAVAILABLE' : `UPLOAD: ${uploadMbps.toFixed(1)} Mbps`,
    uploadMbps: uploadMbps ?? undefined,
  });

  const result = { downloadMbps, uploadMbps, pingMs };
  if (downloadMbps === null && uploadMbps === null && pingMs === null) {
    throw new Error('Couldn’t measure your connection. Please try again.');
  }
  await new Promise(r => setTimeout(r, 300));
  onProgress({
    phase: 'complete', progress: 100, currentMbps: downloadMbps ?? 0,
    statusMessage: isCompleteSpeedTest(result) ? 'ANALYSIS COMPLETE' : 'PARTIAL RESULTS',
    downloadMbps: downloadMbps ?? undefined,
    uploadMbps: uploadMbps ?? undefined,
    pingMs: pingMs ?? undefined,
  });
  return result;
}
