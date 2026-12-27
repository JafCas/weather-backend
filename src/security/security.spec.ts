import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { RateLimitGuard } from './rate-limit.guard';
import { isOriginAllowed } from './origin.util';

describe('Security Controls', () => {
  describe('RateLimitGuard', () => {
    const originalMax = process.env.RATE_LIMIT_MAX;
    let guard: RateLimitGuard;

    beforeEach(() => {
      process.env.RATE_LIMIT_MAX = '2';
      guard = new RateLimitGuard();
    });

    afterEach(() => {
      guard.onModuleDestroy();
      if (originalMax === undefined) {
        delete process.env.RATE_LIMIT_MAX;
      } else {
        process.env.RATE_LIMIT_MAX = originalMax;
      }
    });

    const createContext = (path: string, ip: string): ExecutionContext => {
      const headers: Record<string, string> = {};
      return {
        getType: () => 'http',
        switchToHttp: () => ({
          getRequest: () => ({
            path,
            ip,
            headers: {},
            socket: { remoteAddress: ip },
          }),
          getResponse: () => ({
            setHeader: (k: string, v: string) => {
              headers[k] = v;
            },
          }),
        }),
      } as unknown as ExecutionContext;
    };

    it('blocks requests exceeding per-IP limit with 429', () => {
      const ctx = createContext('/weather', '192.0.2.42');
      expect(guard.canActivate(ctx)).toBe(true);
      expect(guard.canActivate(ctx)).toBe(true);

      try {
        guard.canActivate(ctx);
        fail('Expected TooManyRequests exception');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpException);
        expect((err as HttpException).getStatus()).toBe(
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    });

    it('exempts /health checks from rate limiting', () => {
      const ctx = createContext('/health', '192.0.2.42');
      expect(guard.canActivate(ctx)).toBe(true);
      expect(guard.canActivate(ctx)).toBe(true);
      expect(guard.canActivate(ctx)).toBe(true);
    });
  });

  describe('isOriginAllowed', () => {
    it('allows requests without Origin header and known allowlisted origins', () => {
      expect(isOriginAllowed(undefined)).toBe(true);
      expect(isOriginAllowed('http://localhost:5173')).toBe(true);
      expect(isOriginAllowed('http://localhost:5174')).toBe(true);
      expect(isOriginAllowed('https://jafcas.github.io')).toBe(true);
    });

    it('rejects unknown origins', () => {
      expect(isOriginAllowed('https://evil-bot.example')).toBe(false);
    });
  });
});
