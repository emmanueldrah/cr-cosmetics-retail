import http from 'k6/http'
import { check, sleep } from 'k6'

// Run only against a dedicated Neon/Vercel staging deployment with a seeded
// test tenant. Do not run this against live retail data.
export const options = {
  scenarios: {
    concurrent_staff: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 10000),
      duration: __ENV.DURATION || '2m',
      gracefulStop: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1000', 'p(99)<2500'],
  },
}

const baseUrl = (__ENV.BASE_URL || '').replace(/\/$/, '')
const email = __ENV.TEST_EMAIL
const password = __ENV.TEST_PASSWORD

export function setup() {
  if (!baseUrl || !email || !password) throw new Error('Set BASE_URL, TEST_EMAIL, and TEST_PASSWORD for a staging account.')
  const response = http.post(`${baseUrl}/api/auth/login`, JSON.stringify({ email, password }), { headers: { 'content-type': 'application/json' } })
  check(response, { 'staging login succeeded': (r) => r.status === 200 })
  return { cookie: response.headers['Set-Cookie'] }
}

export default function (data) {
  const response = http.get(`${baseUrl}/api/catalog?limit=50`, { headers: { Cookie: data.cookie } })
  check(response, { 'catalog read is healthy': (r) => r.status === 200 })
  sleep(Math.random() * 2)
}
