export interface WeatherLocation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

export interface CurrentWeather {
  temperature: number;
  windspeed: number;
  weathercode: number;
  isDay?: boolean;
  observedAt: string;
}

export interface ForecastPoint {
  time: string;
  temperature: number;
  weathercode: number;
}

export interface WeatherPayload {
  location: WeatherLocation;
  current: CurrentWeather;
  forecast: ForecastPoint[];
  fetchedAt: string;
  stale?: boolean;
}

export type WeatherWsServerFrame =
  | {
      type: 'weather_update';
      data: WeatherPayload;
    }
  | {
      type: 'weather_error';
      code: string;
      message: string;
      retryAfterMs?: number;
    };
