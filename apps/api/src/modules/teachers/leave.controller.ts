import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { LeaveService } from './leave.service';
import {
  CancelLeaveDto,
  CreateLeaveDto,
  DecideLeaveDto,
  LeaveQueryDto,
} from './dto/teachers.dto';

const ALL_STAFF = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] as const;
const REQUESTERS = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'] as const;
const DECIDERS = ['SUPER_ADMIN', 'ADMIN'] as const;

@ApiTags('Leave')
@ApiBearerAuth()
@Controller('teachers/leave')
@UseGuards(RolesGuard)
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Post()
  @Roles(...REQUESTERS)
  @ApiOperation({ summary: 'File a leave request (teachers file for themselves)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateLeaveDto) {
    return this.leave.createLeave(user, dto);
  }

  @Get()
  @Roles(...ALL_STAFF)
  @ApiOperation({ summary: 'List leave requests (a teacher sees only their own)' })
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: LeaveQueryDto) {
    return this.leave.listLeaves(user, query);
  }

  @Get(':id')
  @Roles(...ALL_STAFF)
  @ApiOperation({ summary: 'One leave request' })
  async get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.leave.getLeave(user, id);
  }

  @Post(':id/approve')
  @Roles(...DECIDERS)
  @ApiOperation({ summary: 'Approve a leave request (auto-marks attendance as LEAVE)' })
  async approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: DecideLeaveDto,
  ) {
    return this.leave.approveLeave(user, id, dto);
  }

  @Post(':id/reject')
  @Roles(...DECIDERS)
  @ApiOperation({ summary: 'Reject a leave request' })
  async reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: DecideLeaveDto,
  ) {
    return this.leave.rejectLeave(user, id, dto);
  }

  @Post(':id/cancel')
  @Roles(...REQUESTERS)
  @ApiOperation({ summary: 'Cancel a pending leave request' })
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CancelLeaveDto,
  ) {
    return this.leave.cancelLeave(user, id, dto);
  }
}
