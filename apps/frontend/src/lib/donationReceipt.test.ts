import { inflateSync } from 'zlib';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  buildDonationReceipt,
  donationReceiptFileName,
  foldToCharset,
  type DonationReceiptData,
} from './donationReceipt';

const LABELS: DonationReceiptData['labels'] = {
  title: 'Donation Receipt',
  official: 'Official receipt',
  receivedFrom: 'Received from',
  anonymous: 'Anonymous donor',
  receiptNo: 'Receipt No.',
  date: 'Date',
  method: 'Method',
  invoice: 'Invoice No.',
  status: 'Status',
  paid: 'Paid',
  intention: 'Intention: Sadaqah Jariyah',
  monthlyRecurring: 'Monthly recurring',
  fund: 'Fund',
  amount: 'Amount',
  totalPaid: 'Total paid',
  thanks: 'Jazāk Allāhu khayran for your generosity.',
  statement: 'This receipt confirms a donation received by the Rwanda Muslim Community.',
  generated: 'This receipt was generated electronically at rwandamuslim.org.',
};

function receipt(overrides: Partial<DonationReceiptData> = {}): DonationReceiptData {
  return {
    reference: 'DON-383d8ae1-1797938317579',
    invoiceNumber: '886356885478',
    dateStr: '22 December 2026 at 13:18',
    methodName: 'Online payment (IremboPay)',
    recurring: false,
    total: 200,
    lines: [{ label: 'RMC Annual Scholarship Awards Ceremony', category: 'Dawah', amount: 200 }],
    formatAmount: (n) => `RWF ${n.toLocaleString('en-US')}`,
    donor: { name: 'Amina Uwase', phone: '+250780000000' },
    org: {
      name: 'Rwanda Muslim Community',
      address: 'Kigali, Rwanda — RMC Head Office',
      phone: '(+250) 788 308 436',
      email: 'info@example.org',
      website: 'rwandamuslim.org',
    },
    labels: LABELS,
    ...overrides,
  };
}

/** Every run of text drawn with the built-in fonts, in drawing order. */
async function drawnText(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes);
  const runs: string[] = [];
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    if (object.dict.get(PDFName.of('Filter')) !== PDFName.of('FlateDecode')) continue;
    let content: string;
    try {
      content = inflateSync(Buffer.from(object.contents)).toString('latin1');
    } catch {
      continue; // an image, not page content
    }
    const shown = /<([0-9A-Fa-f]+)> Tj/g;
    for (let m = shown.exec(content); m; m = shown.exec(content)) {
      runs.push(Buffer.from(m[1], 'hex').toString('latin1'));
    }
  }
  return runs;
}

/** WinAnsi for "…", which the receipt appends to text it had to cut. */
const ELLIPSIS = '\x85';

const ASCII = new Set(Array.from({ length: 95 }, (_, i) => i + 32));

describe('foldToCharset', () => {
  it('keeps text the font can already draw', () => {
    expect(foldToCharset('RWF 200 paid', ASCII)).toEqual({ text: 'RWF 200 paid', lossless: true });
  });

  it('drops only the accent from a letter the font lacks', () => {
    // The thank-you line is transliterated Arabic; losing the whole word to a
    // missing macron would leave "Jaz k All hu" on an official document.
    expect(foldToCharset('Jazāk Allāhu khayran', ASCII)).toEqual({
      text: 'Jazak Allahu khayran',
      lossless: true,
    });
  });

  it('reports a loss when a script has no stand-in', () => {
    const folded = foldToCharset('صدقة جارية', ASCII);
    expect(folded.lossless).toBe(false);
    expect(folded.text).toBe('');
  });

  it('collapses whitespace so a pasted name cannot break the layout', () => {
    expect(foldToCharset('  Amina \n\t Uwase ', ASCII).text).toBe('Amina Uwase');
  });
});

describe('buildDonationReceipt', () => {
  it('produces a one-page PDF titled with the payment reference', async () => {
    const bytes = await buildDonationReceipt(receipt());
    expect(Buffer.from(bytes.slice(0, 5)).toString('latin1')).toBe('%PDF-');

    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe('Donation Receipt DON-383d8ae1-1797938317579');
  });

  it('prints the facts of the payment in full', async () => {
    const runs = await drawnText(await buildDonationReceipt(receipt()));
    expect(runs).toEqual(
      expect.arrayContaining([
        'Amina Uwase',
        'DON-383d8ae1-1797938317579',
        '886356885478',
        'Online payment (IremboPay)',
        'RMC Annual Scholarship Awards Ceremony',
        'RWF 200',
      ]),
    );
  });

  it('shrinks text beside long Kinyarwanda labels instead of cutting it', async () => {
    // Text that had to shrink to fit was also being cut: the receipt number
    // came out as "DON-383d8ae1-17979383175…", useless for looking a gift up.
    const runs = await drawnText(
      await buildDonationReceipt(
        receipt({
          methodName: 'Kwishyura kuri interineti (IremboPay)',
          labels: {
            ...LABELS,
            title: "Inyemezabwishyu y'Impano",
            official: 'Inyemezabwishyu yemewe',
            receiptNo: "Nomero y'inyemezabwishyu",
            method: 'Uburyo bwo kwishyura',
            totalPaid: 'Igiteranyo cyishyuwe',
          },
        }),
      ),
    );
    expect(runs).toEqual(
      expect.arrayContaining([
        'DON-383d8ae1-1797938317579',
        'Kwishyura kuri interineti (IremboPay)',
        "Inyemezabwishyu y'Impano",
      ]),
    );
    expect(runs.filter((run) => run.includes(ELLIPSIS))).toEqual([]);
  });

  it('continues onto further pages rather than dropping gifts from a long basket', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => ({
      label: `Fund number ${i + 1}`,
      category: 'Sadaqah',
      amount: 1000,
    }));
    const bytes = await buildDonationReceipt(receipt({ lines, total: 40_000 }));
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(1);
  });

  it('still builds for an anonymous gift with no invoice, logo or contact details', async () => {
    const bytes = await buildDonationReceipt(
      receipt({ donor: {}, org: {}, invoiceNumber: undefined, logoPng: undefined }),
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });

  it('builds without the logo when the logo bytes are not a PNG', async () => {
    const bytes = await buildDonationReceipt(receipt({ logoPng: new Uint8Array([1, 2, 3, 4]) }));
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });

  it('builds when every label is Arabic and no canvas is available to draw it', async () => {
    // jsdom has no canvas. The receipt must degrade, not throw: pdf-lib raises
    // on any character its standard fonts cannot encode.
    const arabic = Object.fromEntries(
      Object.keys(LABELS).map((key) => [key, 'إيصال تبرّع']),
    ) as unknown as DonationReceiptData['labels'];
    const bytes = await buildDonationReceipt(
      receipt({
        labels: arabic,
        donor: { name: 'أمينة' },
        lines: [{ label: 'صندوق المنح الدراسية', category: 'الدعوة', amount: 200 }],
      }),
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
});

describe('donationReceiptFileName', () => {
  it('names the file after the reference', () => {
    expect(donationReceiptFileName('DON-383d8ae1-1797938317579')).toBe(
      'RMC-Donation-Receipt-DON-383d8ae1-1797938317579.pdf',
    );
  });

  it('strips anything that is not safe in a filename', () => {
    expect(donationReceiptFileName('../a b/c?.pdf')).toBe('RMC-Donation-Receipt-abcpdf.pdf');
    expect(donationReceiptFileName('')).toBe('RMC-Donation-Receipt.pdf');
  });
});
