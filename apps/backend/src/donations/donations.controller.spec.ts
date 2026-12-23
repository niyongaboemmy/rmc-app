import { INestApplication, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { DonationsController } from './donations.controller';
import { DonationsService } from './donations.service';

/**
 * The receipt check shares the controller with `:id/status`, and both are
 * two-segment GETs. These cases pin down which handler each address reaches.
 */
describe('DonationsController routes', () => {
  let app: INestApplication;
  const service = {
    verifyReceipt: jest.fn(),
    refreshPaymentStatus: jest.fn(),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [DonationsController],
      providers: [{ provide: DonationsService, useValue: service }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('answers a receipt check with what the service found', async () => {
    service.verifyReceipt.mockResolvedValue({
      reference: 'DON-9cf4a5a2-1797967792728',
      total: 121,
      currency: 'RWF',
      gifts: 1,
      paidAt: new Date('2026-12-22T19:31:00.000Z'),
    });

    const res = await request(app.getHttpServer())
      .get('/donations/receipts/DON-9cf4a5a2-1797967792728')
      .expect(200);

    expect(service.verifyReceipt).toHaveBeenCalledWith('DON-9cf4a5a2-1797967792728');
    expect(res.body).toEqual({
      reference: 'DON-9cf4a5a2-1797967792728',
      total: 121,
      currency: 'RWF',
      gifts: 1,
      paidAt: '2026-12-22T19:31:00.000Z',
    });
  });

  it('answers 404 for a number the service does not vouch for', async () => {
    service.verifyReceipt.mockRejectedValue(new NotFoundException('Receipt not found'));

    await request(app.getHttpServer()).get('/donations/receipts/DON-00000000-0').expect(404);
  });

  it('hands over the number as printed, not as the address encodes it', async () => {
    service.verifyReceipt.mockResolvedValue({});

    await request(app.getHttpServer()).get('/donations/receipts/DON%2D9cf4a5a2%20x').expect(200);

    expect(service.verifyReceipt).toHaveBeenCalledWith('DON-9cf4a5a2 x');
  });

  it('still routes a donation status check to the status handler', async () => {
    service.refreshPaymentStatus.mockResolvedValue({ status: 'completed' });

    await request(app.getHttpServer())
      .get('/donations/9cf4a5a2-0000-4000-8000-000000000001/status')
      .expect(200);

    expect(service.refreshPaymentStatus).toHaveBeenCalledWith(
      '9cf4a5a2-0000-4000-8000-000000000001',
    );
    expect(service.verifyReceipt).not.toHaveBeenCalled();
  });

  it('treats "receipts/status" as a receipt number, not as a malformed donation id', async () => {
    service.verifyReceipt.mockRejectedValue(new NotFoundException('Receipt not found'));

    await request(app.getHttpServer()).get('/donations/receipts/status').expect(404);

    expect(service.verifyReceipt).toHaveBeenCalledWith('status');
    expect(service.refreshPaymentStatus).not.toHaveBeenCalled();
  });
});
