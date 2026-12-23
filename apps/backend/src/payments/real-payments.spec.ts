import { realDonationSql, realMarriagePaymentSql } from './real-payments';
import { DonationsService } from '../donations/donations.service';
import { FinanceService } from '../finance/finance.service';
import { MarriageService } from '../marriage/marriage.service';

/**
 * A repository whose query builders answer nothing, and remember every
 * condition they were given — one list per builder, in the order they were made.
 */
function recordingRepo() {
  const builders: { conditions: string[] }[] = [];
  const createQueryBuilder = jest.fn((alias: string) => {
    const conditions: string[] = [];
    builders.push({ conditions });
    const qb: Record<string, unknown> = { alias };
    for (const method of [
      'select',
      'addSelect',
      'leftJoin',
      'leftJoinAndSelect',
      'groupBy',
      'addGroupBy',
      'orderBy',
      'addOrderBy',
      'skip',
      'take',
    ]) {
      qb[method] = jest.fn(() => qb);
    }
    for (const method of ['where', 'andWhere']) {
      qb[method] = jest.fn((condition: unknown) => {
        if (typeof condition === 'string') conditions.push(condition);
        return qb;
      });
    }
    qb.getMany = jest.fn().mockResolvedValue([]);
    qb.getManyAndCount = jest.fn().mockResolvedValue([[], 0]);
    qb.getRawMany = jest.fn().mockResolvedValue([]);
    qb.getRawOne = jest.fn().mockResolvedValue({});
    qb.getCount = jest.fn().mockResolvedValue(0);
    return qb;
  });
  return { builders, createQueryBuilder, find: jest.fn().mockResolvedValue([]) };
}

const squash = (sql: string) => sql.replace(/\s+/g, ' ');

describe('realDonationSql', () => {
  const sql = squash(realDonationSql('donation'));

  it('reads the merchant from the invoice the donation was charged on', () => {
    expect(sql).toContain(
      `"rp_inv"."transaction_id" = split_part("donation"."payment_reference", '|', 1) AND "rp_inv"."environment" = 'production'`,
    );
  });

  it('keeps an attempt that never got an invoice only from the day the site went live', () => {
    expect(sql).toContain(
      `"donation"."donated_at" >= (SELECT MIN("rp_first"."created_at") FROM "irembopay_invoices" "rp_first" WHERE "rp_first"."environment" = 'production')`,
    );
  });

  it('hides nothing on a database that never took a production payment', () => {
    expect(sql).toContain(
      `( NOT EXISTS (SELECT 1 FROM "irembopay_invoices" "rp_live" WHERE "rp_live"."environment" = 'production') OR `,
    );
  });

  it('is written for the alias of the query it joins', () => {
    expect(realDonationSql('d')).toContain('"d"."payment_reference"');
    expect(realDonationSql('d')).not.toContain('"donation".');
  });

  it('is one parenthesised condition, safe to AND with others', () => {
    expect(sql.startsWith('(')).toBe(true);
    expect(sql.endsWith(')')).toBe(true);
  });
});

describe('realMarriagePaymentSql', () => {
  const sql = squash(realMarriagePaymentSql('app'));

  it('keeps an application invoiced on the production merchant', () => {
    expect(sql).toContain(
      `"rp_inv"."reference_id" = "app"."id" AND "rp_inv"."environment" = 'production'`,
    );
  });

  it('keeps a payment an administrator confirmed by hand', () => {
    expect(sql).toContain(
      `"rp_tx"."application_id" = "app"."id" AND "rp_tx"."provider_ref" IS NULL AND "rp_tx"."status" = 'completed'`,
    );
  });

  it('keeps an application no gateway was ever asked to charge', () => {
    expect(sql).toContain(
      `NOT EXISTS (SELECT 1 FROM "marriage_transactions" "rp_tx" WHERE "rp_tx"."application_id" = "app"."id" AND "rp_tx"."provider_ref" IS NOT NULL)`,
    );
  });
});

