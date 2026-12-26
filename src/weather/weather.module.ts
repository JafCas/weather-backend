import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { WeatherService } from './weather.service';
import { WeatherGateway } from './weather.gateway';

@Module({
  imports: [
    HttpModule.register({
      timeout: Number(process.env.UPSTREAM_TIMEOUT_MS) || 5000,
      maxRedirects: 2,
    }),
  ],
  providers: [WeatherService, WeatherGateway],
  exports: [WeatherService],
})
export class WeatherModule {}
