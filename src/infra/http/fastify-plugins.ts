import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyRawBody from 'fastify-raw-body';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { ADMIN_PROFILE_IMAGE_MAX_BYTES } from '../../modules/admin/constants/admin-upload.constants';
import {
  LOCAL_UPLOAD_ROOT,
  LOCAL_UPLOAD_URL_PREFIX,
} from '../storage/local-object-storage.adapter';

/** Fastify plugins the app needs: raw bodies for webhooks, uploads, local files. */
export async function registerHttpPlugins(
  app: NestFastifyApplication,
): Promise<void> {
  await app.register(fastifyRawBody, {
    field: 'rawBody',
    global: false,
    runFirst: true,
    routes: [
      '/api/line/webhooks',
      '/api/line/webhooks/:channelKey',
      '/api/channels/:kind/webhooks',
      '/api/channels/:kind/webhooks/:routeKey',
    ],
  });

  await app.register(fastifyMultipart, {
    limits: {
      fileSize: ADMIN_PROFILE_IMAGE_MAX_BYTES,
      files: 1,
    },
  });

  // Local-driver uploads and every file stored before R2 keep being served here.
  await app.register(fastifyStatic, {
    root: LOCAL_UPLOAD_ROOT,
    prefix: `${LOCAL_UPLOAD_URL_PREFIX}/`,
    // Customer files are downloaded, never shown inside the browser.
    setHeaders: (response, path) => {
      if (/[\\/](line|channel)[\\/]files[\\/]/.test(path))
        response.setHeader('Content-Disposition', 'attachment');
    },
  });
}
