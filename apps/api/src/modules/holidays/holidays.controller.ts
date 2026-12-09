import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { HolidaysService } from './holidays.service';
import {
  CreateHolidayDto,
  HolidayQueryDto,
  UpdateHolidayDto,
} from './dto/holidays.dto';

/**
 * Holidays (Phase 2 Step 4). Listing is open to every signed-in role
 * (the calendar is for the whole school); creating, updating and
 * deleting are admin-only. No holidays are seeded — they are entered
 * here by an admin.
 */
@ApiTags('Holidays')
@ApiBearerAuth()
@Controller('holidays')
@UseGuards(RolesGuard)
export class HolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  @ApiOperation({ summary: 'Holidays in an academic year (optionally overlapping a date range)' })
  async list(@Query() query: HolidayQueryDto) {
    return this.holidays.list(query);
  }

  @Get('years')
  @ApiOperation({ summary: 'Academic years (for the holiday year picker)' })
  async listYears() {
    return this.holidays.listYears();
  }

  @Post()
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Add a holiday (syncs its days to non-working SchoolDays)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateHolidayDto) {
    return this.holidays.create(user, dto);
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Update a holiday (re-syncs its SchoolDays)' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateHolidayDto,
  ) {
    return this.holidays.update(user, id, dto);
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Delete a holiday (restores its days unless another holiday covers them)' })
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.holidays.remove(user, id);
    return { deleted: true };
  }
}
