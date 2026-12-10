import { useEffect, useState } from 'react';
import { metricsApi } from '../api';
import ColumnChart from '../components/ColumnChart';
import ErrorMessage from '../components/ErrorMessage';

// Analytics dashboard: calls and server errors per service (counted by the gateway) and AI usage
// (from the LLM service). It asks again every few seconds while the tab is visible.

const POLL_MS = 5000;

// Fixed colour per service, so a service keeps its colour whatever the others do.
const SERVICE_COLORS = {
  user: 'var(--series-1)',
  trip: 'var(--series-2)',
  flight: 'var(--series-3)',
  hotel: 'var(--series-4)',
  carRental: 'var(--series-5)',
  search: 'var(--series-6)',
  llm: 'var(--series-7)',
};

const OUTCOMES = [
  { key: 'llm', label: 'Answered by the model', color: 'var(--status-good)', icon: '✓' },
  { key: 'stub', label: 'Mock mode answer', color: 'var(--status-neutral)', icon: '○' },
  { key: 'fallback', label: 'Rule-based fallback', color: 'var(--status-warning)', icon: '!' },
  { key: 'failed', label: 'Failed', color: 'var(--status-critical)', icon: '✕' },
];

const FEATURE_LABELS = {
  advice: 'Chat assistant (tool-calling chain)',
  'trip-notes': 'Pre-trip notes (fixed chain)',
};

const num = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const big = (v) => (v >= 10000 ? compact.format(v) : num.format(v));
const pct = (v) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;
const ms = (v) => (v == null ? '–' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const since = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function usePolling(paused) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (paused) return undefined;
    let stopped = false;
    let timer;
    const tick = async () => {
      if (!document.hidden) {
        try {
          const metrics = await metricsApi.get();
          if (stopped) return;
          setData(metrics);
          setError(null);
        } catch (err) {
          if (stopped) return;
          setError(err);
        }
      }
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [paused]);

  return { data, error };
}

function StatTile({ label, value, detail, status }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        {status && <span className={`status-icon status-${status}`} aria-hidden="true">{status === 'critical' ? '✕' : '✓'}</span>}
        {value}
      </div>
      {detail && <div className="stat-detail muted small">{detail}</div>}
    </div>
  );
}

function ErrorRate({ rate, errors }) {
  if (!errors) return <span className="muted">0%</span>;
  return (
    <span className="status-pill">
      <span className="status-icon status-critical" aria-hidden="true">!</span>
      {pct(rate)}
    </span>
  );
}

