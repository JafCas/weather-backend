import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as express from 'express';
import { AppModule } from './app.module';
import { isOriginAllowed } from './security/origin.util';
import { securityHeadersMiddleware } from './security/security-headers.middleware';
import { SecureWsAdapter } from './security/secure-ws.adapter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Trust Cloud Run / reverse proxy X-Forwarded-For header for accurate IP rate limiting
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: '16kb' }));
  app.use(express.urlencoded({ extended: false, limit: '16kb' }));

  app.enableCors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed by CORS'));
      }
    },
    methods: ['GET', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  });

  app.useWebSocketAdapter(new SecureWsAdapter(app));
  app.enableShutdownHooks();

  const server = app.getHttpServer();
  server.requestTimeout = 10_000;
  server.headersTimeout = 12_000;
  server.keepAliveTimeout = 5_000;

  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
void bootstrap();
