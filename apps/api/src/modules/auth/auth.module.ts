import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuditModule } from '../audit/audit.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RefreshTokenService } from './refresh-token.service';

@Module({
  // Global: JwtAuthGuard is registered as an APP_GUARD in AppModule, so
  // JwtService must be resolvable outside AuthModule. (Previously
  // JwtModule was scoped to AuthModule only, so the app failed to boot in
  // tests with "Nest can't resolve dependencies of the JwtAuthGuard".)
  imports: [JwtModule.register({ global: true }), AuditModule],
  controllers: [AuthController],
  providers: [AuthService, RefreshTokenService],
  exports: [AuthService, RefreshTokenService, JwtModule],
})
export class AuthModule {}
