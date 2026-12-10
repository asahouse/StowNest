import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';
import { buildHeaders, loginUser, BASE_URL } from './lib/auth.js';

const aiAccepted200 = new Counter('stownest_ai_accepted_200');
const aiThrottled429 = new Counter('stownest_ai_throttled_429');
const aiUnexpectedStatus = new Counter('stownest_ai_unexpected_status');

const MINUTE_LIMIT = Number(__ENV.AI_MINUTE_LIMIT || 10);
const TOTAL_BURST = Number(__ENV.AI_BURST_REQUESTS || 25);

export const options = {
  scenarios: {
    burst_minute_window: {
      executor: 'shared-iterations',
      vus: 20,
      iterations: TOTAL_BURST,
      maxDuration: '30s'
    }
  },
  thresholds: {
    stownest_ai_unexpected_status: ['count==0'],
    stownest_ai_accepted_200: [`count<=${MINUTE_LIMIT}`],
    stownest_ai_throttled_429: [`count>=${Math.max(0, TOTAL_BURST - MINUTE_LIMIT)}`]
  }
};

export function setup() {
  const username = __ENV.AI_LIMIT_TEST_USER || 'demo';
  const auth = loginUser(username);
  const householdId = auth.defaultHouseholdId || 1001;
  return {
    token: auth.token,
    householdId,
    compartmentId: Number(__ENV.TEST_COMPARTMENT_ID || 10003)
  };
}

export default function (data) {
  const res = http.post(
    `${BASE_URL}/households/${data.householdId}/ai/photo-scan`,
    JSON.stringify({
      compartmentId: data.compartmentId,
      hintText: '药箱抽屉'
    }),
    {
      headers: buildHeaders(data.token, data.householdId),
      tags: { endpoint: 'ai_photo_scan_ratelimit' }
    }
  );

  if (res.status === 200) {
    aiAccepted200.add(1);
  } else if (res.status === 429) {
    aiThrottled429.add(1);
    check(res, {
      '429 includes Retry-After or rate limit body': (r) =>
        Boolean(r.headers['Retry-After']) || (typeof r.body === 'string' && r.body.length > 0)
    });
  } else {
    aiUnexpectedStatus.add(1);
  }
}
