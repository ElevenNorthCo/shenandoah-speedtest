import { useState, useCallback, useRef } from 'react';
import { isCompleteSpeedTest, runSpeedTest, type SpeedTestResult, type TestPhase, type TestProgress } from '../lib/speedtest';
import { detectIsp, matchCarrier, type IspInfo } from '../lib/ispDetect';
import { snapToNearestTown, VALLEY_TOWNS, type TownInfo } from '../lib/geocode';

// Only return a known town centroid. A generic result from the legacy helper
// carries the input coordinates, so never use it for framing or submission.
function resolveCoarseTown(lat: number | null, lng: number | null): TownInfo | null {
  if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const nearest = snapToNearestTown(lat, lng);
  return VALLEY_TOWNS.includes(nearest) ? nearest : null;
}

function detectPosition(): Promise<GeolocationPosition | null> {
  if (!navigator.geolocation) return Promise.resolve(null);
  return new Promise(resolve => {
    // Browser timeouts may not include time spent waiting for permission.
    const timeout = window.setTimeout(() => resolve(null), 8000);
    const finish = (position: GeolocationPosition | null) => {
      window.clearTimeout(timeout);
      resolve(position);
    };
    navigator.geolocation.getCurrentPosition(finish, () => finish(null), {
      timeout: 8000,
      maximumAge: 60000,
    });
  });
}

export interface SpeedTestState {
  phase: TestPhase;
  progress: number;
  currentMbps: number;
  statusMessage: string;
  result: SpeedTestResult | null;
  ispInfo: IspInfo | null;
  townInfo: TownInfo | null;
  detectedCarrier: string;
  error: string | null;
  livePing: number | null;
  liveDownload: number | null;
  liveUpload: number | null;
  pingSamples: number[];
  downloadSamples: number[];
  uploadSamples: number[];
}

const initialState: SpeedTestState = {
  phase: 'idle',
  progress: 0,
  currentMbps: 0,
  statusMessage: '',
  result: null,
  ispInfo: null,
  townInfo: null,
  detectedCarrier: '',
  error: null,
  livePing: null,
  liveDownload: null,
  liveUpload: null,
  pingSamples: [],
  downloadSamples: [],
  uploadSamples: [],
};

export function useSpeedTest() {
  const [state, setState] = useState<SpeedTestState>(initialState);
  const abortRef = useRef(false);

  const startTest = useCallback(async () => {
    abortRef.current = false;
    setState({ ...initialState, phase: 'ping', statusMessage: 'ESTABLISHING CONNECTION...' });

    try {
      // Kick off location/ISP detection in parallel with the test
      const locationPromise = detectPosition();
      const ispPromise = detectIsp();

      // Run the speed test
      const result = await runSpeedTest((progress: TestProgress) => {
        if (abortRef.current || progress.phase === 'complete') return;
        setState(prev => {
          const next: SpeedTestState = {
            ...prev,
            phase: progress.phase,
            progress: progress.progress,
            currentMbps: progress.currentMbps,
            statusMessage: progress.statusMessage,
          };
          if (progress.pingSampleMs !== undefined) {
            next.pingSamples = [...prev.pingSamples, progress.pingSampleMs].slice(-24);
          }
          if (progress.pingMs !== undefined) next.livePing = progress.pingMs;
          if (progress.downloadMbps !== undefined) next.liveDownload = progress.downloadMbps;
          if (progress.uploadMbps !== undefined) next.liveUpload = progress.uploadMbps;
          if (progress.phase === 'download' && progress.currentMbps > 0) {
            next.downloadSamples = [...prev.downloadSamples, progress.currentMbps].slice(-48);
          } else if (progress.phase === 'upload' && progress.currentMbps > 0) {
            next.uploadSamples = [...prev.uploadSamples, progress.currentMbps].slice(-48);
          }
          return next;
        });
      });

      if (abortRef.current) return;

      // Get ISP and location results
      const [position, ispInfo] = await Promise.all([locationPromise, ispPromise]);

      if (abortRef.current) return;
      const townInfo = position
        ? resolveCoarseTown(position.coords.latitude, position.coords.longitude)
        : resolveCoarseTown(ispInfo.lat, ispInfo.lng);

      const detectedCarrier = matchCarrier(ispInfo.isp);

      setState(prev => ({
        ...prev,
        phase: 'complete',
        progress: 100,
        statusMessage: isCompleteSpeedTest(result) ? 'ANALYSIS COMPLETE' : 'PARTIAL RESULTS',
        currentMbps: result.downloadMbps ?? 0,
        result,
        ispInfo,
        townInfo,
        detectedCarrier,
        error: null,
        livePing: result.pingMs,
        liveDownload: result.downloadMbps,
        liveUpload: result.uploadMbps,
      }));
    } catch (err) {
      if (abortRef.current) return;
      setState(prev => ({
        ...prev,
        phase: 'error',
        currentMbps: 0,
        statusMessage: 'MEASUREMENT FAILED',
        error: err instanceof Error ? err.message : 'Speed test failed. Please try again.',
      }));
    }
  }, []);

  const reset = useCallback(() => {
    abortRef.current = true;
    setState(initialState);
  }, []);

  return { state, startTest, reset };
}
