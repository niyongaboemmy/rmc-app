import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AdminOverviewController } from './admin-overview.controller';
import { AdminOverviewService } from './admin-overview.service';
import { DawahQuestion } from '../dawah/entities/dawah-question.entity';
import { FuneralModule } from '../funeral/funeral.module';
import { GoodConductRequest } from '../good-conduct/entities/good-conduct-request.entity';
import { HajjApplication } from '../hajj/entities/hajj-application.entity';
import { JobApplication } from '../job-applications/entities/job-application.entity';
import { MarriageApplication } from '../marriage/entities/marriage-application.entity';
import { MemberProfile } from '../members/entities/member-profile.entity';
import { ScholarshipApplication } from '../scholarship/entities/scholarship-application.entity';
import { TenderApplication } from '../tenders/entities/tender-application.entity';

/**
 * Cross-cutting counts for the admin panel's "pending" tags. Like FinanceModule
 * it only reads other modules' tables and owns no schema of its own.
 */
@Module({
  imports: [
    FuneralModule,
    TypeOrmModule.forFeature([
      MemberProfile,
      MarriageApplication,
      GoodConductRequest,
      TenderApplication,
      ScholarshipApplication,
      JobApplication,
      HajjApplication,
      DawahQuestion,
    ]),
  ],
  controllers: [AdminOverviewController],
  providers: [AdminOverviewService],
})
export class AdminOverviewModule {}
