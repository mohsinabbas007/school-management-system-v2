import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './common/filters/api-exception.filter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  const port = Number(config.get('API_PORT', 3001));
  const prefix = config.get<string>('API_PREFIX', '/api/v1');
  const nodeEnv = config.get<string>('NODE_ENV', 'development');
  const isProd = nodeEnv === 'production';

  app.setGlobalPrefix(prefix.replace(/^\//, ''));

  // Security headers (architecture §15).
  app.use(helmet({ contentSecurityPolicy: isProd ? undefined : false }));
  app.use(cookieParser());

  // CORS: browser calls the API with credentials (refresh cookie).
  const origins = (config.get<string>('CORS_ORIGINS', 'http://localhost:3000') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({ origin: origins, credentials: true });

  // Global validation: strip unknown fields, reject bad input, transform types.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());

  // Swagger / OpenAPI (architecture §13). Disabled in production unless
  // explicitly enabled — docs must never leak internal surface by default.
  const docsEnabled = !isProd || config.get('SWAGGER_ENABLED') === 'true';
  if (docsEnabled) {
    const swagger = new DocumentBuilder()
      .setTitle('School Management System API')
      .setDescription(
        'REST API for the School Management System. ' +
          'Authentication: JWT access token (15 min) in the Authorization header ' +
          'plus a rotating httpOnly refresh-token cookie. ' +
          'All endpoints are role-guarded server-side.',
      )
      .setVersion('1.0.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'access-token')
      .addCookieAuth('sms_refresh_token', { type: 'apiKey', in: 'cookie' }, 'refresh-cookie')
      .build();
    const document = SwaggerModule.createDocument(app, swagger);
    SwaggerModule.setup('api/docs', app, document);
  }

  await app.listen(port);
  logger.log(`API listening on http://localhost:${port}${prefix}`);
  if (docsEnabled) logger.log(`Swagger UI at http://localhost:${port}/api/docs`);
}

void bootstrap();