function TrafficSection({ metrics }) {
  const [view, setView] = useState('requests');
  const { services, bucketSeconds, windowSeconds } = metrics;
  const minutes = windowSeconds / 60;
  const series = services.map((s) => ({ key: s.name, label: s.label, color: SERVICE_COLORS[s.name] }));
  const points = services[0].series.map((p, i) => ({
    t: p.t,
    values: Object.fromEntries(services.map((s) => [s.name, s.series[i][view]])),
  }));

  return (
    <section className="card dash-card">
      <div className="card-header">
        <div>
          <h2>{view === 'requests' ? 'Calls' : 'Server errors'} per {bucketSeconds} seconds, by service</h2>
          <p className="muted small">
            Every call the gateway makes to a service: REST requests it forwards, GraphQL resolver calls and login checks
            (this page's own refresh adds one User login check every {POLL_MS / 1000} seconds).
            {view === 'errors' && ' Errors are 5xx answers, timeouts and services that are down; a 4xx is not counted.'}
          </p>
        </div>
        <div className="segmented" role="group" aria-label="What to chart">
          <button type="button" aria-pressed={view === 'requests'} onClick={() => setView('requests')}>Calls</button>
          <button type="button" aria-pressed={view === 'errors'} onClick={() => setView('errors')}>Server errors</button>
        </div>
      </div>

      <ColumnChart
        points={points}
        series={series}
        bucketSeconds={bucketSeconds}
        label={`${view === 'requests' ? 'Calls' : 'Server errors'} per ${bucketSeconds} seconds for the last ${minutes} minutes, stacked by service`}
      />

      <div className="table-scroll">
        <table className="dash-table">
          <caption className="muted small">Last {minutes} minutes, and totals since the gateway started ({since(metrics.since)})</caption>
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col" className="num">Calls</th>
              <th scope="col" className="num">Per minute</th>
              <th scope="col" className="num">Error rate</th>
              <th scope="col" className="num">Avg latency</th>
              <th scope="col" className="num">p95 latency</th>
              <th scope="col" className="num">Total calls</th>
              <th scope="col" className="num">Total errors</th>
              <th scope="col" className="num" title="4xx answers: the client's mistake, so not errors">Total 4xx</th>
            </tr>
          </thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.name}>
                <th scope="row"><span className="legend-swatch" style={{ background: SERVICE_COLORS[s.name] }} />{s.label}</th>
                <td className="num">{num.format(s.requests)}</td>
                <td className="num">{(s.requests / minutes).toFixed(1)}</td>
                <td className="num"><ErrorRate rate={s.errorRate} errors={s.errors} /></td>
                <td className="num">{ms(s.avgMs)}</td>
                <td className="num">{ms(s.p95Ms)}</td>
                <td className="num">{num.format(s.totalRequests)}</td>
                <td className="num">{num.format(s.totalErrors)}</td>
                <td className="num">{num.format(s.totalClientErrors)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function OutcomeBar({ outcomes, total }) {
  if (!total) return <p className="muted small">No AI requests yet. Ask the chat assistant or open a trip's pre-trip notes.</p>;
  return (
    <div>
      <div
        className="segment-bar"
        role="img"
        aria-label={OUTCOMES.map((o) => `${o.label}: ${outcomes[o.key]}`).join(', ')}
      >
        {OUTCOMES.filter((o) => outcomes[o.key] > 0).map((o) => (
          <span key={o.key} style={{ flexGrow: outcomes[o.key], background: o.color }} title={`${o.label}: ${outcomes[o.key]}`} />
        ))}
      </div>
      <ul className="outcome-legend">
        {OUTCOMES.map((o) => (
          <li key={o.key}>
            <span className="outcome-icon" style={{ background: o.color }} aria-hidden="true">{o.icon}</span>
            <span>{o.label}</span>
            <strong>{num.format(outcomes[o.key])}</strong>
            <span className="muted small">{pct(outcomes[o.key] / total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AiSection({ ai, aiError, bucketSeconds }) {
  if (!ai) {
    return (
      <section className="card dash-card">
        <h2>AI usage</h2>
        <div className="alert alert-error" role="alert">{aiError || 'AI usage is not available.'}</div>
      </section>
    );
  }
  const points = ai.series.map((p) => ({ t: p.t, values: { tokens: p.tokens } }));
  const failedCalls = ai.modelCalls.failed;

  return (
    <section className="card dash-card">
      <div className="card-header">
        <div>
          <h2>AI usage</h2>
          <p className="muted small">
            Model <code>{ai.model}</code> · since the LLM service started ({since(ai.since)})
          </p>
        </div>
      </div>

      <div className="stat-row">
        <StatTile label="Requests" value={num.format(ai.requests)} detail={`${num.format(ai.modelCalls.total)} model calls`} />
        <StatTile label="Average answer time" value={ms(ai.avgMs)} detail={`p95 ${ms(ai.p95Ms)}`} />
        <StatTile
          label="Tokens used"
          value={big(ai.tokens.total)}
          detail={`${big(ai.tokens.prompt)} prompt · ${big(ai.tokens.completion)} completion`}
        />
        <StatTile
          label="Failed model calls"
          value={num.format(failedCalls)}
          status={failedCalls ? 'critical' : undefined}
          detail={`${ai.modelCalls.rateLimited} rate-limited (429) · ${ai.modelCalls.timeout} timed out · ${ai.modelCalls.other} other`}
        />
      </div>

      <h3 className="dash-subhead">How requests were answered</h3>
      <OutcomeBar outcomes={ai.outcomes} total={ai.requests} />
      {ai.validation && (
        <p className="muted small validation-line">
          <strong>Output validation (zod):</strong> {num.format(ai.validation.invalid)} invalid{' '}
          {ai.validation.invalid === 1 ? 'reply' : 'replies'} · {num.format(ai.validation.retried)} retried ·{' '}
          {num.format(ai.validation.recovered)} fixed by the retry
        </p>
      )}

      <h3 className="dash-subhead">Tokens per {bucketSeconds} seconds</h3>
      <ColumnChart
        points={points}
        series={[{ key: 'tokens', label: 'Tokens', color: 'var(--series-1)' }]}
        bucketSeconds={bucketSeconds}
        label={`Tokens used per ${bucketSeconds} seconds for the last 10 minutes`}
      />

      <div className="table-scroll">
        <table className="dash-table">
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col" className="num">Requests</th>
              <th scope="col" className="num">By model</th>
              <th scope="col" className="num">Mock</th>
              <th scope="col" className="num">Fallback</th>
              <th scope="col" className="num">Failed</th>
              <th scope="col" className="num">Avg time</th>
              <th scope="col" className="num">Tokens</th>
            </tr>
          </thead>
          <tbody>
            {ai.features.map((f) => (
              <tr key={f.feature}>
                <th scope="row">{FEATURE_LABELS[f.feature] || f.feature}</th>
                <td className="num">{num.format(f.requests)}</td>
                <td className="num">{num.format(f.outcomes.llm)}</td>
                <td className="num">{num.format(f.outcomes.stub)}</td>
                <td className="num">{num.format(f.outcomes.fallback)}</td>
                <td className="num">{num.format(f.outcomes.failed)}</td>
                <td className="num">{ms(f.avgMs)}</td>
                <td className="num">{num.format(f.tokens)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function DashboardPage() {
  const [paused, setPaused] = useState(false);
  const { data, error } = usePolling(paused);

  const calls = data ? data.services.reduce((sum, s) => sum + s.requests, 0) : 0;
  const errors = data ? data.services.reduce((sum, s) => sum + s.errors, 0) : 0;
  const minutes = data ? data.windowSeconds / 60 : 10;

  return (
    <div className="page dash">
      <div className="page-header">
        <div>
          <p className="eyebrow">Analytics</p>
          <h1>System dashboard</h1>
          <p className="muted live-line">
            <span className={`live-dot${paused ? ' is-paused' : ''}`} aria-hidden="true" />
            {paused ? 'Paused' : `Live · every ${POLL_MS / 1000} seconds`}
            {data && ` · updated ${clock(data.generatedAt)}`}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPaused((p) => !p)}>
          {paused ? 'Resume' : 'Pause'}
        </button>
      </div>

      {error && !data && <ErrorMessage error={error} />}
      {error && data && (
        <div className="alert alert-error" role="alert">
          Couldn't refresh ({error.message}). Showing the numbers from {clock(data.generatedAt)}.
        </div>
      )}
      {!data && !error && <div className="page-loading">Loading the dashboard…</div>}

      {data && (
        <div className={`dash-body${error ? ' dash-stale' : ''}`}>
          <div className="stat-row">
            <StatTile label={`Calls, last ${minutes} minutes`} value={big(calls)} detail={`${(calls / minutes).toFixed(1)} per minute`} />
            <StatTile
              label="Server error rate"
              value={calls ? pct(errors / calls) : '0%'}
              status={errors ? 'critical' : 'good'}
              detail={`${num.format(errors)} server ${errors === 1 ? 'error' : 'errors'} in ${num.format(calls)} calls`}
            />
            <StatTile label="AI requests" value={data.ai ? num.format(data.ai.requests) : '–'} detail="since the LLM service started" />
            <StatTile label="AI tokens" value={data.ai ? big(data.ai.tokens.total) : '–'} detail="since the LLM service started" />
          </div>
          <TrafficSection metrics={data} />
          <AiSection ai={data.ai} aiError={data.aiError} bucketSeconds={data.bucketSeconds} />
        </div>
      )}
    </div>
  );
}
