import http from 'k6/http';
import { check } from 'k6';

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8080/api/v1').replace(/\/+$/, '');
export const DEFAULT_PASSWORD = __ENV.PERF_PASSWORD || 'stownest123';

export function buildHeaders(token, householdId) {
  const headers = {
    'Content-Type': 'application/json'
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (householdId !== undefined && householdId !== null) {
    headers['X-Household-Id'] = String(householdId);
  }
  return headers;
}

export function loginUser(username, password = DEFAULT_PASSWORD, deviceType = 'WEB') {
  const res = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ username, password, deviceType }),
    { headers: buildHeaders() }
  );

  const ok = check(res, {
    'login status 200': (r) => r.status === 200
  });
  if (!ok) {
    throw new Error(`Login failed for ${username}: status=${res.status} body=${res.body}`);
  }
  const body = res.json();
  if (!body || body.code !== 'OK' || !body.data?.token) {
    throw new Error(`Invalid login response for ${username}: ${res.body}`);
  }
  return body.data;
}

export function buildUserPool(count = 10) {
  const pool = [];
  for (let i = 1; i <= count; i += 1) {
    const username = i <= 3 && __ENV.USE_SEED_ACCOUNTS === 'true'
      ? ['demo', 'mom', 'dad'][i - 1]
      : `perf_user_${i}`;
    const auth = loginUser(username);
    pool.push({
      username,
      token: auth.token,
      userId: auth.userId,
      householdId: auth.defaultHouseholdId || (2000 + i)
    });
  }
  return pool;
}

export function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
