import { execSync } from 'child_process';
import request from 'supertest';

const BASE_URL =
  process.env.CLOUD_RUN_URL ||
  'https://weather-service-287683122914.us-central1.run.app';

describe('Weather API (Cloud Run)', () => {
  let idToken: string;

  beforeAll(() => {
    idToken = execSync(`gcloud auth print-identity-token`, {
      encoding: 'utf-8',
    }).trim();
  });

  it('responds to health check', async () => {
    const res = await request(BASE_URL)
      .get('/health')
      .set('Authorization', `Bearer ${idToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok' });
  });

  it('returns canonical weather payload on GET /weather', async () => {
    const res = await request(BASE_URL)
      .get('/weather')
      .set('Authorization', `Bearer ${idToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('current.temperature');
    expect(res.body).toHaveProperty('current.windspeed');
    expect(res.body).toHaveProperty('current.weathercode');
    const body = res.body as { forecast?: unknown };
    expect(Array.isArray(body.forecast)).toBe(true);
  });

  it('rejects invalid city query parameter', async () => {
    const res = await request(BASE_URL)
      .get('/weather?city=<script>')
      .set('Authorization', `Bearer ${idToken}`);
    expect(res.status).toBe(400);
  });
});
