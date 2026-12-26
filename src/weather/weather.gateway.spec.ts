import type { IncomingMessage } from 'http';
import type { Server, WebSocket } from 'ws';
import { WeatherGateway } from './weather.gateway';
import { WeatherService } from './weather.service';
import type { WeatherPayload, WeatherWsServerFrame } from './weather.types';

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
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  return {
    readyState: 1, // OPEN
    send: jest.fn<void, [string]>(),
    close: jest.fn<void, [number, string]>(),
    ping: jest.fn<void, []>(),
    terminate: jest.fn<void, []>(),
    on: jest.fn((event: string, cb: (...args: unknown[]) => void) => {
      handlers[event] = cb;
    }),
    emitEvent: (event: string, ...args: unknown[]) =>
      handlers[event]?.(...args),
  };
}

function createMockRequest(ip?: string): IncomingMessage {
  return {
    headers: ip ? { 'x-forwarded-for': ip } : {},
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage;
}

describe('WeatherGateway', () => {
  let gateway: WeatherGateway;
  let weatherService: { getWeatherData: jest.Mock };

  beforeEach(() => {
    weatherService = {
      getWeatherData: jest.fn().mockResolvedValue(SAMPLE_PAYLOAD),
    };
    gateway = new WeatherGateway(weatherService as unknown as WeatherService);
    gateway.server = { clients: new Set<WebSocket>() } as unknown as Server;
  });

  afterEach(() => {
    gateway.onModuleDestroy();
  });

  it('sends initial weather_update frame on connection', async () => {
    const client = createMockClient();
    const wsClient = client as unknown as WebSocket;
    gateway.server.clients.add(wsClient);

    await gateway.handleConnection(wsClient, createMockRequest('203.0.113.10'));

    expect(client.send).toHaveBeenCalledWith(
      JSON.stringify({ type: 'weather_update', data: SAMPLE_PAYLOAD }),
    );
  });

  it('enforces per-IP concurrent connection limit', async () => {
    const req = createMockRequest('198.51.100.7');

    for (let i = 0; i < 5; i += 1) {
      const c = createMockClient();
      const wsClient = c as unknown as WebSocket;
      gateway.server.clients.add(wsClient);
      await gateway.handleConnection(wsClient, req);
      expect(c.close).not.toHaveBeenCalled();
    }

    const sixth = createMockClient();
    const sixthWs = sixth as unknown as WebSocket;
    gateway.server.clients.add(sixthWs);
    await gateway.handleConnection(sixthWs, req);

    expect(sixth.close).toHaveBeenCalledWith(
      1008,
      'Too many connections from this IP',
    );
    expect(sixth.send).not.toHaveBeenCalled();
  });

  it('sends structured weather_error frame when upstream returns null', async () => {
    weatherService.getWeatherData.mockResolvedValueOnce(null);
    const client = createMockClient();
    const wsClient = client as unknown as WebSocket;
    gateway.server.clients.add(wsClient);

    await gateway.handleConnection(wsClient, createMockRequest());

    expect(client.send).toHaveBeenCalledTimes(1);
    const rawFrame = client.send.mock.calls[0][0];
    const parsed = JSON.parse(rawFrame) as WeatherWsServerFrame;
    expect(parsed.type).toBe('weather_error');
    if (parsed.type === 'weather_error') {
      expect(parsed.code).toBe('UPSTREAM_UNAVAILABLE');
    }
  });
});
