import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { SwaggerTheme, SwaggerThemeNameEnum } from 'swagger-themes';
import { Logger } from '@nestjs/common';
import { ZodValidationPipe, cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import { ADMIN_PROFILE_IMAGE_MAX_BYTES } from './modules/admin/constants/admin-upload.constants';
import { AppLogger } from './infra/logging/app-logger';
import {
  APP_BODY_LIMIT_BYTES,
  AppMessageConfig,
} from './modules/channels/app/app-message.config';
import { APP_API_PREFIX, createCorsDelegator } from './infra/http/cors-policy';
import { registerHttpPlugins } from './infra/http/fastify-plugins';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      bodyLimit: ADMIN_PROFILE_IMAGE_MAX_BYTES + 1024 * 1024,
      trustProxy: Number(process.env.TRUST_PROXY_HOPS ?? 0),
    }),
    { logger: new AppLogger({ timestamp: true }) },
  );

  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRoute', (route) => {
      if (route.url.startsWith(APP_API_PREFIX))
        route.bodyLimit = APP_BODY_LIMIT_BYTES;
    });

  await registerHttpPlugins(app);

  const configService = app.get(ConfigService);
  const appOrigins = app.get(AppMessageConfig).values.allowedOrigins;
  app.enableCors({ delegator: createCorsDelegator(appOrigins) });

  app.useGlobalPipes(new ZodValidationPipe());

  const config = new DocumentBuilder()
    .setTitle('Chatbot API')
    .setDescription('Chatbot API documentation')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  const theme = new SwaggerTheme();
  const nordDarkCss = theme
    .getBuffer(SwaggerThemeNameEnum.NORD_DARK)
    .toString()
    .replace(/^\s*@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*/, '')
    .replace(/\s*}\s*$/, '');

  SwaggerModule.setup('docs', app, cleanupOpenApiDoc(document), {
    customCss: nordDarkCss,
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  const port = configService.get<number>('PORT') || 8080;

  await app.listen(port, '0.0.0.0');
  Logger.log(`Server running on ${port}`);
}

bootstrap();
