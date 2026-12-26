import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import type { AxiosResponse } from 'axios';
import { delay, of, throwError } from 'rxjs';
import { WeatherService } from './weather.service';

describe('WeatherService', () => {
  let service: WeatherService;
  let httpService: HttpService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WeatherService,
        {
          provide: HttpService,
          useValue: {
            get: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<WeatherService>(WeatherService);
    httpService = module.get<HttpService>(HttpService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should fetch and format weather data using unixtime timestamps', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const mockResponse = {
      data: {
        utc_offset_seconds: -21600,
        timezone: 'America/Mexico_City',
        current_weather: {
          temperature: 20,
          windspeed: 12,
          weathercode: 2,
          is_day: 1,
          time: nowSec,
        },
        hourly: {
          time: [nowSec - 3600, nowSec + 60, nowSec + 3660],
          temperature_2m: [18, 20, 21],
          weathercode: [3, 0, 1],
        },
      },
    };

    jest
      .spyOn(httpService, 'get')
      .mockReturnValue(of(mockResponse as unknown as AxiosResponse));

    const result = await service.getWeatherData();
    expect(result).not.toBeNull();
    expect(result!.current.temperature).toBe(20);
    expect(result!.current.windspeed).toBe(12);
    expect(result!.current.weathercode).toBe(2);
    expect(result!.forecast).toHaveLength(2);
    expect(result!.forecast[0].temperature).toBe(20);
    expect(result!.location.id).toBe('benito-juarez-mx');
  });

  it('should fall back to index 0 when all hourly timestamps are in the past', async () => {
    const pastSec = Math.floor(Date.now() / 1000) - 7200;
    const mockResponse = {
      data: {
        current_weather: { temperature: 19, windspeed: 5, weathercode: 0 },
        hourly: {
          time: [pastSec - 3600, pastSec],
          temperature_2m: [17, 19],
          weathercode: [1, 0],
        },
      },
    };

    jest
      .spyOn(httpService, 'get')
      .mockReturnValue(of(mockResponse as unknown as AxiosResponse));

    const result = await service.getWeatherData();
    expect(result).not.toBeNull();
    expect(result!.forecast).toHaveLength(2);
    expect(result!.forecast[0].temperature).toBe(17);
  });

  it('should serve cached data within TTL and coalesce concurrent requests (singleflight)', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const mockResponse = {
      data: {
        current_weather: { temperature: 23, windspeed: 8, weathercode: 0 },
        hourly: {
          time: [nowSec + 60],
          temperature_2m: [23],
          weathercode: [0],
        },
      },
    };

    const getSpy = jest
      .spyOn(httpService, 'get')
      .mockReturnValue(
        of(mockResponse as unknown as AxiosResponse).pipe(delay(20)),
      );

    // Simulate 25 concurrent callers arriving on an empty cache
    const results = await Promise.all(
      Array.from({ length: 25 }, () => service.getWeatherData()),
    );

    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r?.current.temperature === 23)).toBe(true);

    // Subsequent call within TTL still reuses cache without hitting upstream
    const cached = await service.getWeatherData();
    expect(cached?.current.temperature).toBe(23);
    expect(getSpy).toHaveBeenCalledTimes(1);
  });

  it('should serve stale cached data when upstream fails after initial fetch', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const mockResponse = {
      data: {
        current_weather: { temperature: 24, windspeed: 7, weathercode: 1 },
        hourly: {
          time: [nowSec + 60],
          temperature_2m: [24],
          weathercode: [1],
        },
      },
    };

    const getSpy = jest
      .spyOn(httpService, 'get')
      .mockReturnValueOnce(of(mockResponse as unknown as AxiosResponse))
      .mockReturnValueOnce(throwError(() => new Error('Open-Meteo timeout')));

    const fresh = await service.getWeatherData();
    expect(fresh?.stale).toBeUndefined();

    const stale = await service.getWeatherData({ forceRefresh: true });
    expect(stale?.current.temperature).toBe(24);
    expect(stale?.stale).toBe(true);
    expect(getSpy).toHaveBeenCalledTimes(2);
  });
});
