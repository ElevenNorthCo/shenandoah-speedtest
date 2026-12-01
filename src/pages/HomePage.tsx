import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { SpeedGauge } from '../components/SpeedGauge';
import { ResultCard } from '../components/ResultCard';
import { GlobeBoundary } from '../components/GlobeBoundary';
import type { FocusTarget } from '../components/CesiumGlobe';
import type { SpeedResult } from '../lib/supabase';
import { Leaderboard } from '../components/Leaderboard';
import { SEOHead } from '../components/SEOHead';
import { useSpeedTest } from '../hooks/useSpeedTest';
import { isCompleteSpeedTest } from '../lib/speedtest';
import { useServerInfo } from '../hooks/useServerInfo';
import { useLiveStats, useCarrierStats, useTownStats } from '../hooks/useStats';
import { generateCanonicalUrl, generateHomeStructuredData, HOME_FAQS } from '../lib/seo';
import { townToSlug } from '../lib/geocode';

const CesiumGlobe = lazy(() =>
  import('../components/CesiumGlobe').then((module) => ({ default: module.CesiumGlobe })),
);
const homeStructuredData = generateHomeStructuredData();

function scrollToSection(element: HTMLElement | null) {
  element?.scrollIntoView({
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    block: 'start',
  });
}

function getSpeedColor(mbps: number): string {
  if (mbps >= 100) return '#00FFB2';
  if (mbps >= 25) return '#FFB800';
  return '#FF4444';
}

function getBestForTag(avgDownload: number): string {
  if (avgDownload >= 200) return 'Streaming, Gaming, WFH';
  if (avgDownload >= 100) return 'Streaming & Video Calls';
  if (avgDownload >= 50) return 'General Browsing & Streaming';
  if (avgDownload >= 25) return 'Basic Browsing';
  return 'Light Use Only';
}

function formatCarrierShort(carrier: string): string {
  if (carrier.includes('Shenandoah Telecommunications')) return 'Shentel';
  if (carrier.includes('T-Mobile Home')) return 'T-Mobile';
  if (carrier.includes('All Points')) return 'All Points';
  if (carrier.includes('Comcast')) return 'Xfinity';
  return carrier;
}

