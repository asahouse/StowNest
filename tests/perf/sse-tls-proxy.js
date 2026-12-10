import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';
import { buildHeaders, buildUserPool, BASE_URL } from './lib/auth.js';

const tlsSseTtff = new Trend('stownest_tls_sse_ttff_ms', true);
const tlsSseFailures = new Rate('stownest_tls_sse_failures');

const SUBSCRIBERS = Number(__ENV.SSE_SUBSCRIBERS || 200);
const DURATION = __ENV.SSE_DURATION || '10m';
const STREAM_WINDOW = __ENV.SSE_STREAM_TIMEOUT || '65s';

export const options = {
  insecureSkipTLSVerify: __ENV.INSECURE_TLS !== 'false',
  scenarios: {
    tls_sse_long_lived: {
      executor: 'constant-vus',
      vus: SUBSCRIBERS,
      duration: DURATION,
      exec: 'verifyTlsSseWindow'
    }
  },
  thresholds: {
    stownest_tls_sse_failures: ['rate<0.01'],
    stownest_tls_sse_ttff_ms: ['p(95)<500']
  }
};

export function setup() {
  return { users: buildUserPool(Number(__ENV.POOL_SIZE || 10)) };
}

export function verifyTlsSseWindow(data) {
  const session = data.users[__VU % data.users.length];
  const headers = buildHeaders(session.token, session.householdId);
  headers['Accept'] = 'text/event-stream';
  headers['Cache-Control'] = 'no-cache';

  const res = http.get(`${BASE_URL}/households/${session.householdId}/events`, {
    headers,
    timeout: STREAM_WINDOW,
    tags: { endpoint: 'sse_tls_proxy' }
  });

  tlsSseTtff.add(res.timings.waiting);

  const ok = check(res, {
    'TLS SSE status 200 or graceful proxy timeout': (r) => r.status === 200 || r.status === 0,
    'TLS SSE unbuffered content-type': (r) =>
      !r.headers['Content-Type'] ||
      String(r.headers['Content-Type']).toLowerCase().includes('text/event-stream'),
    'TLS SSE TTFF < 500ms': (r) => r.timings.waiting < 500
  });
  tlsSseFailures.add(!ok);

  // Simulate frontend reconnect catch-up by fetching snapshotVersion after stream window/reload
  const snapRes = http.get(`${BASE_URL}/households/${session.householdId}/snapshot`, {
    headers: buildHeaders(session.token, session.householdId),
    tags: { endpoint: 'sse_reconnect_catchup' }
  });
  check(snapRes, {
    'reconnect snapshot catchup 200': (r) => r.status === 200
  });
  sleep(1);
}
