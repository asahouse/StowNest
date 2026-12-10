import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';
import { buildHeaders, buildUserPool, BASE_URL, pickRandom } from './lib/auth.js';

const searchDuration = new Trend('stownest_hybrid_search_ms', true);
const searchErrors = new Rate('stownest_hybrid_search_errors');

const HOT_TERMS = ['药', '电池', '羽绒服', '咖啡', '面粉', '创可贴'];
const COLD_TERMS = ['露营强光手电', '数据线', '火星探测器', '备用滤芯'];

export const options = {
  stages: [
    { duration: '30s', target: 20 },
    { duration: '1m30s', target: 50 },
    { duration: '2m', target: 100 },
    { duration: '30s', target: 0 }
  ],
  thresholds: {
    stownest_hybrid_search_errors: ['rate<0.001'],
    stownest_hybrid_search_ms: ['p(95)<250', 'p(99)<500'],
    http_req_failed: ['rate<0.001']
  }
};

export function setup() {
  return { users: buildUserPool(Number(__ENV.POOL_SIZE || 10)) };
}

export default function (data) {
  const session = pickRandom(data.users);
  const q = Math.random() < 0.7 ? pickRandom(HOT_TERMS) : pickRandom(COLD_TERMS);

  const res = http.get(
    `${BASE_URL}/households/${session.householdId}/items/search?q=${encodeURIComponent(q)}`,
    {
      headers: buildHeaders(session.token, session.householdId),
      tags: { endpoint: 'hybrid_search' }
    }
  );

  searchDuration.add(res.timings.duration);
  const ok = check(res, {
    'search HTTP 200': (r) => r.status === 200,
    'search body code OK': (r) => {
      try {
        return r.json('code') === 'OK' && Array.isArray(r.json('data'));
      } catch (_e) {
        return false;
      }
    }
  });
  searchErrors.add(!ok);
  sleep(0.2);
}
