import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AdminOverviewController } from './admin-overview.controller';
import { AdminOverviewService } from './admin-overview.service';
import { OverviewSummaryService } from './overview-summary.service';
import { ContactMessage } from '../contact-messages/entities/contact-message.entity';
import { DawahQuestion } from '../dawah/entities/dawah-question.entity';
import { Donation } from '../donations/entities/donation.entity';
import { FuneralRequest } from '../funeral/entities/funeral-request.entity';
import { FuneralModule } from '../funeral/funeral.module';
import { GoodConductRequest } from '../good-conduct/entities/good-conduct-request.entity';
import { HajjApplication } from '../hajj/entities/hajj-application.entity';
import { JobApplication } from '../job-applications/entities/job-application.entity';
import { MarriageApplication } from '../marriage/entities/marriage-application.entity';
import { MemberProfile } from '../members/entities/member-profile.entity';
import { Mosque } from '../mosques/entities/mosque.entity';
import { ScholarshipApplication } from '../scholarship/entities/scholarship-application.entity';
import { School } from '../schools/entities/school.entity';
import { Subscriber } from '../subscribers/entities/subscriber.entity';
import { TenderApplication } from '../tenders/entities/tender-application.entity';
import { User } from '../users/entities/user.entity';

/**
 * Cross-cutting figures for the admin panel: the "pending" tags, and the
 * dashboard's summary, today's numbers and activity feed. Like FinanceModule it
 * only reads other modules' tables and owns no schema of its own.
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
      FuneralRequest,
      Donation,
      ContactMessage,
      User,
      Mosque,
      School,
      Subscriber,
    ]),
  ],
  controllers: [AdminOverviewController],
  providers: [AdminOverviewService, OverviewSummaryService],
})
export class AdminOverviewModule {}
