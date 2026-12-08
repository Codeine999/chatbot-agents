import type {
  FastifyCorsOptions,
  FastifyCorsOptionsDelegate,
} from '@fastify/cors';
import type { FastifyRequest } from 'fastify';

/** Public App channel API. Every route under it uses the App CORS policy. */
export const APP_API_PREFIX = '/api/app/';

const DASHBOARD_ORIGINS = [
  'http://localhost:5173',
  'http://45.144.164.231',
  'https://keela-agent.online',
  'https://keela-grad.ecgoldtech.com',
  'https://keela-elegance.ecgoldtech.com',

  'https://app.keela-agent.com'
];

const isDashboardOrigin = (origin: string | undefined) =>
  !origin || DASHBOARD_ORIGINS.includes(origin);

const isSameOrigin = (request: FastifyRequest, origin: string | undefined) =>
  origin !== undefined &&
  origin === `${request.protocol}://${request.headers.host}`;

const dashboardCors: FastifyCorsOptions = {
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Idempotency-Key',
    'ngrok-skip-browser-warning',
  ],
  credentials: true,
};

const appCorsFor = (appOrigins: readonly string[]): FastifyCorsOptions => ({
  origin: (origin, done) => done(null, !origin || appOrigins.includes(origin)),
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: false,
});

/** Picks the CORS policy per request by URL: App API or dashboard. */
export const createCorsDelegator =
  (appOrigins: readonly string[]): FastifyCorsOptionsDelegate =>
  (request, callback) => {
    if (request.url.startsWith(APP_API_PREFIX))
      return callback(null, appCorsFor(appOrigins));
    callback(null, {
      ...dashboardCors,
      origin: (origin, done) => {
        if (isDashboardOrigin(origin) || isSameOrigin(request, origin))
          return done(null, true);
        done(new Error(`Not allowed by CORS: ${origin}`), false);
      },
    });
  };
