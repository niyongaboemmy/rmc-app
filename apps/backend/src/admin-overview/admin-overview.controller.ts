import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AdminOverviewService, OverviewCaller, PendingCounts } from './admin-overview.service';

@ApiTags('Admin — Overview')
@Controller('admin/overview')
@ApiBearerAuth()
export class AdminOverviewController {
  constructor(private readonly service: AdminOverviewService) {}

  /**
   * No `@Permissions()` on purpose: there is no single permission that fits,
   * since each section is gated on its own. Any signed-in caller may ask; the
   * service answers only for the sections that caller can open, so a caller
   * with none gets an empty object.
   */
  @Get('pending')
  @ApiOperation({
    summary: 'How many items are waiting for staff, per section the caller can open',
  })
  pending(@CurrentUser() user: OverviewCaller): Promise<PendingCounts> {
    return this.service.pendingCounts(user);
  }
}
