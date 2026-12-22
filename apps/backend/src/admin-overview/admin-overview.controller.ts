import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AdminOverviewService, OverviewCaller, PendingCounts } from './admin-overview.service';
import {
  ActivityItem,
  OverviewLive,
  OverviewSummary,
  OverviewSummaryService,
} from './overview-summary.service';

/**
 * No `@Permissions()` on any of these, on purpose: there is no single
 * permission that fits, since each section is gated on its own. Any signed-in
 * caller may ask; the services answer only for the sections that caller can
 * open, so a caller with none gets an empty answer.
 */
@ApiTags('Admin — Overview')
@Controller('admin/overview')
@ApiBearerAuth()
export class AdminOverviewController {
  constructor(
    private readonly service: AdminOverviewService,
    private readonly summaries: OverviewSummaryService,
  ) {}

  @Get('pending')
  @ApiOperation({
    summary: 'How many items are waiting for staff, per section the caller can open',
  })
  pending(@CurrentUser() user: OverviewCaller): Promise<PendingCounts> {
    return this.service.pendingCounts(user);
  }

  @Get('summary')
  @ApiOperation({
    summary: 'What each service received over a date range, and where those requests stand',
  })
  @ApiQuery({ name: 'from', required: false, description: 'First day, YYYY-MM-DD (Rwanda time)' })
  @ApiQuery({ name: 'to', required: false, description: 'Last day, YYYY-MM-DD, included' })
  summary(
    @CurrentUser() user: OverviewCaller,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<OverviewSummary> {
    return this.summaries.summary(user, { from, to });
  }

  @Get('live')
  @ApiOperation({ summary: "Today's figures and the latest arrivals — polled by the dashboard" })
  live(@CurrentUser() user: OverviewCaller): Promise<OverviewLive> {
    return this.summaries.live(user);
  }

  @Get('activity')
  @ApiOperation({ summary: 'The latest arrivals across the sections the caller can open' })
  @ApiQuery({ name: 'limit', required: false, description: 'How many, 1–30 (default 10)' })
  activity(
    @CurrentUser() user: OverviewCaller,
    @Query('limit') limit?: string,
  ): Promise<ActivityItem[]> {
    return this.summaries.recentActivity(user, Number(limit) || 10);
  }
}
