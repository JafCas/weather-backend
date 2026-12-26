import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AppService } from './app.service';
import { WeatherService } from './weather/weather.service';
import type { WeatherPayload } from './weather/weather.types';

const CITY_PATTERN = /^[\p{L}\p{N}\s,.-]{1,64}$/u;

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly weatherService: WeatherService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  getHealth() {
    return { status: 'ok' };
  }

  @Get('weather')
  @Header(
    'Cache-Control',
    'public, max-age=30, s-maxage=60, stale-while-revalidate=300',
  )
  async getWeather(@Query('city') city?: string): Promise<WeatherPayload> {
    if (city !== undefined) {
      const trimmed = city.trim();
      if (!trimmed || !CITY_PATTERN.test(trimmed)) {
        throw new BadRequestException(
          'Invalid city parameter: must be 1-64 valid characters.',
        );
      }
    }

    const weather = await this.weatherService.getWeatherData();
    if (!weather) {
      throw new ServiceUnavailableException(
        'Weather data is temporarily unavailable.',
      );
    }

    return weather;
  }
}
