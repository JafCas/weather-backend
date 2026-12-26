import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import type {
  ForecastPoint,
  WeatherLocation,
  WeatherPayload,
} from './weather.types';

interface CachedWeatherEntry {
  payload: WeatherPayload;
  cachedAt: number;
}

interface OpenMeteoResponse {
  utc_offset_seconds?: number;
  timezone?: string;
  current_weather?: {
    temperature: number;
    windspeed?: number;
    weathercode?: number;
    is_day?: number;
    time?: string | number;
  };
  hourly?: {
    time: Array<string | number>;
    temperature_2m: number[];
    weathercode: number[];
  };
}

const DEFAULT_LOCATION: WeatherLocation = {
  id: 'benito-juarez-mx',
  name: 'Benito Juarez, MX',
  latitude: 19.385,
  longitude: -99.1631,
  timezone: 'America/Mexico_City',
};

const DEFAULT_CACHE_TTL_MS = 60_000; // 1 minute fresh cache
const DEFAULT_STALE_TTL_MS = 15 * 60_000; // 15 minutes stale-on-error fallback

@Injectable()
export class WeatherService {
  private readonly logger = new Logger(WeatherService.name);
  private readonly cacheTtlMs =
    Number(process.env.WEATHER_CACHE_TTL_MS) || DEFAULT_CACHE_TTL_MS;
  private readonly staleTtlMs =
    Number(process.env.WEATHER_STALE_TTL_MS) || DEFAULT_STALE_TTL_MS;

  private cache: CachedWeatherEntry | null = null;
  private inFlightFetch: Promise<WeatherPayload | null> | null = null;

  constructor(private readonly httpService: HttpService) {}

  async getWeatherData(options?: {
    forceRefresh?: boolean;
  }): Promise<WeatherPayload | null> {
    const now = Date.now();

    if (
      !options?.forceRefresh &&
      this.cache &&
      now - this.cache.cachedAt < this.cacheTtlMs
    ) {
      return this.cache.payload;
    }

    // Coalesce concurrent requests (singleflight) so connection bursts never amplify upstream calls
    if (this.inFlightFetch) {
      return this.inFlightFetch;
    }

    this.inFlightFetch = this.fetchFromUpstream().finally(() => {
      this.inFlightFetch = null;
    });

    return this.inFlightFetch;
  }

  clearCache() {
    this.cache = null;
    this.inFlightFetch = null;
  }

  private async fetchFromUpstream(): Promise<WeatherPayload | null> {
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${DEFAULT_LOCATION.latitude}` +
        `&longitude=${DEFAULT_LOCATION.longitude}` +
        `&current_weather=true` +
        `&hourly=temperature_2m,weathercode` +
        `&timezone=auto` +
        `&timeformat=unixtime`;

      const response = await firstValueFrom(
        this.httpService.get<OpenMeteoResponse>(url),
      );
      const payload = this.mapOpenMeteoResponse(response.data);

      this.cache = {
        payload,
        cachedAt: Date.now(),
      };

      return payload;
    } catch (error) {
      this.logger.error('Failed to fetch weather data from Open-Meteo', error);

      // Serve last-known-good cached payload if still within stale tolerance
      if (this.cache && Date.now() - this.cache.cachedAt < this.staleTtlMs) {
        return {
          ...this.cache.payload,
          stale: true,
        };
      }

      return null;
    }
  }

  private mapOpenMeteoResponse(data: OpenMeteoResponse): WeatherPayload {
    if (
      !data ||
      !data.current_weather ||
      typeof data.current_weather.temperature !== 'number' ||
      !data.hourly ||
      !Array.isArray(data.hourly.time) ||
      !Array.isArray(data.hourly.temperature_2m) ||
      !Array.isArray(data.hourly.weathercode)
    ) {
      throw new Error('Malformed Open-Meteo response payload');
    }

    const utcOffsetSeconds =
      typeof data.utc_offset_seconds === 'number' ? data.utc_offset_seconds : 0;
    const nowMs = Date.now();

    const parsedTimestamps = data.hourly.time.map((rawTime) =>
      this.parseTimestampMs(rawTime, utcOffsetSeconds),
    );

    // Fix -1 truthiness bug: -1 || 0 previously evaluated to -1
    const foundIndex = parsedTimestamps.findIndex((ts) => ts >= nowMs);
    const currentHourIndex = foundIndex === -1 ? 0 : foundIndex;

    const forecast: ForecastPoint[] = data.hourly.time
      .slice(currentHourIndex, currentHourIndex + 8)
      .map((_, offset) => {
        const index = currentHourIndex + offset;
        const tsMs = parsedTimestamps[index];
        return {
          time: new Date(tsMs).toISOString(),
          temperature: data.hourly!.temperature_2m[index],
          weathercode: data.hourly!.weathercode[index],
        };
      });

    const observedAtMs =
      data.current_weather.time !== undefined
        ? this.parseTimestampMs(data.current_weather.time, utcOffsetSeconds)
        : nowMs;

    return {
      location: {
        ...DEFAULT_LOCATION,
        timezone: data.timezone || DEFAULT_LOCATION.timezone,
      },
      current: {
        temperature: data.current_weather.temperature,
        windspeed: data.current_weather.windspeed ?? 0,
        weathercode: data.current_weather.weathercode ?? 0,
        isDay:
          typeof data.current_weather.is_day === 'number'
            ? data.current_weather.is_day === 1
            : undefined,
        observedAt: new Date(observedAtMs).toISOString(),
      },
      forecast,
      fetchedAt: new Date(nowMs).toISOString(),
    };
  }

  private parseTimestampMs(
    rawTime: string | number,
    utcOffsetSeconds: number,
  ): number {
    if (typeof rawTime === 'number') {
      return rawTime * 1000;
    }

    // If ISO string already carries explicit timezone info (Z or ±HH:MM), parse directly
    if (/(Z|[+-]\d{2}:\d{2})$/i.test(rawTime)) {
      return Date.parse(rawTime);
    }

    // Open-Meteo local wall-clock string (no offset): convert to UTC using utc_offset_seconds
    return Date.parse(`${rawTime}Z`) - utcOffsetSeconds * 1000;
  }
}
