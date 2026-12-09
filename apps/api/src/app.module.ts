import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StudentsModule } from './modules/students/students.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { FeesModule } from './modules/fees/fees.module';
import { ResultsModule } from './modules/results/results.module';
import { TeachersModule } from './modules/teachers/teachers.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { SyllabusModule } from './modules/syllabus/syllabus.module';
import { OnlineTestsModule } from './modules/online-tests/online-tests.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { HolidaysModule } from './modules/holidays/holidays.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';
import { configuration, validateEnv } from './config/configuration';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: validateEnv,
      envFilePath: ['../../.env', '.env'],
    }),
    // Global rate limit: 300 req/min per IP (architecture §15).
    // Auth endpoints add stricter per-route limits (see AuthController).
    // THROTTLE_ENABLED=false skips throttling (test env only; the auth e2e
    // suite makes ~12 logins from one IP and the limit is verified
    // separately by rate-limit.e2e-spec.ts).
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          ttl: 60_000,
          limit: 300,
          skipIf: () => config.get<string>('THROTTLE_ENABLED', 'true') === 'false',
        },
      ],
    }),
    PrismaModule,
    AuditModule,
    AuthModule,
    UsersModule,
    SettingsModule,
    StudentsModule,
    AttendanceModule,
    FeesModule,
    ResultsModule,
    TeachersModule,
    ExpensesModule,
    InventoryModule,
    SyllabusModule,
    OnlineTestsModule,
    DashboardModule,
    HolidaysModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
