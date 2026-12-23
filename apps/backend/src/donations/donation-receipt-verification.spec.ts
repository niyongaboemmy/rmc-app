import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DonationsService } from './donations.service';
import { Donation, DonationStatus } from './entities/donation.entity';
import { DonationCampaign } from './entities/donation-campaign.entity';
import { PaymentGatewayService } from '../payments/payment-gateway.service';
import { SmsService } from '../integrations/sms/sms.service';

/**
 * The public check behind the QR code on a donation receipt.
 *
 * Two things matter here. It must only vouch for money that was really
 * received, and — being reachable by anyone with the number — it must say
 * nothing about who gave it.
 */
describe('Donation receipt verification', () => {
  let service: DonationsService;
  let donations: { find: jest.Mock };

  const REFERENCE = 'DON-9cf4a5a2-1797967792728';

  const gift = (over: Partial<Donation> = {}): Donation =>
    ({
      id: '9cf4a5a2-0000-0000-0000-000000000001',
      // What Postgres returns for a `decimal` column.
      amount: '121.00' as unknown as number,
      currency: 'RWF',
      status: DonationStatus.COMPLETED,
      paymentReference: REFERENCE,
      donorName: 'Amina Uwase',
      donorPhone: '+250780000000',
      donorEmail: 'amina@example.org',
      message: 'niyyah:sadaqah|category:education|fund:madrassa',
      donatedAt: new Date('2026-12-22T19:31:00.000Z'),
      ...over,
    }) as Donation;

  beforeEach(async () => {
    donations = { find: jest.fn().mockResolvedValue([]) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DonationsService,
        { provide: getRepositoryToken(Donation), useValue: donations },
        { provide: getRepositoryToken(DonationCampaign), useValue: { findOne: jest.fn() } },
        { provide: PaymentGatewayService, useValue: {} },
        { provide: SmsService, useValue: { sendSms: jest.fn() } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();
    service = module.get(DonationsService);
  });

  it('confirms a paid receipt with its amount and date', async () => {
    donations.find.mockResolvedValue([gift()]);

    await expect(service.verifyReceipt(REFERENCE)).resolves.toEqual({
      reference: REFERENCE,
      total: 121,
      currency: 'RWF',
      gifts: 1,
      paidAt: new Date('2026-12-22T19:31:00.000Z'),
    });
    expect(donations.find).toHaveBeenCalledWith({ where: { paymentReference: REFERENCE } });
  });

  it('adds up every gift the one payment covered', async () => {
    donations.find.mockResolvedValue([
      gift({ amount: '5000.00' as unknown as number }),
      gift({
        amount: '2500.50' as unknown as number,
        donatedAt: new Date('2026-12-22T19:30:58.000Z'),
      }),
    ]);

    const result = await service.verifyReceipt(REFERENCE);

    expect(result.total).toBe(7500.5);
    expect(result.gifts).toBe(2);
    expect(result.paidAt).toEqual(new Date('2026-12-22T19:30:58.000Z'));
  });

  it('says nothing about the donor', async () => {
    donations.find.mockResolvedValue([gift()]);

    const result = await service.verifyReceipt(REFERENCE);

    expect(Object.keys(result).sort()).toEqual([
      'currency',
      'gifts',
      'paidAt',
      'reference',
      'total',
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Amina|780000000|example\.org|niyyah/);
  });

  it('does not know a number that was never issued', async () => {
    await expect(service.verifyReceipt('DON-00000000-0000000000000')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([DonationStatus.PENDING, DonationStatus.FAILED, DonationStatus.REFUNDED])(
    'does not vouch for a %s payment, and answers as if the number did not exist',
    async (status) => {
      donations.find.mockResolvedValue([gift({ status })]);

      await expect(service.verifyReceipt(REFERENCE)).rejects.toThrow('Receipt not found');
    },
  );

  it('does not vouch for a basket that is only partly paid', async () => {
    donations.find.mockResolvedValue([gift(), gift({ status: DonationStatus.REFUNDED })]);

    await expect(service.verifyReceipt(REFERENCE)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ignores the spaces a copied number arrives with', async () => {
    donations.find.mockResolvedValue([gift()]);

    await service.verifyReceipt(`  ${REFERENCE} `);

    expect(donations.find).toHaveBeenCalledWith({ where: { paymentReference: REFERENCE } });
  });

  it.each(['', '   ', 'x'.repeat(101)])(
    'rejects a number that cannot exist without querying for it',
    async (reference) => {
      await expect(service.verifyReceipt(reference)).rejects.toBeInstanceOf(NotFoundException);
      expect(donations.find).not.toHaveBeenCalled();
    },
  );
});
