import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import type { IncomingMessage } from 'http';
import { Server, WebSocket } from 'ws';
import { WeatherService } from './weather.service';
import type { WeatherWsServerFrame } from './weather.types';

interface TrackedWebSocket extends WebSocket {
  isAlive?: boolean;
  clientIp?: string;
  inboundFrames?: number;
}

const BROADCAST_INTERVAL_MS = 60_000;
const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_INBOUND_FRAMES = 5;

@WebSocketGateway()
export class WeatherGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(WeatherGateway.name);
  private readonly maxConnectionsPerIp =
    Number(process.env.WS_MAX_CONNECTIONS_PER_IP) || 5;
  private readonly maxConnectionsTotal =
    Number(process.env.WS_MAX_CONNECTIONS_TOTAL) || 200;

  private readonly connectionsByIp = new Map<string, number>();
  private broadcastInterval: NodeJS.Timeout | undefined;
  private heartbeatInterval: NodeJS.Timeout | undefined;

  constructor(private readonly weatherService: WeatherService) {}

  async handleConnection(
    client: TrackedWebSocket,
    request?: IncomingMessage,
  ) {
    const ip = this.resolveClientIp(request);
    const totalConnections = this.server?.clients?.size ?? 0;
    const ipConnections = this.connectionsByIp.get(ip) ?? 0;

    if (totalConnections > this.maxConnectionsTotal) {
      this.logger.warn(
        `Rejected WS connection (global cap ${this.maxConnectionsTotal} reached)`,
      );
      client.close(1013, 'Server busy');
      return;
    }

    if (ipConnections >= this.maxConnectionsPerIp) {
      this.logger.warn(
        `Rejected WS connection from ${ip} (per-IP cap ${this.maxConnectionsPerIp} reached)`,
      );
      client.close(1008, 'Too many connections from this IP');
      return;
    }

    client.clientIp = ip;
    client.isAlive = true;
    client.inboundFrames = 0;
    this.connectionsByIp.set(ip, ipConnections + 1);

    client.on('pong', () => {
      client.isAlive = true;
    });

    // Server-push feed only: close abusive clients spamming inbound frames
    client.on('message', () => {
      client.inboundFrames = (client.inboundFrames ?? 0) + 1;
      if (client.inboundFrames > MAX_INBOUND_FRAMES) {
        this.logger.warn(`Closing WS client ${ip} due to inbound frame flood`);
        client.close(1008, 'Inbound messages not supported');
      }
    });

    this.logger.log(
      `Client connected (${ip}, active=${this.server?.clients?.size ?? 1})`,
    );

    // Send initial weather snapshot (served from 60s singleflight cache)
    const data = await this.weatherService.getWeatherData();
    if (client.readyState === WebSocket.OPEN) {
      const frame: WeatherWsServerFrame = data
        ? { type: 'weather_update', data }
        : {
            type: 'weather_error',
            code: 'UPSTREAM_UNAVAILABLE',
            message: 'Weather data is temporarily unavailable.',
            retryAfterMs: 30_000,
          };
      client.send(JSON.stringify(frame));
    }

    this.ensureIntervalsRunning();
  }

  handleDisconnect(client: TrackedWebSocket) {
    if (client.clientIp) {
      const current = this.connectionsByIp.get(client.clientIp) ?? 0;
      if (current <= 1) {
        this.connectionsByIp.delete(client.clientIp);
      } else {
        this.connectionsByIp.set(client.clientIp, current - 1);
      }
    }

    this.logger.log(
      `Client disconnected (${client.clientIp ?? 'unknown'}, remaining=${this.server?.clients?.size ?? 0})`,
    );

    if ((this.server?.clients?.size ?? 0) === 0) {
      this.stopIntervals();
    }
  }

  onModuleDestroy() {
    this.stopIntervals();
    this.connectionsByIp.clear();
  }

  private ensureIntervalsRunning() {
    if (!this.broadcastInterval) {
      this.broadcastInterval = setInterval(async () => {
        if ((this.server?.clients?.size ?? 0) === 0) {
          this.stopIntervals();
          return;
        }

        const newData = await this.weatherService.getWeatherData();
        const frame: WeatherWsServerFrame = newData
          ? { type: 'weather_update', data: newData }
          : {
              type: 'weather_error',
              code: 'UPSTREAM_UNAVAILABLE',
              message: 'Weather data is temporarily unavailable.',
              retryAfterMs: 30_000,
            };

        const payload = JSON.stringify(frame);
        this.server.clients.forEach((c) => {
          if (c.readyState === WebSocket.OPEN) {
            c.send(payload);
          }
        });
      }, BROADCAST_INTERVAL_MS);
    }

    if (!this.heartbeatInterval) {
      this.heartbeatInterval = setInterval(() => {
        this.server.clients.forEach((rawClient) => {
          const client = rawClient as TrackedWebSocket;
          if (client.isAlive === false) {
            client.terminate();
            return;
          }
          client.isAlive = false;
          if (client.readyState === WebSocket.OPEN) {
            client.ping();
          }
        });
      }, HEARTBEAT_INTERVAL_MS);
    }
  }

  private stopIntervals() {
    if (this.broadcastInterval) {
      clearInterval(this.broadcastInterval);
      this.broadcastInterval = undefined;
    }
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = undefined;
    }
  }

  private resolveClientIp(request?: IncomingMessage): string {
    const forwarded = request?.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
    return request?.socket?.remoteAddress || 'unknown';
  }
}
