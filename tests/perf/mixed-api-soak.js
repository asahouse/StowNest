import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';
import { buildHeaders, buildUserPool, BASE_URL, pickRandom } from './lib/auth.js';

const unexpectedErrors = new Rate('stownest_soak_unexpected_errors');

export const options = {
  vus: Number(__ENV.SOAK_VUS || 60),
  duration: __ENV.SOAK_DURATION || '30m',
  thresholds: {
    stownest_soak_unexpected_errors: ['rate<0.005'],
    http_req_duration: ['p(95)<400']
  }
};

export function setup() {
  const users = buildUserPool(Number(__ENV.POOL_SIZE || 10));
  const householdMeta = {};
  for (const u of users) {
    const snapRes = http.get(`${BASE_URL}/households/${u.householdId}/snapshot`, {
      headers: buildHeaders(u.token, u.householdId)
    });
    const data = snapRes.status === 200 ? snapRes.json('data') : null;
    const rooms = data?.rooms || [];
    const compIds = rooms.flatMap((r) =>
      (r.furnitures || []).flatMap((f) => (f.compartments || []).map((c) => Number(c.id)))
    );
    const itemIds = (data?.items || []).map((it) => it.id);
    householdMeta[u.householdId] = { compIds, itemIds };
  }
  return { users, householdMeta };
}

export default function (data) {
  const session = pickRandom(data.users);
  const meta = data.householdMeta[session.householdId] || { compIds: [], itemIds: [] };
  const headers = buildHeaders(session.token, session.householdId);
  const r = Math.random();

  let res;
  let allowedStatuses = [200];

  if (r < 0.40) {
    // 40% read snapshot
    res = http.get(`${BASE_URL}/households/${session.householdId}/snapshot`, {
      headers,
      tags: { op: 'snapshot' }
    });
  } else if (r < 0.65) {
    // 25% hybrid search
    const q = pickRandom(['药', '电池', '羽绒服', '咖啡']);
    res = http.get(
      `${BASE_URL}/households/${session.householdId}/items/search?q=${encodeURIComponent(q)}`,
      { headers, tags: { op: 'search' } }
    );
  } else if (r < 0.85 && meta.itemIds.length > 0) {
    // 20% take / return (409 expected under concurrent contention)
    const itemId = pickRandom(meta.itemIds);
    const action = Math.random() < 0.5 ? 'take' : 'return';
    allowedStatuses = [200, 409];
    res = http.post(
      `${BASE_URL}/households/${session.householdId}/items/${itemId}/${action}`,
      null,
      { headers, tags: { op: `item_${action}` } }
    );
  } else if (r < 0.95 && meta.compIds.length > 0) {
    // 10% AI scan (429 allowed when rate limiter kicks in)
    allowedStatuses = [200, 429];
    res = http.post(
      `${BASE_URL}/households/${session.householdId}/ai/photo-scan`,
      JSON.stringify({
        compartmentId: pickRandom(meta.compIds),
        hintText: '药箱抽屉'
      }),
      { headers, tags: { op: 'ai_scan' } }
    );
  } else {
    // 5% S3 media presign
    res = http.post(
      `${BASE_URL}/households/${session.householdId}/media/presign`,
      JSON.stringify({ filename: `soak-${__VU}-${__ITER}.jpg`, contentType: 'image/jpeg' }),
      { headers, tags: { op: 'media_presign' } }
    );
  }

  const ok = check(res, {
    'status within allowed contract': (resp) => allowedStatuses.includes(resp.status)
  });
  unexpectedErrors.add(!ok);
  sleep(0.5);
}
