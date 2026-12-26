import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleDestroy,
} from '@nestjs/common';
import type { Request, Response } from 'express';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

@Injectable()
export class RateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS) || 60_000;
  private readonly maxRequests = Number(process.env.RATE_LIMIT_MAX) || 60;
  private readonly maxTrackedIps = 10_000;
  private readonly buckets = new Map<string, RateLimitBucket>();
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor() {
    this.cleanupTimer = setInterval(() => this.pruneExpired(), this.windowMs);
    this.cleanupTimer.unref();
  }

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    if (req.path === '/health') {
      return true;
    }

    const ip = this.resolveClientIp(req);
    const now = Date.now();
    const existing = this.buckets.get(ip);

    if (!existing || now >= existing.resetAt) {
      if (this.buckets.size >= this.maxTrackedIps) {
        this.pruneExpired();
        if (this.buckets.size >= this.maxTrackedIps) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) {
            this.buckets.delete(oldestKey);
          }
        }
      }

      const freshBucket: RateLimitBucket = {
        count: 1,
        resetAt: now + this.windowMs,
      };
      this.buckets.set(ip, freshBucket);
      this.setHeaders(res, this.maxRequests - 1, freshBucket.resetAt);
      return true;
    }

    existing.count += 1;
    const remaining = Math.max(0, this.maxRequests - existing.count);
    this.setHeaders(res, remaining, existing.resetAt);

    if (existing.count > this.maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'Too Many Requests',
          message: 'Rate limit exceeded. Please try again later.',
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  onModuleDestroy() {
    clearInterval(this.cleanupTimer);
    this.buckets.clear();
  }

  private resolveClientIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  private setHeaders(res: Response, remaining: number, resetAt: number) {
    res.setHeader('X-RateLimit-Limit', String(this.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)));
  }

  private pruneExpired() {
    const now = Date.now();
    for (const [ip, bucket] of this.buckets.entries()) {
      if (now >= bucket.resetAt) {
        this.buckets.delete(ip);
      }
    }
  }
}
