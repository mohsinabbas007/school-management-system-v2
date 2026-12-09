import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PublicSettingsDto, UpdateSettingsDto } from './dto/settings.dto';
import { SettingsService } from './settings.service';

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Public()
  @Get('public')
  @ApiOperation({ summary: 'Public branding/locale settings (used by the login page)' })
  getPublic(): Promise<PublicSettingsDto> {
    return this.settingsService.getPublic();
  }

  @Get()
  @ApiBearerAuth('access-token')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Full settings row (admins)' })
  getFull() {
    return this.settingsService.getFull();
  }

  @Patch()
  @ApiBearerAuth('access-token')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Update school branding, currency, locale (admins)' })
  update(@CurrentUser() actor: AuthenticatedUser, @Body() dto: UpdateSettingsDto) {
    return this.settingsService.update(actor.id, dto);
  }
}
