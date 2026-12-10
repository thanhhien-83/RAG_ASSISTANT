import {
  Controller,
  Get,
  Patch,
  Post,
  Param,
  Body,
  ParseIntPipe,
} from '@nestjs/common';
import { AdminService } from './admin.service';
import { LockUserDto } from './dto/lock-user.dto';

@Controller()
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('admin/stats')
  async getAdminStats() {
    return this.adminService.getSystemOverviewStats();
  }

  @Get('stats')
  async getStatsAlias() {
    return this.adminService.getSystemOverviewStats();
  }

  @Get('users')
  async getUsers() {
    return this.adminService.getAllUsers();
  }

  @Get('admin/users')
  async getAdminUsers() {
    return this.adminService.getAllUsers();
  }

  @Patch('users/:id/lock')
  async lockOrUnlockUserPatch(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: LockUserDto,
  ) {
    return this.adminService.toggleOrSetUserLock(id, dto);
  }

  @Post('users/:id/lock')
  async lockOrUnlockUserPost(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: LockUserDto,
  ) {
    return this.adminService.toggleOrSetUserLock(id, dto);
  }

  @Patch('admin/users/:id/lock')
  async adminLockOrUnlockUser(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: LockUserDto,
  ) {
    return this.adminService.toggleOrSetUserLock(id, dto);
  }
}

