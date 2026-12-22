import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, Not } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import * as QRCode from 'qrcode';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { MemberProfile, ApprovalStatus, MemberStatus } from './entities/member-profile.entity';
import { User } from '../users/entities/user.entity';
import { RegisterMemberDto } from './dto/register-member.dto';
import { ApproveMemberDto, ApprovalAction } from './dto/approve-member.dto';
import { UpdateMemberStatusDto } from './dto/update-member-status.dto';
import { allocateMembershipNumber } from '../common/utils/membership-number';
import { applyDateRange } from '../common/utils/date-range';

@Injectable()
export class MembersService {
  constructor(
    @InjectRepository(MemberProfile) private profiles: Repository<MemberProfile>,
    @InjectRepository(User) private users: Repository<User>,
    private readonly config: ConfigService,
  ) {}

  /**
   * Completes the member registration form.
   *
   * Signup already created a profile row to reserve a membership number, so this
   * fills that stub in rather than creating a second one — the old code read any
   * existing profile as "already registered" and threw 409, which every account
   * triggered, making the endpoint permanently unreachable. `registered_at`
   * (migration 058) is what actually separates the two states.
   *
   * The membership number is never reissued here. It was allocated at signup and
   * may already have been shown to the member; re-rolling it on submission would
   * change an identifier they had been given.
   */
  async register(userId: string, dto: RegisterMemberDto): Promise<MemberProfile> {
    if (dto.nationalId) {
      const nationalIdConflict = await this.profiles.findOne({
        where: { nationalId: dto.nationalId },
      });
      if (nationalIdConflict && nationalIdConflict.userId !== userId) {
        throw new ConflictException('National ID already registered');
      }
    }

    // One transaction: the legacy branch allocates a membership number, and a
    // number claimed for a submission that then fails must not be burned.
    return this.profiles.manager.transaction(async (manager) => {
      const repo = manager.getRepository(MemberProfile);
      const existing = await repo.findOne({ where: { userId } });

      if (existing?.registeredAt) {
        throw new ConflictException('Member profile already exists for this user');
      }

      // Accounts predating signup creating a profile still arrive here with none.
      const profile =
        existing ??
        repo.create({
          userId,
          membershipNumber: await allocateMembershipNumber(manager),
          joinedDate: new Date(),
          approvalStatus: ApprovalStatus.PENDING,
          memberStatus: MemberStatus.ACTIVE,
        });

      Object.assign(profile, dto, {
        registeredAt: new Date(),
        consentDate: dto.consentGiven ? new Date() : null,
      });

      return repo.save(profile);
    });
  }