describe('money reports leave test payments out', () => {
  const REAL_DONATION = realDonationSql('donation');
  const REAL_MARRIAGE = realMarriagePaymentSql('app');

  describe('donations', () => {
    const build = () => {
      const donations = recordingRepo();
      const campaigns = { find: jest.fn().mockResolvedValue([]) };
      const service = new DonationsService(
        donations as never,
        campaigns as never,
        null as never,
        null as never,
        null as never,
      );
      return { service, donations };
    };
    const everyQueryIsFiltered = (repo: ReturnType<typeof recordingRepo>, queries: number) => {
      expect(repo.builders).toHaveLength(queries);
      for (const { conditions } of repo.builders) expect(conditions).toContain(REAL_DONATION);
    };

    it('lists only real donations', async () => {
      const { service, donations } = build();
      await service.adminFindAll({});
      everyQueryIsFiltered(donations, 1);
    });

    it('totals only real donations, in every breakdown', async () => {
      const { service, donations } = build();
      await service.adminGetStats({});
      // by currency, by program, by status
      everyQueryIsFiltered(donations, 3);
    });

    it('charts only real donations', async () => {
      const { service, donations } = build();
      await service.adminGetDailyReceived(30, 'RWF');
      everyQueryIsFiltered(donations, 1);
    });

    it('exports only real donations', async () => {
      const { service, donations } = build();
      await service.adminExportXlsx({});
      everyQueryIsFiltered(donations, 1);
    });

    it('counts only real donations towards a fund, for the admin and for the public page', async () => {
      const admin = build();
      await admin.service.adminListCampaigns();
      everyQueryIsFiltered(admin.donations, 1);

      const visitor = build();
      await visitor.service.listPublicCampaigns();
      everyQueryIsFiltered(visitor.donations, 1);
    });
  });

  describe('marriage', () => {
    const build = () => {
      const applications = recordingRepo();
      const service = new (MarriageService as unknown as new (
        ...args: unknown[]
      ) => MarriageService)(applications);
      return { service, applications };
    };

    it('never counts a test payment as revenue, even where every application is counted', async () => {
      const { service, applications } = build();
      await service.adminGetStats({});

      const [total, byStatus, revenue] = applications.builders;
      expect(total.conditions).not.toContain(REAL_MARRIAGE);
      expect(byStatus.conditions).not.toContain(REAL_MARRIAGE);
      expect(revenue.conditions).toContain(REAL_MARRIAGE);
    });

    it('narrows the counts too for the Finance page', async () => {
      const { service, applications } = build();
      await service.adminGetStats({ realPaymentsOnly: true });

      expect(applications.builders).toHaveLength(3);
      for (const { conditions } of applications.builders) {
        expect(conditions.filter((c) => c === REAL_MARRIAGE)).toHaveLength(1);
      }
    });

    it('lists every application at the marriage desk, and only real payments for Finance', async () => {
      const desk = build();
      await desk.service.adminFindAll({});
      expect(desk.applications.builders[0].conditions).not.toContain(REAL_MARRIAGE);

      const finance = build();
      await finance.service.adminFindAll({ realPaymentsOnly: true });
      expect(finance.applications.builders[0].conditions).toContain(REAL_MARRIAGE);
    });
  });

  describe('payment history export', () => {
    it('reads both sides of the ledger without test payments', async () => {
      const donations = recordingRepo();
      const marriages = recordingRepo();
      const service = new FinanceService(donations as never, marriages as never);

      await service.exportPaymentsXlsx({ includeMarriage: true });

      expect(donations.builders[0].conditions).toEqual([REAL_DONATION]);
      expect(marriages.builders[0].conditions).toEqual([REAL_MARRIAGE]);
      // Nothing is read around the filter.
      expect(donations.find).not.toHaveBeenCalled();
      expect(marriages.find).not.toHaveBeenCalled();
    });
  });
});
