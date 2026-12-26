import { WeatherGateway } from './weather.gateway';
import { WeatherService } from './weather.service';
import type { WeatherPayload } from './weather.types';

const SAMPLE_PAYLOAD: WeatherPayload = {
  location: {
    id: 'benito-juarez-mx',
    name: 'Benito Juarez, MX',
    latitude: 19.385,
    longitude: -99.1631,
    timezone: 'America/Mexico_City',
  },
  current: {
    temperature: 21,
    windspeed: 9,
    weathercode: 0,
    observedAt: '2026-12-26T18:00:00.000Z',
  },
  forecast: [],
  fetchedAt: '2026-12-26T18:00:00.000Z',
};

function createMockClient() {
  const handlers: Record<string, (...args: any[]) => void> = {};
  return {
    readyState: 1, // OPEN
    send: jest.fn(),
    close: jest.fn(),
    ping: jest.fn(),
    terminate: jest.fn(),
    on: jest.fn((event: string, cb: (...args: any[]) => void) => {
      handlers[event] = cb;
    }),
    emitEvent: (event: string, ...args: any[]) => handlers[event]?.(...args),
  };
}

describe('WeatherGateway', () => {
  let gateway: WeatherGateway;
  let weatherService: { getWeatherData: jest.Mock };

  beforeEach(() => {
    weatherService = {
      getWeatherData: jest.fn().mockResolvedValue(SAMPLE_PAYLOAD),
    };
    gateway = new WeatherGateway(weatherService as unknown as WeatherService);
    gateway.server = { clients: new Set() } as any;
  });

  afterEach(() => {
    gateway.onModuleDestroy();
  });

  it('sends initial weather_update frame on connection', async () => {
    const client = createMockClient();
    gateway.server.clients.add(client as any);

    await gateway.handleConnection(client as any, {
      headers: { 'x-forwarded-for': '203.0.113.10' },
      socket: { remoteAddress: '127.0.0.1' },
    } as any);

    expect(client.send).toHaveBeenCalledWith(
      JSON.stringify({ type: 'weather_update', data: SAMPLE_PAYLOAD }),
    );
  });

  it('enforces per-IP concurrent connection limit', async () => {
    const req = {
      headers: { 'x-forwarded-for': '198.51.100.7' },
      socket: { remoteAddress: '127.0.0.1' },
    } as any;

    for (let i = 0; i < 5; i += 1) {
      const c = createMockClient();
      gateway.server.clients.add(c as any);
      await gateway.handleConnection(c as any, req);
      expect(c.close).not.toHaveBeenCalled();
    }

    const sixth = createMockClient();
    gateway.server.clients.add(sixth as any);
    await gateway.handleConnection(sixth as any, req);

    expect(sixth.close).toHaveBeenCalledWith(
      1008,
      'Too many connections from this IP',
    );
    expect(sixth.send).not.toHaveBeenCalled();
  });

  it('sends structured weather_error frame when upstream returns null', async () => {
    weatherService.getWeatherData.mockResolvedValueOnce(null);
    const client = createMockClient();
    gateway.server.clients.add(client as any);

    await gateway.handleConnection(client as any, {
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
    } as any);

    expect(client.send).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(client.send.mock.calls[0][0]);
    expect(parsed.type).toBe('weather_error');
    expect(parsed.code).toBe('UPSTREAM_UNAVAILABLE');
  });
});