  /**
   * `registered` (the default) lists people who submitted the registration form —
   * what "members" means everywhere this is shown. Signup reserves a profile row
   * for every account, so without this filter the list was really a list of user
   * accounts, and each one carried an Approve button for a form nobody had filled
   * in.
   *
   * `unregistered` is the deliberate view of those stubs — accounts that signed up
   * and never completed registration, which is a useful follow-up list rather than
   * something to hide. `all` preserves the old behaviour for anyone who wants it.
   */
  async findAll(filters: {
    search?: string;
    mosqueId?: string;
    districtId?: string;
    category?: string;
    approvalStatus?: string;
    memberStatus?: string;
    registrationState?: 'registered' | 'unregistered' | 'all';
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }) {
    const page = filters.page ?? 1;
    const limit = Math.min(filters.limit ?? 50, 100);
    const skip = (page - 1) * limit;

    const qb = this.profiles
      .createQueryBuilder('mp')
      .leftJoinAndSelect('mp.user', 'u')
      .skip(skip)
      .take(limit)
      .orderBy('mp.createdAt', 'DESC');

    // Only the two explicit opt-outs widen the list; anything else — including a
    // typo'd query param — falls back to registered rather than quietly showing
    // every account.
    if (filters.registrationState === 'unregistered') {
      qb.andWhere('mp.registered_at IS NULL');
    } else if (filters.registrationState !== 'all') {
      qb.andWhere('mp.registered_at IS NOT NULL');
    }

    if (filters.search) {
      qb.andWhere(
        '(u.first_name ILIKE :s OR u.last_name ILIKE :s OR u.email ILIKE :s OR mp.membership_number ILIKE :s OR mp.national_id ILIKE :s)',
        { s: `%${filters.search}%` },
      );
    }
    if (filters.mosqueId) qb.andWhere('mp.mosque_id = :mosqueId', { mosqueId: filters.mosqueId });
    if (filters.districtId)
      qb.andWhere('mp.district_id = :districtId', { districtId: filters.districtId });
    if (filters.category) qb.andWhere('mp.category = :category', { category: filters.category });
    if (filters.approvalStatus)
      qb.andWhere('mp.approval_status = :approvalStatus', {
        approvalStatus: filters.approvalStatus,
      });
    if (filters.memberStatus)
      qb.andWhere('mp.member_status = :memberStatus', { memberStatus: filters.memberStatus });
    // When the application reached us: the day the form was submitted, or — for
    // an account that never submitted one — the day the account was opened.
    applyDateRange(qb, 'COALESCE(mp.registered_at, mp.created_at)', filters);

    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async findById(id: string): Promise<MemberProfile> {
    const profile = await this.profiles.findOne({ where: { id }, relations: ['user'] });
    if (!profile) throw new NotFoundException('Member profile not found');
    return profile;
  }

  async findByUserId(userId: string): Promise<MemberProfile> {
    const profile = await this.profiles.findOne({ where: { userId }, relations: ['user'] });
    if (!profile) throw new NotFoundException('Member profile not found');
    return profile;
  }

  async approve(id: string, adminId: string, dto: ApproveMemberDto): Promise<MemberProfile> {
    const profile = await this.findById(id);

    /**
     * A stub reserved at signup is `pending` like a real applicant, so without
     * this an admin could approve someone who never submitted the form — no
     * national ID, no mosque, no consent — and the approval would look identical
     * to a reviewed one. There is nothing to review, so there is nothing to
     * approve or reject.
     */
    if (!profile.registeredAt) {
      throw new BadRequestException('Member has not submitted a registration yet');
    }

    if (profile.approvalStatus !== ApprovalStatus.PENDING) {
      throw new BadRequestException('Profile is not in pending state');
    }

    if (dto.action === ApprovalAction.APPROVE) {
      profile.approvalStatus = ApprovalStatus.APPROVED;
      profile.approvedBy = adminId;
      profile.approvedAt = new Date();
      profile.rejectionReason = null;
    } else {
      if (!dto.reason) throw new BadRequestException('Rejection reason is required');
      profile.approvalStatus = ApprovalStatus.REJECTED;
      profile.rejectionReason = dto.reason;
    }

    return this.profiles.save(profile);
  }

  async updateStatus(
    id: string,
    adminId: string,
    dto: UpdateMemberStatusDto,
  ): Promise<MemberProfile> {
    const profile = await this.findById(id);
    profile.memberStatus = dto.status;
    profile.statusReason = dto.reason ?? null;
    profile.statusChangedBy = adminId;
    profile.statusChangedAt = new Date();
    return this.profiles.save(profile);
  }

  async updateCategory(id: string, category: string): Promise<MemberProfile> {
    const profile = await this.findById(id);
    profile.category = category;
    return this.profiles.save(profile);
  }

  async updatePhotoKey(userId: string, photoKey: string): Promise<MemberProfile> {
    const profile = await this.findByUserId(userId);
    profile.photoKey = photoKey;
    return this.profiles.save(profile);
  }

  async generateDigitalIdCard(id: string): Promise<Buffer> {
    const profile = await this.findById(id);
    const user = profile.user;
    const frontendUrl = this.config.get<string>('FRONTEND_URL') || 'https://isengesho.com';

    const qrData = JSON.stringify({
      membershipNumber: profile.membershipNumber,
      name: `${user.firstName} ${user.lastName}`,
      category: profile.category,
      issued: new Date().toISOString().split('T')[0],
      verify: `${frontendUrl}/verify/${profile.membershipNumber}`,
    });

    const qrCodeDataUrl = await QRCode.toDataURL(qrData, { width: 150, margin: 1 });
    const qrImageBytes = Buffer.from(qrCodeDataUrl.split(',')[1], 'base64');

    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([340, 210]);
    const { width, height } = page.getSize();

    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

    // Background gradient (green header)
    page.drawRectangle({ x: 0, y: height - 60, width, height: 60, color: rgb(0.1, 0.48, 0.29) });

    // Title
    page.drawText('RWANDA MUSLIM COMMUNITY', {
      x: 12,
      y: height - 25,
      size: 11,
      font,
      color: rgb(1, 1, 1),
    });
    page.drawText('Digital Membership Card', {
      x: 12,
      y: height - 42,
      size: 8,
      font: fontRegular,
      color: rgb(0.85, 0.85, 0.85),
    });

    // Member name
    page.drawText(`${user.firstName} ${user.lastName}`, {
      x: 12,
      y: height - 80,
      size: 14,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });

    // Details
    const details = [
      ['Membership No:', profile.membershipNumber],
      ['Category:', profile.category.charAt(0).toUpperCase() + profile.category.slice(1)],
      ['Joined:', profile.joinedDate?.toString().split('T')[0] ?? ''],
      [
        'Status:',
        profile.approvalStatus === 'approved' ? 'ACTIVE' : profile.approvalStatus.toUpperCase(),
      ],
    ];
    details.forEach(([label, value], i) => {
      page.drawText(label, {
        x: 12,
        y: height - 105 - i * 20,
        size: 8,
        font,
        color: rgb(0.4, 0.4, 0.4),
      });
      page.drawText(value, {
        x: 110,
        y: height - 105 - i * 20,
        size: 8,
        font: fontRegular,
        color: rgb(0.1, 0.1, 0.1),
      });
    });

    // QR code
    const qrImage = await pdfDoc.embedPng(qrImageBytes);
    page.drawImage(qrImage, { x: width - 130, y: 15, width: 110, height: 110 });

    // Footer
    page.drawRectangle({ x: 0, y: 0, width, height: 14, color: rgb(0.1, 0.48, 0.29) });
    page.drawText('rmc.org.rw  |  Valid only with QR verification', {
      x: 10,
      y: 3,
      size: 6,
      font: fontRegular,
      color: rgb(1, 1, 1),
    });

    const pdfBytes = await pdfDoc.save();
    return Buffer.from(pdfBytes);
  }

  /**
   * Counts registered members only. Every one of these numbers previously
   * included the profile stub created at signup, so `total` was a count of user
   * accounts and `pending` mixed "waiting for an admin to review" together with
   * "never applied" — the review queue read as far longer than it was.
   *
   * `unregistered` reports the stubs rather than dropping them, so the figures
   * still reconcile against the account total.
   */
  getStatistics() {
    const registered = { registeredAt: Not(IsNull()) };
    return Promise.all([
      this.profiles.count({ where: registered }),
      this.profiles.count({ where: { ...registered, approvalStatus: ApprovalStatus.APPROVED } }),
      this.profiles.count({ where: { ...registered, approvalStatus: ApprovalStatus.PENDING } }),
      this.profiles.count({ where: { ...registered, approvalStatus: ApprovalStatus.REJECTED } }),
      this.profiles.count({ where: { registeredAt: IsNull() } }),
    ]).then(([total, approved, pending, rejected, unregistered]) => ({
      total,
      approved,
      pending,
      rejected,
      unregistered,
    }));
  }

  /** Registrations per day, keyed on submission rather than account creation. */
  async getWeeklyStats(): Promise<{ day: string; count: number }[]> {
    const rows = await this.profiles
      .createQueryBuilder('mp')
      .select("TO_CHAR(mp.registered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')", 'day')
      .addSelect('COUNT(*)', 'count')
      .where("mp.registered_at >= NOW() - INTERVAL '7 days'")
      .groupBy("TO_CHAR(mp.registered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
      .orderBy('day', 'ASC')
      .getRawMany<{ day: string; count: string }>();
    return rows.map((r) => ({ day: r.day, count: parseInt(r.count, 10) }));
  }
}