export function HomePage() {
  const { state, startTest, reset } = useSpeedTest();
  const serverInfo = useServerInfo();
  const [newResultId, setNewResultId] = useState<string | undefined>();
  const { stats, loading: statsLoading } = useLiveStats();
  const { data: carriers, loading: carriersLoading } = useCarrierStats();
  const { data: towns, loading: townsLoading } = useTownStats();
  const [townSearch, setTownSearch] = useState('');
  const mapSectionRef = useRef<HTMLElement>(null);
  const heroSectionRef = useRef<HTMLElement>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);

  const [focusTarget, setFocusTarget] = useState<FocusTarget | undefined>();

  const handleSubmitted = (id: string) => {
    setNewResultId(id);
    scrollToSection(mapSectionRef.current);
  };

  const handleLeaderboardSelect = (result: SpeedResult) => {
    setFocusTarget({ town: result.town, lat: result.lat, lng: result.lng, ts: Date.now() });
  };

  const isTesting = state.phase !== 'idle' && state.phase !== 'complete' && state.phase !== 'error';
  const completedResult = state.phase === 'complete' ? state.result : null;

  const postableResult = completedResult && isCompleteSpeedTest(completedResult) ? completedResult : null;

  useEffect(() => {
    if (!completedResult) return;
    resultHeadingRef.current?.focus({ preventScroll: true });
    scrollToSection(mapSectionRef.current);
  }, [completedResult]);

  const handleRunTest = () => {
    reset();
    setNewResultId(undefined);
    void startTest();
  };

  const handleRetry = () => {
    const hero = heroSectionRef.current;
    reset();
    setNewResultId(undefined);
    hero?.querySelector('button')?.focus({ preventScroll: true });
    scrollToSection(hero);
  };

  const buttonLabel = isTesting
    ? `TESTING... ${Math.round(state.progress)}%`
    : state.phase === 'error'
    ? 'RETRY TEST'
    : 'RUN SPEED TEST';

  const filteredTowns = towns.filter(t =>
    t.town.toLowerCase().includes(townSearch.toLowerCase())
  );
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const displayTowns = filteredTowns.slice(0, isMobile ? 5 : 10);
  const topCarrier = carriers[0];

  return (
    <>
      <SEOHead
        title="Shenandoah Valley Internet Speed Test | Free Community Tool"
        description="Test your internet speed in the Shenandoah Valley, VA. Compare real community results and local providers including Shentel, Starlink, and T-Mobile."
        canonical={generateCanonicalUrl('/')}
        structuredData={homeStructuredData}
      />

      {/* Hero Section */}
      <section ref={heroSectionRef} className="speedtest-hero test-scroll-target">
        <h1 style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '6px',
          textAlign: 'center',
          margin: 0,
        }}>
          <span style={{
            fontFamily: "'Space Mono', monospace",
            fontWeight: 400,
            fontSize: 'clamp(0.7rem, 2vw, 0.85rem)',
            color: 'var(--accent-sky)',
            letterSpacing: '0.45em',
            textTransform: 'uppercase',
            marginRight: '-0.45em',
          }}>
            Shenandoah Valley
          </span>
          <span style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontWeight: 700,
            fontSize: 'clamp(1.7rem, 6vw, 2.5rem)',
            color: 'var(--text-primary)',
            letterSpacing: '0.18em',
            textTransform: 'uppercase',
            marginRight: '-0.18em',
            lineHeight: 1.1,
          }}>
            Internet Speed Test
          </span>
        </h1>

        {/* Server / latency line */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          fontFamily: "'Space Mono', monospace",
          fontSize: '0.72rem',
          letterSpacing: '0.06em',
          color: 'var(--text-secondary)',
          minHeight: 18,
        }}>
          <span style={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            background: 'var(--accent-signal)',
            boxShadow: '0 0 8px var(--accent-signal)',
            flexShrink: 0,
          }} />
          <span>
            Server: <span style={{ color: 'var(--accent-sky)' }}>{serverInfo?.serverCity ?? 'locating...'}</span>
          </span>
          {(state.livePing ?? serverInfo?.rttMs) != null && (
            <>
              <span style={{ color: 'var(--text-ghost)' }}>·</span>
              <span style={{ color: 'var(--accent-signal)' }}>
                {state.livePing ?? serverInfo?.rttMs} ms
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          className="run-speed-test-button"
          onClick={handleRunTest}
          disabled={isTesting}
          style={isTesting ? {
            background: `linear-gradient(90deg, #00FFB215 ${state.progress}%, transparent ${state.progress}%)`,
          } : undefined}
        >
          {buttonLabel}
        </button>

        {state.phase === 'error' && state.error && (
          <div role="alert" style={{
            background: '#FF444415',
            border: '1px solid #FF444430',
            borderRadius: '10px',
            padding: '14px 20px',
            maxWidth: '500px',
            textAlign: 'center',
          }}>
            <p style={{
              fontFamily: "'Sora', sans-serif",
              fontSize: '0.85rem',
              color: 'var(--accent-danger)',
            }}>
              {state.error}
            </p>
          </div>
        )}

        <div className="opacity-0-init animate-fade-in-up animate-delay-200" style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
          <SpeedGauge
            phase={state.phase}
            progress={state.progress}
            currentMbps={state.currentMbps}
            statusMessage={state.statusMessage}
            finalResult={state.result?.downloadMbps ?? undefined}
            livePing={state.livePing}
            liveDownload={state.liveDownload}
            liveUpload={state.liveUpload}
            pingSamples={state.pingSamples}
            downloadSamples={state.downloadSamples}
            uploadSamples={state.uploadSamples}
            ipAddress={state.ispInfo?.ip || serverInfo?.ip || null}
            ispLabel={
              state.detectedCarrier && state.detectedCarrier !== 'Other'
                ? formatCarrierShort(state.detectedCarrier)
                : state.ispInfo?.isp ?? null
            }
          />
        </div>

      </section>

      {/* ═══ "Why This Matters" Banner ═══ */}
      <section style={{
        padding: '48px 24px',
        borderTop: '1px solid var(--border-subtle)',
        borderBottom: '1px solid var(--border-subtle)',
      }}>
        <div style={{
          maxWidth: '900px',
          margin: '0 auto',
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '16px',
          padding: '40px 32px',
        }}>
          <h2 style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontWeight: 700,
            fontSize: 'clamp(1.3rem, 3vw, 1.8rem)',
            color: 'var(--text-primary)',
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
            marginBottom: '16px',
            textAlign: 'center',
          }}>
            ISP Maps <span style={{ color: 'var(--accent-danger)' }}>Lie</span>. Your Neighbors Don&apos;t.
          </h2>
          <p style={{
            fontFamily: "'Sora', sans-serif",
            fontSize: '0.9rem',
            fontWeight: 300,
            color: 'var(--text-secondary)',
            lineHeight: 1.7,
            textAlign: 'center',
            maxWidth: '650px',
            margin: '0 auto 28px',
          }}>
            Coverage maps are marketing tools, not ground truth. Every result on this map
            is from a real person, on a real connection, in a real location in the Valley.
            The more people test, the more accurate the picture becomes.
          </p>

          {/* Live stat chips */}
          <div style={{
            display: 'flex',
            justifyContent: 'center',
            gap: '16px',
            flexWrap: 'wrap',
          }}>
            {[
              { value: stats.totalTests, label: 'Tests Submitted', color: 'var(--accent-signal)' },
              { value: stats.communities, label: 'Communities', color: 'var(--accent-sky)' },
              { value: stats.carriers, label: 'Carriers Tracked', color: 'var(--accent-warn)' },
            ].map(chip => (
              <div key={chip.label} style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '10px 20px',
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '10px',
              }}>
                <span style={{
                  fontFamily: "'Space Mono', monospace",
                  fontSize: '1.2rem',
                  fontWeight: 700,
                  color: chip.color,
                }}>
                  {statsLoading ? '—' : chip.value.toLocaleString()}
                </span>
                <span style={{
                  fontFamily: "'Sora', sans-serif",
                  fontSize: '0.75rem',
                  color: 'var(--text-secondary)',
                  fontWeight: 300,
                }}>
                  {chip.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* The private result and community map share one scroll destination. */}
      <section ref={mapSectionRef} className="test-scroll-target" aria-label="Speed test results and community map">
        {completedResult && (
          <div className="test-map-summary">
            <div>
              <h2 ref={resultHeadingRef} tabIndex={-1}>Your test results</h2>
              <p>
                {state.townInfo
                  ? `Map area: ${state.townInfo.town}, ${state.townInfo.region}.`
                  : 'Your town couldn’t be identified; the map uses the Valley overview.'}
                {' '}{newResultId ? 'Result submitted to the community.'
                  : postableResult ? 'Nothing is posted unless you submit below.'
                  : 'This test couldn’t measure everything. Test again to share a complete result.'}
              </p>
            </div>
            <dl className="test-map-metrics">
              <div><dt>Download</dt><dd>{completedResult.downloadMbps === null ? 'Couldn’t measure' : `${completedResult.downloadMbps.toFixed(1)} Mbps`}</dd></div>
              <div><dt>Upload</dt><dd>{completedResult.uploadMbps === null ? 'Couldn’t measure' : `${completedResult.uploadMbps.toFixed(1)} Mbps`}</dd></div>
              <div><dt>Ping</dt><dd>{completedResult.pingMs === null ? 'Couldn’t measure' : `${completedResult.pingMs} ms`}</dd></div>
            </dl>
            <button className="test-map-retry" type="button" onClick={handleRetry}>Test again</button>
          </div>
        )}

        <div className="map-lb-grid">
          <div className="map-panel">
            <GlobeBoundary>
              <Suspense fallback={<p className="test-map-placeholder">Loading 3D community map…</p>}>
                <CesiumGlobe
                  newResultId={newResultId}
                  focusTarget={focusTarget}
                  testTown={completedResult ? state.townInfo : undefined}
                />
              </Suspense>
            </GlobeBoundary>
          </div>
          {postableResult && (
            <div className="test-map-post">
              <ResultCard
                result={postableResult}
                ispInfo={state.ispInfo}
                townInfo={state.townInfo}
                detectedCarrier={state.detectedCarrier}
                onRetry={handleRetry}
                onSubmitted={handleSubmitted}
                showSpeedStats={false}
              />
            </div>
          )}
          <div className="lb-panel">
            <Leaderboard onSelectResult={handleLeaderboardSelect} />
          </div>
        </div>
      </section>

      {/* ═══ Provider Leaderboard Widget ═══ */}
      <section style={{
        padding: '56px 24px',
        borderBottom: '1px solid var(--border-subtle)',
      }}>
        <div style={{ maxWidth: '1100px', margin: '0 auto' }}>
          <h2 style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontWeight: 700,
            fontSize: '1.5rem',
            color: 'var(--text-primary)',
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            textAlign: 'center',
            marginBottom: '8px',
          }}>
            Best Providers in the Valley
          </h2>
          <p style={{
            fontFamily: "'Sora', sans-serif",
            fontSize: '0.8rem',
            color: 'var(--text-ghost)',
            textAlign: 'center',
            marginBottom: '32px',
            fontWeight: 300,
          }}>
            Based on real community tests — not marketing claims
          </p>

          {carriersLoading ? (
            <div style={{ textAlign: 'center', padding: '40px' }}>
              <span style={{ fontFamily: "'Space Mono', monospace", fontSize: '0.75rem', color: 'var(--text-ghost)', letterSpacing: '0.1em' }}>LOADING...</span>
            </div>
          ) : carriers.length === 0 ? (
            <p style={{ textAlign: 'center', color: 'var(--text-ghost)', fontFamily: "'Sora', sans-serif", fontSize: '0.85rem' }}>
              No carrier data yet. Run a test to get started!
            </p>
          ) : (
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
              gap: '16px',
            }}>
              {carriers.map((c, i) => {
                const maxDownload = topCarrier?.avg_download ?? 1;
                const barWidth = (c.avg_download / maxDownload) * 100;
                return (
                  <div key={c.carrier} className="provider-card" style={{
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '12px',
                    padding: '24px 20px',
                    position: 'relative',
                    overflow: 'hidden',
                    animationDelay: `${i * 0.1}s`,
                  }}>
                    {/* Performance bar */}
                    <div className="animated-bar" style={{
                      position: 'absolute',
                      bottom: 0,
                      left: 0,
                      height: '3px',
                      background: getSpeedColor(c.avg_download),
                      opacity: 0.5,
                      borderRadius: '0 3px 0 0',
                      animationDelay: `${i * 0.1 + 0.3}s`,
                      '--target-width': `${barWidth}%`,
                    } as React.CSSProperties} />

                    <h3 style={{
                      fontFamily: "'Rajdhani', sans-serif",
                      fontWeight: 700,
                      fontSize: '1.1rem',
                      color: 'var(--text-primary)',
                      letterSpacing: '0.05em',
                      marginBottom: '12px',
                    }}>
                      {formatCarrierShort(c.carrier)}
                    </h3>

                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr 1fr',
                      gap: '8px',
                      marginBottom: '14px',
                    }}>
                      <div>
                        <div style={{ fontFamily: "'Space Mono', monospace", fontSize: '1.1rem', color: getSpeedColor(c.avg_download), fontWeight: 700 }}>
                          {c.avg_download}
                        </div>
                        <div style={{ fontFamily: "'Sora', sans-serif", fontSize: '0.65rem', color: 'var(--text-ghost)' }}>Avg Down</div>
                      </div>
                      <div>
                        <div style={{ fontFamily: "'Space Mono', monospace", fontSize: '1.1rem', color: 'var(--text-secondary)', fontWeight: 700 }}>
                          {c.avg_upload}
                        </div>
                        <div style={{ fontFamily: "'Sora', sans-serif", fontSize: '0.65rem', color: 'var(--text-ghost)' }}>Avg Up</div>
                      </div>
                      <div>
                        <div style={{ fontFamily: "'Space Mono', monospace", fontSize: '1.1rem', color: 'var(--accent-sky)', fontWeight: 700 }}>
                          {c.avg_ping}
                        </div>
                        <div style={{ fontFamily: "'Sora', sans-serif", fontSize: '0.65rem', color: 'var(--text-ghost)' }}>Ping (ms)</div>
                      </div>
                    </div>

                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}>
                      <span style={{
                        fontFamily: "'Sora', sans-serif",
                        fontSize: '0.7rem',
                        color: 'var(--accent-signal)',
                        background: '#00FFB210',
                        padding: '3px 10px',
                        borderRadius: '999px',
                        border: '1px solid #00FFB220',
                      }}>
                        {getBestForTag(c.avg_download)}
                      </span>
                      <span style={{
                        fontFamily: "'Space Mono', monospace",
                        fontSize: '0.65rem',
                        color: 'var(--text-ghost)',
                      }}>
                        {c.test_count} tests
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* ═══ Town Directory Widget ═══ */}
      <section style={{
        padding: '56px 24px',
        borderBottom: '1px solid var(--border-subtle)',
      }}>
        <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
          <h2 style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontWeight: 700,
            fontSize: '1.5rem',
            color: 'var(--text-primary)',
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            textAlign: 'center',
            marginBottom: '8px',
          }}>
            Speeds by Community
          </h2>
          <p style={{
            fontFamily: "'Sora', sans-serif",
            fontSize: '0.8rem',
            color: 'var(--text-ghost)',
            textAlign: 'center',
            marginBottom: '24px',
            fontWeight: 300,
          }}>
            Click any town for details
          </p>

          {/* Search */}
          <div style={{ maxWidth: '400px', margin: '0 auto 20px' }}>
            <input
              type="text"
              placeholder="Search towns..."
              value={townSearch}
              onChange={e => setTownSearch(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 16px',
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                color: 'var(--text-primary)',
                fontFamily: "'Sora', sans-serif",
                fontSize: '0.85rem',
                outline: 'none',
              }}
              onFocus={e => (e.currentTarget.style.borderColor = 'var(--accent-signal)')}
              onBlur={e => (e.currentTarget.style.borderColor = 'var(--border-subtle)')}
            />
          </div>

          {townsLoading ? (
            <div style={{ textAlign: 'center', padding: '40px' }}>
              <span style={{ fontFamily: "'Space Mono', monospace", fontSize: '0.75rem', color: 'var(--text-ghost)', letterSpacing: '0.1em' }}>LOADING...</span>
            </div>
          ) : towns.length === 0 ? (
            <p style={{ textAlign: 'center', color: 'var(--text-ghost)', fontFamily: "'Sora', sans-serif", fontSize: '0.85rem' }}>
              No town data yet. Run a test to get started!
            </p>
          ) : (
            <>
              {/* Table header */}
              <div className="town-dir-grid" style={{
                display: 'grid',
                gridTemplateColumns: '2fr 1fr 1fr 1.2fr 0.8fr 1.2fr',
                gap: '8px',
                padding: '14px 24px',
                background: 'var(--bg-elevated)',
                borderRadius: '10px 10px 0 0',
                borderBottom: '1px solid var(--border-subtle)',
              }}>
                {['Town', '↓ Down', '↑ Up', 'Top Provider', 'Tests', 'Last Tested'].map((h, i) => (
                  <span key={h} className={i >= 3 ? 'hide-on-mobile' : ''} style={{
                    fontFamily: "'Space Mono', monospace",
                    fontSize: '0.65rem',
                    color: 'var(--text-ghost)',
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                  }}>
                    {h}
                  </span>
                ))}
              </div>

              {/* Table rows */}
              {displayTowns.map(t => (
                <Link
                  key={t.town}
                  to={`/towns/${townToSlug(t.town, t.region)}`}
                  style={{ textDecoration: 'none' }}
                >
                  <div className="town-dir-grid" style={{
                    display: 'grid',
                    gridTemplateColumns: '2fr 1fr 1fr 1.2fr 0.8fr 1.2fr',
                    gap: '8px',
                    padding: '16px 24px',
                    borderBottom: '1px solid var(--border-subtle)',
                    transition: 'background 0.15s ease',
                    cursor: 'pointer',
                  }}
                    onMouseEnter={e => (e.currentTarget.style.background = 'var(--bg-elevated)')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <span style={{ fontFamily: "'Sora', sans-serif", fontSize: '0.85rem', color: 'var(--text-primary)' }}>
                      {t.town}
                    </span>
                    <span style={{ fontFamily: "'Space Mono', monospace", fontSize: '0.8rem', color: getSpeedColor(t.avg_download) }}>
                      {t.avg_download}
                    </span>
                    <span style={{ fontFamily: "'Space Mono', monospace", fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      {t.avg_upload}
                    </span>
                    <span className="hide-on-mobile" style={{ fontFamily: "'Sora', sans-serif", fontSize: '0.75rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.top_carrier ? formatCarrierShort(t.top_carrier) : '—'}
                    </span>
                    <span className="hide-on-mobile" style={{ fontFamily: "'Space Mono', monospace", fontSize: '0.75rem', color: 'var(--text-ghost)' }}>
                      {t.test_count}
                    </span>
                    <span className="hide-on-mobile" style={{ fontFamily: "'Sora', sans-serif", fontSize: '0.7rem', color: 'var(--text-ghost)' }}>
                      {new Date(t.last_tested).toLocaleDateString()}
                    </span>
                  </div>
                </Link>
              ))}

              {filteredTowns.length > displayTowns.length && (
                <div style={{ textAlign: 'center', padding: '16px' }}>
                  <Link
                    to="/towns"
                    style={{
                      fontFamily: "'Sora', sans-serif",
                      fontSize: '0.85rem',
                      color: 'var(--accent-signal)',
                      textDecoration: 'none',
                    }}
                  >
                    View all {filteredTowns.length} communities →
                  </Link>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* Search-visible FAQ content that matches the FAQPage structured data. */}
      <section style={{
        padding: '64px 24px',
        borderTop: '1px solid var(--border-subtle)',
        borderBottom: '1px solid var(--border-subtle)',
        background: 'var(--bg-surface)',
      }}>
        <div style={{ maxWidth: '900px', margin: '0 auto' }}>
          <h2 style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontWeight: 700,
            fontSize: 'clamp(1.4rem, 3vw, 2rem)',
            color: 'var(--text-primary)',
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            textAlign: 'center',
            marginBottom: '10px',
          }}>
            Shenandoah Valley Speed Test FAQ
          </h2>
          <p style={{
            fontFamily: "'Sora', sans-serif",
            fontSize: '0.85rem',
            color: 'var(--text-ghost)',
            textAlign: 'center',
            marginBottom: '32px',
          }}>
            Quick answers about local providers, speed results, and community data.
          </p>

          <div style={{ display: 'grid', gap: '14px' }}>
            {HOME_FAQS.map((faq) => (
              <details
                key={faq.question}
                style={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '18px 20px',
                }}
              >
                <summary style={{
                  cursor: 'pointer',
                  fontFamily: "'Rajdhani', sans-serif",
                  fontWeight: 700,
                  fontSize: '1rem',
                  color: 'var(--text-primary)',
                  letterSpacing: '0.02em',
                }}>
                  {faq.question}
                </summary>
                <p style={{
                  fontFamily: "'Sora', sans-serif",
                  fontSize: '0.85rem',
                  fontWeight: 300,
                  color: 'var(--text-secondary)',
                  lineHeight: 1.75,
                  marginTop: '12px',
                }}>
                  {faq.answer}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <style>{`
        @keyframes slideUpFade {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes loadBar {
          from { width: 0; }
          to { width: var(--target-width); }
        }
        .provider-card {
          animation: slideUpFade 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards;
          opacity: 0;
          transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.3s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.3s ease;
        }
        .provider-card:hover {
          transform: translateY(-4px) scale(1.02);
          box-shadow: 0 12px 30px rgba(0,0,0,0.5);
          border-color: var(--accent-signal) !important;
          z-index: 10;
        }
        .animated-bar {
          animation: loadBar 1.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
          width: 0;
        }
        .test-scroll-target { scroll-margin-top: 88px; }
        .test-map-summary {
          display: flex; align-items: center; justify-content: space-between;
          flex-wrap: wrap; gap: 12px 24px; padding: 12px 16px;
          background: var(--bg-surface); border-block: 1px solid var(--border-subtle);
        }
        .test-map-summary h2 { margin: 0; color: var(--text-primary); font: 700 1.4rem 'Rajdhani', sans-serif; }
        .test-map-summary p { margin: 4px 0 0; color: var(--text-secondary); font: 0.75rem/1.4 'Sora', sans-serif; }
        .test-map-metrics { display: flex; gap: 8px 16px; flex-wrap: wrap; margin: 0; }
        .test-map-metrics dt { color: var(--text-secondary); font: 0.7rem 'Sora', sans-serif; }
        .test-map-metrics dd { margin: 4px 0 0; color: var(--accent-signal); font: 700 1rem 'Rajdhani', sans-serif; }
        .test-map-retry {
          min-height: 44px; padding: 6px 14px; border: 1px solid var(--border-subtle);
          border-radius: 8px; background: var(--bg-elevated); color: var(--text-primary); cursor: pointer;
        }
        .test-map-retry:focus-visible { outline: 2px solid var(--accent-signal); outline-offset: 2px; }
        .test-map-placeholder {
          display: grid; place-items: center; height: 100%; margin: 0; text-align: center;
          color: var(--text-secondary); font: 0.85rem 'Space Mono', monospace;
        }
        .test-map-post {
          grid-column: 1 / -1; padding: 16px; border-top: 1px solid var(--border-subtle);
        }
        .map-lb-grid {
          display: grid; grid-template-columns: 60% 40%; grid-template-rows: 600px;
          border-bottom: 1px solid var(--border-subtle);
        }
        .map-panel, .lb-panel { min-height: 0; min-width: 0; height: 100%; padding: 16px; }
        .map-panel { border-right: 1px solid var(--border-subtle); }
        .lb-panel { grid-column: 2; grid-row: 1; overflow: hidden; }
        @media (max-width: 768px) {
          .map-lb-grid {
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: auto;
          }
          .map-panel {
            height: 360px;
            padding: 8px;
            border-right: none;
            border-bottom: 1px solid var(--border-subtle);
          }
          .lb-panel {
            grid-column: auto;
            grid-row: auto;
            height: 500px;
          }
          .hide-on-mobile {
            display: none !important;
          }
          .town-dir-grid {
            grid-template-columns: 2fr 1.2fr 1fr !important;
            padding-left: 14px !important;
            padding-right: 14px !important;
          }
        }
      `}</style>
    </>
  );
}
