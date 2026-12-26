import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { WeatherService } from './weather/weather.service';
import type { WeatherPayload } from './weather/weather.types';

const SAMPLE_PAYLOAD: WeatherPayload = {
  location: {
    id: 'benito-juarez-mx',
    name: 'Benito Juarez, MX',
    latitude: 19.385,
    longitude: -99.1631,
    timezone: 'America/Mexico_City',
  },
  current: {
    temperature: 22,
    windspeed: 11,
    weathercode: 1,
    isDay: true,
    observedAt: '2026-12-26T18:00:00.000Z',
  },
  forecast: [
    {
      time: '2026-12-26T18:00:00.000Z',
      temperature: 22,
      weathercode: 1,
    },
  ],
  fetchedAt: '2026-12-26T18:00:00.000Z',
};

describe('AppController', () => {
  let appController: AppController;
  let weatherService: { getWeatherData: jest.Mock };

  beforeEach(async () => {
    weatherService = {
      getWeatherData: jest.fn().mockResolvedValue(SAMPLE_PAYLOAD),
    };

    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: WeatherService,
          useValue: weatherService,
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  it('should return "Hello World!"', () => {
    expect(appController.getHello()).toBe('Hello World!');
  });

  it('should return ok status on health check', () => {
    expect(appController.getHealth()).toEqual({ status: 'ok' });
  });

  it('should return canonical weather payload without requiring city', async () => {
    const result = await appController.getWeather();
    expect(result).toEqual(SAMPLE_PAYLOAD);
    expect(weatherService.getWeatherData).toHaveBeenCalledTimes(1);
  });

  it('should accept a valid optional city parameter', async () => {
    const result = await appController.getWeather('Benito Juarez, MX');
    expect(result).toEqual(SAMPLE_PAYLOAD);
  });

  it('should reject invalid city query parameters with 400', async () => {
    await expect(appController.getWeather('')).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      appController.getWeather('<script>alert(1)</script>'),
    ).rejects.toThrow(BadRequestException);
  });

  it('should throw 503 when upstream weather data is unavailable', async () => {
    weatherService.getWeatherData.mockResolvedValueOnce(null);
    await expect(appController.getWeather()).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
