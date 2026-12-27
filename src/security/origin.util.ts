const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:4173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:4173',
  'https://jafcas.github.io',
];

export function getAllowedOrigins(): string[] {
  const configured = process.env.ALLOWED_ORIGINS;
  if (!configured || !configured.trim()) {
    return DEFAULT_ALLOWED_ORIGINS;
  }

  return configured
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function isOriginAllowed(origin: string | undefined): boolean {
  // Requests without an Origin header (e.g., Cloud Run health probes, curl, server-to-server)
  // are allowed by CORS/WS origin checks.
  if (!origin) {
    return true;
  }

  const normalized = origin.trim().replace(/\/+$/, '');
  const allowedOrigins = getAllowedOrigins();

  return allowedOrigins.includes(normalized);
}
