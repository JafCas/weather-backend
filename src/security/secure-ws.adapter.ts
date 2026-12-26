import { INestApplicationContext, Logger } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import type { IncomingMessage } from 'http';
import { isOriginAllowed } from './origin.util';

const DEFAULT_MAX_WS_PAYLOAD_BYTES = 4096; // 4 KiB cap (down from 100 MiB ws default)

export class SecureWsAdapter extends WsAdapter {
  private readonly securityLogger = new Logger(SecureWsAdapter.name);

  constructor(appOrHttpServer: INestApplicationContext) {
    super(appOrHttpServer);
  }

  override create(port: number, options?: Record<string, unknown>) {
    const maxPayload =
      Number(process.env.WS_MAX_PAYLOAD_BYTES) || DEFAULT_MAX_WS_PAYLOAD_BYTES;

    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return super.create(port, {
      ...options,
      maxPayload,
      verifyClient: (
        info: { origin: string; secure: boolean; req: IncomingMessage },
        callback: (res: boolean, code?: number, message?: string) => void,
      ) => {
        const origin = info.origin || info.req?.headers?.origin;
        if (!isOriginAllowed(origin)) {
          this.securityLogger.warn(
            `Blocked WebSocket upgrade from disallowed origin: ${origin}`,
          );
          callback(false, 403, 'Forbidden origin');
          return;
        }
        callback(true);
      },
    });
  }
}
