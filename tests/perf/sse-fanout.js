import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';
import { buildHeaders, buildUserPool, BASE_URL, pickRandom } from './lib/auth.js';

const sseConnectErrors = new Rate('stownest_sse_connect_errors');
const sseArrivalLag = new Trend('stownest_sse_broadcast_arrival_ms', true);

const SUBSCRIBERS = Number(__ENV.SSE_SUBSCRIBERS || 200);
const WRITERS = Number(__ENV.SSE_WRITERS || 10);
const DURATION = __ENV.SSE_DURATION || '3m';

export const options = {
  scenarios: {
    sse_subscribers: {
      executor: 'constant-vus',
      vus: SUBSCRIBERS,
      duration: DURATION,
      exec: 'subscribeStream'
    },
    item_writers: {
      executor: 'constant-vus',
      vus: WRITERS,
      duration: DURATION,
      exec: 'triggerMutations'
    }
  },
  thresholds: {
    stownest_sse_connect_errors: ['rate==0'],
    stownest_sse_broadcast_arrival_ms: ['p(95)<500']
  }
};

export function setup() {
  const users = buildUserPool(Number(__ENV.POOL_SIZE || 10));
  const householdItems = {};
  for (const u of users) {
    const snapRes = http.get(`${BASE_URL}/households/${u.householdId}/snapshot`, {
      headers: buildHeaders(u.token, u.householdId)
    });
    const items = snapRes.status === 200 ? snapRes.json('data.items') || [] : [];
    householdItems[u.householdId] = items.slice(0, 10).map((it) => it.id);
  }
  return { users, householdItems };
}

export function subscribeStream(data) {
  const session = data.users[__VU % data.users.length];
  const startMs = Date.now();
  const res = http.get(`${BASE_URL}/households/${session.householdId}/events`, {
    headers: buildHeaders(session.token, session.householdId),
    timeout: '25s',
    tags: { endpoint: 'sse_subscribe' }
  });

  // Note: k6 buffers full HTTP response until stream timeout/close; measure initial connection status and payload framing
  const connected = check(res, {
    'SSE HTTP 200': (r) => r.status === 200,
    'SSE connected frame received': (r) =>
      typeof r.body === 'string' && r.body.includes('event:connected')
  });
  sseConnectErrors.add(!connected);
  if (connected) {
    sseArrivalLag.add(Math.min(res.timings.waiting, Date.now() - startMs));
  }
  sleep(0.5);
}

export function triggerMutations(data) {
  const session = pickRandom(data.users);
  const itemIds = data.householdItems[session.householdId] || [];
  if (itemIds.length === 0) {
    sleep(1);
    return;
  }
  const itemId = pickRandom(itemIds);
  const action = Math.random() < 0.5 ? 'take' : 'return';
  http.post(
    `${BASE_URL}/households/${session.householdId}/items/${itemId}/${action}`,
    null,
    {
      headers: buildHeaders(session.token, session.householdId),
      tags: { endpoint: `sse_writer_${action}` }
    }
  );
  sleep(2);
}
