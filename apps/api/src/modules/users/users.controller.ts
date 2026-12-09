import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CreateUserDto, UpdateUserDto, UserQueryDto } from './dto/users.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth('access-token')
@Controller('users')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'ADMIN')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @ApiOperation({ summary: 'Create a user account (Super Admin / Admin)' })
  @ApiResponse({ status: 201, description: 'User created' })
  @ApiResponse({ status: 409, description: 'Email already in use' })
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateUserDto) {
    return this.usersService.create(actor, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List users — paginated, searchable, filterable by role/status' })
  list(@Query() query: UserQueryDto) {
    return this.usersService.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one user' })
  findById(@Param('id') id: string) {
    return this.usersService.findById(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a user (name, phone, role, password reset, active flag)' })
  update(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.usersService.update(actor, id, dto);
  }

  @Post(':id/deactivate')
  @ApiOperation({ summary: 'Deactivate a user (they can no longer log in; history is kept)' })
  @ApiResponse({ status: 400, description: 'Last Super Admin or self-deactivation' })
  deactivate(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.usersService.deactivate(actor, id);
  }

  @Post(':id/reactivate')
  @ApiOperation({ summary: 'Reactivate a deactivated user' })
  reactivate(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.usersService.reactivate(actor, id);
  }
}
