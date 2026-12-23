import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import * as QRCode from 'qrcode';

// ────────────────────────────────────────────────────────────────────────────
// Donation receipt — drawn client-side with pdf-lib, like the RMC certificates.
//
// It replaces a print-dialog popup of unstyled HTML. That popup depended on
// `window.open` + `window.print`, which in-app browsers (WhatsApp, Facebook)
// and most phones handle badly, and it left "save as PDF" to the donor. This
// produces the file itself, so "Download receipt" downloads a receipt.
//
// Every string arrives already translated: this module knows the layout, not
// the language. Text the standard PDF fonts cannot encode (Arabic fund names,
// the whole Arabic locale) is drawn by the browser onto a canvas and embedded
// as an image, so nothing silently disappears from an official document.
// ────────────────────────────────────────────────────────────────────────────

const PAGE_W = 595.28; // A4 portrait, points
const PAGE_H = 841.89;
const M = 46; // side margin

type Rgb = readonly [number, number, number];
const GREEN_DEEP: Rgb = [13, 61, 36]; // rmc-green-deep
const GREEN_DARK: Rgb = [20, 92, 56]; // rmc-green-dark
const GREEN: Rgb = [26, 122, 74]; // rmc-green
const GREEN_TINT: Rgb = [232, 245, 238]; // rmc-green-light
const GOLD: Rgb = [212, 160, 23]; // rmc-gold
const GOLD_LIGHT: Rgb = [240, 192, 64]; // rmc-gold-light
const INK: Rgb = [17, 24, 39];
const MUTED: Rgb = [107, 114, 128];
const RULE: Rgb = [229, 231, 235];
const WHITE: Rgb = [255, 255, 255];
const ON_GREEN_SOFT: Rgb = [203, 222, 211];

/** The letterhead is the organisation's registered name, not a translation. */
const ORG_NAME = 'RWANDA MUSLIM COMMUNITY';
const ORG_NAME_RW = "Umuryango w'Abayisilamu mu Rwanda";

type Weight = 'regular' | 'bold' | 'italic';
type Align = 'left' | 'right' | 'center';

export interface DonationReceiptLine {
  label: string;
  category?: string;
  amount: number;
}

/** Every visible word on the receipt, already in the donor's language. */
export interface DonationReceiptLabels {
  title: string;
  official: string;
  receivedFrom: string;
  anonymous: string;
  receiptNo: string;
  date: string;
  method: string;
  invoice: string;
  status: string;
  paid: string;
  /** Already interpolated, e.g. "Intention: Sadaqah Jariyah". */
  intention: string;
  monthlyRecurring: string;
  fund: string;
  amount: string;
  /** Already carries the "/ month" suffix for a recurring gift. */
  totalPaid: string;
  thanks: string;
  statement: string;
  generated: string;
  /** The heading beside the QR code, e.g. "Scan to verify". */
  scanToVerify: string;
  /** One sentence under it saying what scanning does. */
  verifyHint: string;
}

export interface DonationReceiptData {
  /** The payment reference the back office can look the gift up by. */
  reference: string;
  /** The payment provider's invoice number, when one was issued. */
  invoiceNumber?: string;
  dateStr: string;
  methodName: string;
  recurring: boolean;
  total: number;
  lines: DonationReceiptLine[];
  formatAmount: (amount: number) => string;
  donor: { name?: string; phone?: string; email?: string };
  org: { name?: string; address?: string; phone?: string; email?: string; website?: string };
  labels: DonationReceiptLabels;
  /** The official logo as PNG bytes. Omitted, the letterhead is text only. */
  logoPng?: Uint8Array;
  /**
   * The public page that confirms this receipt, printed as a QR code. Leave it
   * out when the reference is not one the back office can look up: a code that
   * opens "receipt not found" makes a genuine receipt look forged.
   */
  verifyUrl?: string;
}

// ── QR code ─────────────────────────────────────────────────────────────────

export interface QrShape {
  /** Modules per side. */
  size: number;
  /** Every dark module, as SVG path data in module units (y pointing down). */
  path: string;
}

/**
 * The QR code for `text` as one vector outline.
 *
 * Drawn as squares rather than embedded as a picture: it stays sharp at any
 * zoom and on any printer, and it needs no canvas — the route the certificates
 * take, which jsdom and some in-app browsers do not have. A run of dark modules
 * becomes one rectangle, and all of them one path, so a viewer fills them as a
 * single shape with no hairlines between neighbours.
 *
 * Medium error correction: a receipt gets folded, stamped and photocopied.
 */
export function qrShape(text: string): QrShape {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const { size, data } = modules;
  const runs: string[] = [];
  for (let row = 0; row < size; row += 1) {
    let col = 0;
    while (col < size) {
      if (!data[row * size + col]) {
        col += 1;
        continue;
      }
      let end = col;
      while (end < size && data[row * size + end]) end += 1;
      runs.push(`M ${col} ${row} h ${end - col} v 1 h ${col - end} z`);
      col = end;
    }
  }
  return { size, path: runs.join(' ') };
}

// ── Text that the standard fonts can and cannot draw ────────────────────────

/** Characters with a faithful ASCII stand-in the fonts do have. */
const TRANSLITERATE: Record<string, string> = {
  ʿ: "'",
  ʾ: "'",
  ʻ: "'",
  ʼ: "'",
  '\u00a0': ' ',
  '\u200e': '',
  '\u200f': '',
  '\u2192': '->',
};

/**
 * Rewrites `text` using only characters in `supported`.
 *
 * `lossless` is false when something had to be dropped outright — Arabic, for
 * one. A macron is not a loss: "Jazāk" reads correctly as "Jazak", where
 * deleting the letter (what a plain strip does) leaves "Jazk".
 */
export function foldToCharset(
  text: string,
  supported: ReadonlySet<number>,
): { text: string; lossless: boolean } {
  let out = '';
  let lossless = true;
  for (const ch of (text ?? '').replace(/\s+/g, ' ')) {
    if (supported.has(ch.codePointAt(0)!)) {
      out += ch;
      continue;
    }
    const mapped = TRANSLITERATE[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (Array.from(base).every((c) => supported.has(c.codePointAt(0)!))) {
      out += base; // an accent the font lacks, or a lone combining mark ('')
      continue;
    }
    lossless = false;
  }
  return { text: out.trim(), lossless };
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/** How many canvas pixels stand behind one PDF point — keeps raster text crisp in print. */
const RASTER_SCALE = 4;

function canvasContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return null;
  // jsdom implements <canvas> as a stub that only logs "not implemented".
  if (/jsdom/i.test(navigator.userAgent)) return null;
  try {
    return document.createElement('canvas').getContext('2d');
  } catch {
    return null;
  }
}

/**
 * The site's own typefaces, Latin first. The Latin face has no Arabic letters,
 * so Arabic falls through to the Arabic face — while a phone number or
 * "IremboPay" inside an Arabic line stays in the sans-serif the rest of the
 * receipt is set in, instead of the Arabic face's serif Latin.
 */
function canvasFontFamily(): string {
  const root = getComputedStyle(document.documentElement);
  return [
    // Only the webfont itself. The variable goes on to name a metric-matched
    // fallback that is really Arial, and Arial does have Arabic letters: listed
    // here, it would draw the Arabic before the Arabic face got a turn.
    root.getPropertyValue('--font-latin').split(',')[0].trim(),
    root.getPropertyValue('--font-arabic').trim(),
    '"Noto Naskh Arabic"',
    'system-ui',
    '"Segoe UI"',
    'Tahoma',
    'Arial',
    'sans-serif',
  ]
    .filter(Boolean)
    .join(', ');
}

/** Arabic letterforms are smaller than Latin ones at the same point size. */
const ARABIC_SCALE = 1.15;

/** The canvas font for `text`, and the point size it is really drawn at. */
function canvasFont(text: string, size: number, weight: Weight): { font: string; size: number } {
  const rtl = RTL.test(text);
  const drawn = rtl ? size * ARABIC_SCALE : size;
  // Arabic has no italic; a browser fakes one by slanting it the wrong way.
  const style = weight === 'italic' && !rtl ? 'italic ' : '';
  return {
    font: `${style}${weight === 'bold' ? 700 : 400} ${drawn * RASTER_SCALE}px ${canvasFontFamily()}`,
    size: drawn,
  };
}

/**
 * Loads the webfont subsets `texts` need before anything is measured.
 *
 * A face the page has not used yet is not loaded yet, and the canvas would
 * measure in a fallback: lines would be wrapped and centred for one typeface,
 * then drawn in another.
 */
async function loadCanvasFonts(texts: Array<string | undefined>): Promise<void> {
  if (!canvasContext() || !document.fonts?.load) return;
  const sample = texts.filter(Boolean).join(' ');
  await Promise.all(
    (['regular', 'bold'] as const).map((weight) =>
      document.fonts.load(canvasFont(sample, 12, weight).font, sample).catch(() => undefined),
    ),
  );
}

// ── Drawing ─────────────────────────────────────────────────────────────────

interface TextOptions {
  /** Anchor x: the left edge, right edge or centre, per `align`. */
  x: number;
  /** Baseline, measured from the top of the page. */
  y: number;
  size: number;
  weight?: Weight;
  color?: Rgb;
  align?: Align;
  /** Shrinks, then truncates, to stay inside this width. */
  maxWidth?: number;
  /** Extra space between letters — for small uppercase labels. */
  tracking?: number;
}

const pdfColor = ([r, g, b]: Rgb) => rgb(r / 255, g / 255, b / 255);
const fromTop = (y: number) => PAGE_H - y;

class Painter {
  page!: PDFPage;
  private readonly supported: Set<number>;
  private readonly canRasterize = canvasContext() !== null;

  constructor(
    private readonly pdf: PDFDocument,
    private readonly fonts: Record<Weight, PDFFont>,
  ) {
    this.supported = new Set(fonts.regular.getCharacterSet());
  }

  /** The text as it will be drawn, and whether a canvas has to draw it. */
  private resolve(text: string): { text: string; raster: boolean } {
    const folded = foldToCharset(text, this.supported);
    if (!folded.lossless && this.canRasterize) return { text: (text ?? '').trim(), raster: true };
    return { text: folded.text, raster: false };
  }

  private vectorWidth(text: string, size: number, weight: Weight, tracking = 0): number {
    return (
      this.fonts[weight].widthOfTextAtSize(text, size) + tracking * Math.max(0, Array.from(text).length - 1)
    );
  }

  private rasterWidth(text: string, size: number, weight: Weight): number {
    const ctx = canvasContext();
    if (!ctx) return 0;
    ctx.font = canvasFont(text, size, weight).font;
    return ctx.measureText(text).width / RASTER_SCALE;
  }

  measure(text: string, size: number, weight: Weight = 'regular', tracking = 0): number {
    const r = this.resolve(text);
    return r.raster
      ? this.rasterWidth(r.text, size, weight)
      : this.vectorWidth(r.text, size, weight, tracking);
  }

  /** Greedy word wrap. Each returned line is drawn — and shaped — on its own. */
  wrap(text: string, size: number, weight: Weight, maxWidth: number): string[] {
    const words = (text ?? '').split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && this.measure(candidate, size, weight) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  /**
   * `wrap` with the same number of lines, evened out. A centred paragraph set
   * greedily tends to end on one stranded word.
   */
  wrapBalanced(text: string, size: number, weight: Weight, maxWidth: number): string[] {
    let best = this.wrap(text, size, weight, maxWidth);
    if (best.length < 2) return best;
    const lineCount = best.length;
    let low = maxWidth / lineCount;
    let high = maxWidth;
    for (let i = 0; i < 8; i += 1) {
      const mid = (low + high) / 2;
      const lines = this.wrap(text, size, weight, mid);
      if (lines.length <= lineCount) {
        best = lines;
        high = mid;
      } else {
        low = mid;
      }
    }
    return best;
  }

  /** Draws one line and returns the width it took. */
  async text(text: string, o: TextOptions): Promise<number> {
    const weight = o.weight ?? 'regular';
    const color = o.color ?? INK;
    const align = o.align ?? 'left';
    const r = this.resolve(text);
    if (!r.text) return 0;

    const left = (width: number) =>
      align === 'right' ? o.x - width : align === 'center' ? o.x - width / 2 : o.x;

    if (r.raster) {
      const image = await this.rasterize(r.text, o.size, weight, color);
      if (!image) return 0;
      const fit = o.maxWidth && image.width > o.maxWidth ? o.maxWidth / image.width : 1;
      const width = image.width * fit;
      // The bitmap carries transparent padding on every side; it is placed so
      // the ink, not the padding, lands on the anchor and the baseline.
      this.page.drawImage(image.png, {
        x: left(width) - image.pad * fit,
        y: fromTop(o.y) - (image.descent + image.pad) * fit,
        width: (image.width + image.pad * 2) * fit,
        height: (image.ascent + image.descent + image.pad * 2) * fit,
      });
      return width;
    }

    const font = this.fonts[weight];
    const tracking = o.tracking ?? 0;
    let value = r.text;
    let size = o.size;
    const maxWidth = o.maxWidth;
    if (maxWidth && this.vectorWidth(value, size, weight, tracking) > maxWidth) {
      const fits = (candidate: string) =>
        this.vectorWidth(candidate, size, weight, tracking) <= maxWidth + 0.01;
      // Shrink first: a long name set slightly smaller beats a name cut short.
      // Letter widths scale with the size; the tracking between them does not.
      const letters = this.vectorWidth(value, o.size, weight);
      const spacing = this.vectorWidth(value, o.size, weight, tracking) - letters;
      size = Math.max(o.size * 0.72, (o.size * (maxWidth - spacing)) / letters);
      // Cut only what still does not fit at the smallest size.
      if (!fits(value)) {
        while (value.length > 1 && !fits(`${value}…`)) value = value.slice(0, -1).trimEnd();
        value = `${value}…`;
      }
    }

    const width = this.vectorWidth(value, size, weight, tracking);
    let x = left(width);
    const y = fromTop(o.y);
    if (!tracking) {
      this.page.drawText(value, { x, y, size, font, color: pdfColor(color) });
      return width;
    }
    for (const ch of value) {
      this.page.drawText(ch, { x, y, size, font, color: pdfColor(color) });
      x += font.widthOfTextAtSize(ch, size) + tracking;
    }
    return width;
  }

  /** A block of wrapped lines; returns the baseline after the last one. */
  async paragraph(
    text: string,
    o: TextOptions & { maxWidth: number; lineHeight: number },
  ): Promise<number> {
    let y = o.y;
    const weight = o.weight ?? 'regular';
    const lines =
      o.align === 'center'
        ? this.wrapBalanced(text, o.size, weight, o.maxWidth)
        : this.wrap(text, o.size, weight, o.maxWidth);
    for (const line of lines) {
      await this.text(line, { ...o, y });
      y += o.lineHeight;
    }
    return y;
  }

  private async rasterize(
    text: string,
    size: number,
    weight: Weight,
    color: Rgb,
  ): Promise<{ png: PDFImage; width: number; ascent: number; descent: number; pad: number } | null> {
    const ctx = canvasContext();
    if (!ctx) return null;
    const { font, size: drawn } = canvasFont(text, size, weight);
    try {
      // A webfont the page has not needed yet is not loaded yet.
      await document.fonts?.load(font, text);
    } catch {
      /* the fallback families still draw it */
    }

    ctx.font = font;
    const metrics = ctx.measureText(text);
    const px = drawn * RASTER_SCALE;
    const pad = Math.ceil(px * 0.2);
    const ascent = Math.ceil(metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent ?? px);
    const descent = Math.ceil(
      metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent ?? px * 0.3,
    );
    const width = Math.ceil(metrics.width);

    const canvas = ctx.canvas;
    canvas.width = width + pad * 2;
    canvas.height = ascent + descent + pad * 2;
    // Resizing a canvas resets its state.
    ctx.font = font;
    ctx.direction = RTL.test(text) ? 'rtl' : 'ltr';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = `rgb(${color.join(',')})`;
    ctx.fillText(text, pad, pad + ascent);

    const base64 = canvas.toDataURL('image/png').split(',')[1];
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const png = await this.pdf.embedPng(bytes);
    // All in PDF points. `width` is the text's own advance, without the padding.
    return {
      png,
      width: width / RASTER_SCALE,
      ascent: ascent / RASTER_SCALE,
      descent: descent / RASTER_SCALE,
      pad: pad / RASTER_SCALE,
    };
  }

  rect(x: number, yTop: number, width: number, height: number, color: Rgb) {
    this.page.drawRectangle({ x, y: fromTop(yTop + height), width, height, color: pdfColor(color) });
  }

  rule(x1: number, x2: number, y: number, color: Rgb = RULE, thickness = 0.5) {
    this.page.drawLine({
      start: { x: x1, y: fromTop(y) },
      end: { x: x2, y: fromTop(y) },
      thickness,
      color: pdfColor(color),
    });
  }

  /** A fully rounded bar — pdf-lib has no rounded rectangle of its own. */
  pill(x: number, yTop: number, width: number, height: number, color: Rgb) {
    const r = height / 2;
    const fill = pdfColor(color);
    this.page.drawRectangle({
      x: x + r,
      y: fromTop(yTop + height),
      width: Math.max(0, width - height),
      height,
      color: fill,
    });
    this.page.drawCircle({ x: x + r, y: fromTop(yTop + r), size: r, color: fill });
    this.page.drawCircle({ x: x + width - r, y: fromTop(yTop + r), size: r, color: fill });
  }

  image(image: PDFImage, x: number, yTop: number, width: number, height: number) {
    this.page.drawImage(image, { x, y: fromTop(yTop + height), width, height });
  }

  /** A QR code `width` points across, its top-left corner at (x, yTop). */
  qr(shape: QrShape, x: number, yTop: number, width: number, color: Rgb) {
    this.page.drawSvgPath(shape.path, {
      x,
      y: fromTop(yTop),
      scale: width / shape.size,
      color: pdfColor(color),
      borderWidth: 0,
    });
  }
}

// ── Layout ──────────────────────────────────────────────────────────────────

const HEADER_H = 116;
const CONTINUED_HEADER_H = 50;
/** Nothing in the body may be drawn below this line — the footer owns the rest. */
const BODY_BOTTOM = PAGE_H - 100;

/**
 * Builds the receipt and returns the PDF bytes.
 *
 * The document states that the money was received. Build it only for a payment
 * the backend has confirmed — there is deliberately no "pending" variant.
 */
export async function buildDonationReceipt(data: DonationReceiptData): Promise<Uint8Array> {
  const { labels } = data;
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${foldAscii(labels.title)} ${data.reference}`.trim());
  pdf.setAuthor('Rwanda Muslim Community');
  pdf.setSubject('Donation receipt');
  pdf.setCreator(data.org.website || 'Rwanda Muslim Community');

  const p = new Painter(pdf, {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
  });

  await loadCanvasFonts([
    ...Object.values(labels),
    ...Object.values(data.donor),
    ...Object.values(data.org),
    ...data.lines.flatMap((line) => [line.label, line.category]),
    data.methodName,
    data.dateStr,
  ]);

  let qr: QrShape | undefined;
  if (data.verifyUrl?.trim()) {
    try {
      qr = qrShape(data.verifyUrl.trim());
    } catch {
      // Too long to encode, say. The receipt is still a receipt without it.
    }
  }

  let logo: PDFImage | undefined;
  if (data.logoPng) {
    try {
      logo = await pdf.embedPng(data.logoPng);
    } catch {
      // A receipt without its logo is still a receipt; one that fails to build is not.
    }
  }

  const right = PAGE_W - M;

  const drawFooter = async () => {
    p.rule(M, right, PAGE_H - 80, GOLD, 0.75);
    const contact = [data.org.name, data.org.address, data.org.phone, data.org.email]
      .map((part) => (part ?? '').trim())
      .filter(Boolean)
      .join('   |   ');
    await p.text(contact, {
      x: PAGE_W / 2,
      y: PAGE_H - 62,
      size: 8,
      color: MUTED,
      align: 'center',
      maxWidth: PAGE_W - M * 2,
    });
    await p.text(labels.generated, {
      x: PAGE_W / 2,
      y: PAGE_H - 48,
      size: 7.5,
      color: MUTED,
      align: 'center',
      maxWidth: PAGE_W - M * 2,
    });
    p.rect(0, PAGE_H - 16, PAGE_W, 16, GREEN_DEEP);
    p.rect(0, PAGE_H - 18, PAGE_W, 2, GOLD);
  };

  /** Adds a page with its header and footer; returns where the body starts. */
  const addPage = async (first: boolean): Promise<number> => {
    p.page = pdf.addPage([PAGE_W, PAGE_H]);
    // A PDF page has no background of its own. Viewers assume white, but
    // thumbnailers (chat apps, Finder) often do not, and show the page black.
    p.rect(0, 0, PAGE_W, PAGE_H, WHITE);
    const height = first ? HEADER_H : CONTINUED_HEADER_H;
    p.rect(0, 0, PAGE_W, height, GREEN_DEEP);
    p.rect(0, height, PAGE_W, 3, GOLD);

    if (first) {
      // The logo's crescent is white, so it lives on the green band — on white
      // paper half the emblem would vanish.
      const LOGO = 64;
      const textX = logo ? M + LOGO + 14 : M;
      if (logo) p.image(logo, M, (HEADER_H - LOGO) / 2, LOGO, LOGO);
      const nameEnd =
        textX + (await p.text(ORG_NAME, { x: textX, y: 52, size: 15.5, weight: 'bold', color: WHITE }));
      const subtitleEnd =
        textX +
        (await p.text(ORG_NAME_RW, { x: textX, y: 69, size: 9.5, weight: 'italic', color: ON_GREEN_SOFT }));
      if (data.org.website) {
        await p.text(data.org.website, { x: textX, y: 86, size: 8.5, color: GOLD_LIGHT });
      }
      await p.text(labels.official.toUpperCase(), {
        x: right,
        y: 50,
        size: 7.5,
        weight: 'bold',
        color: GOLD_LIGHT,
        align: 'right',
        tracking: 1.1,
        // Shares its line with the organisation's name.
        maxWidth: right - nameEnd - 18,
      });
      await p.text(labels.title, {
        x: right,
        y: 76,
        size: 20,
        weight: 'bold',
        color: WHITE,
        align: 'right',
        // Sits lower, beside the shorter second line — a long title in another
        // language gets that room rather than being squeezed.
        maxWidth: right - subtitleEnd - 22,
      });
    } else {
      await p.text(ORG_NAME, { x: M, y: 30, size: 10.5, weight: 'bold', color: WHITE });
      await p.text(`${labels.title} - ${data.reference}`, {
        x: right,
        y: 30,
        size: 9,
        color: ON_GREEN_SOFT,
        align: 'right',
        maxWidth: 280,
      });
    }

    await drawFooter();
    return height + 3 + 34;
  };

  let y = await addPage(true);

  // ── Who gave, and the facts of the payment ────────────────────────────────
  const top = y;
  await p.text(labels.receivedFrom.toUpperCase(), {
    x: M,
    y: top,
    size: 7.5,
    weight: 'bold',
    color: MUTED,
    tracking: 0.9,
    maxWidth: 232,
  });
  await p.text(data.donor.name?.trim() || labels.anonymous, {
    x: M,
    y: top + 21,
    size: 14,
    weight: 'bold',
    maxWidth: 232,
  });
  let leftBottom = top + 21;
  for (const detail of [data.donor.phone, data.donor.email]) {
    if (!detail?.trim()) continue;
    leftBottom += 15;
    await p.text(detail, { x: M, y: leftBottom, size: 9.5, color: MUTED, maxWidth: 232 });
  }

  const metaX = 298;
  const facts: Array<{ label: string; value: string; status?: boolean }> = [
    { label: labels.receiptNo, value: data.reference },
    { label: labels.date, value: data.dateStr },
    { label: labels.method, value: data.methodName },
    ...(data.invoiceNumber ? [{ label: labels.invoice, value: data.invoiceNumber }] : []),
    { label: labels.status, value: labels.paid, status: true },
  ];
  let rowY = top;
  for (const fact of facts) {
    const labelWidth = await p.text(fact.label, {
      x: metaX,
      y: rowY,
      size: 8.5,
      color: MUTED,
      maxWidth: 110,
    });
    const room = right - metaX - labelWidth - 12;
    if (fact.status) {
      const text = fact.value.toUpperCase();
      const width = Math.min(room, p.measure(text, 7.5, 'bold', 0.7) + 18);
      p.pill(right - width, rowY - 10.5, width, 15, GREEN);
      await p.text(text, {
        x: right - width / 2,
        y: rowY - 0.4,
        size: 7.5,
        weight: 'bold',
        color: WHITE,
        align: 'center',
        tracking: 0.7,
        maxWidth: width - 12,
      });
    } else {
      await p.text(fact.value, {
        x: right,
        y: rowY,
        size: 9.5,
        weight: 'bold',
        align: 'right',
        maxWidth: room,
      });
    }
    p.rule(metaX, right, rowY + 7);
    rowY += 19;
  }

  y = Math.max(leftBottom, rowY - 19 + 7) + 22;

  // ── Intention ─────────────────────────────────────────────────────────────
  let chipX = M;
  for (const chip of [labels.intention, data.recurring ? labels.monthlyRecurring : '']) {
    if (!chip.trim()) continue;
    const width = Math.min(p.measure(chip, 8.5, 'bold') + 22, right - chipX);
    p.pill(chipX, y, width, 20, GREEN_TINT);
    await p.text(chip, {
      x: chipX + width / 2,
      y: y + 13.2,
      size: 8.5,
      weight: 'bold',
      color: GREEN_DARK,
      align: 'center',
      maxWidth: width - 16,
    });
    chipX += width + 8;
  }
  y += 20 + 22;

  // ── What was given ────────────────────────────────────────────────────────
  const tableHeader = async () => {
    p.rect(M, y, right - M, 24, GREEN_TINT);
    await p.text(labels.fund.toUpperCase(), {
      x: M + 12,
      y: y + 15.4,
      size: 7.5,
      weight: 'bold',
      color: GREEN_DARK,
      tracking: 0.9,
      maxWidth: 250,
    });
    await p.text(labels.amount.toUpperCase(), {
      x: right - 12,
      y: y + 15.4,
      size: 7.5,
      weight: 'bold',
      color: GREEN_DARK,
      align: 'right',
      tracking: 0.9,
      maxWidth: 150,
    });
    y += 24;
  };
  await tableHeader();

  const ROW_H = 38;
  const LABEL_LEADING = 13;
  for (const line of data.lines) {
    const amount = data.formatAmount(line.amount);
    const labelRoom = right - M - 24 - Math.min(170, p.measure(amount, 10.5, 'bold')) - 18;
    // "Where most needed" is both a fund and its own category; say it once.
    const category =
      line.category?.trim().toLowerCase() === line.label.trim().toLowerCase()
        ? ''
        : line.category?.trim();
    // A campaign title can run long. It wraps onto a second line rather than
    // being cut: this is the donor's record of what they gave to.
    const wrapped = p.wrap(line.label, 10.5, 'bold', labelRoom);
    const labelLines =
      wrapped.length > 2 ? [wrapped[0], wrapped.slice(1).join(' ')] : wrapped.length ? wrapped : [''];
    const rowHeight = ROW_H + (labelLines.length - 1) * LABEL_LEADING;

    if (y + rowHeight > BODY_BOTTOM) {
      y = await addPage(false);
      await tableHeader();
    }
    await p.text(amount, {
      x: right - 12,
      y: y + rowHeight / 2 + 3.5,
      size: 10.5,
      weight: 'bold',
      align: 'right',
      maxWidth: 170,
    });
    let labelY = category || labelLines.length > 1 ? y + 16.5 : y + 22.5;
    for (const labelLine of labelLines) {
      await p.text(labelLine, { x: M + 12, y: labelY, size: 10.5, weight: 'bold', maxWidth: labelRoom });
      labelY += LABEL_LEADING;
    }
    if (category) {
      await p.text(category, { x: M + 12, y: labelY, size: 8.5, color: MUTED, maxWidth: labelRoom });
    }
    y += rowHeight;
    p.rule(M, right, y);
  }

  // ── Total and the code that verifies it, then thanks ──────────────────────
  const TOTAL_W = 280;
  const TOTAL_H = 50;
  const totalX = right - TOTAL_W;
  // About an inch: comfortably read by a phone from a printed page.
  const QR_SIZE = 72;
  const HINT_SIZE = 8;
  const HINT_LEADING = 11;
  // The code sits in the room to the left of the total, its caption beside it.
  const captionX = M + QR_SIZE + 12;
  const captionWidth = totalX - 14 - captionX;
  const hintLines = qr ? p.wrap(labels.verifyHint, HINT_SIZE, 'regular', captionWidth) : [];
  // Heading, a gap, then the hint — measured from the top of the heading's
  // capitals to the last baseline.
  const captionHeight = 6 + (hintLines.length ? 4 + hintLines.length * HINT_LEADING : 0);
  // A long hint in another language makes the row taller; it is never cut.
  const rowHeight = qr ? Math.max(TOTAL_H, QR_SIZE, captionHeight) : TOTAL_H;

  const thanksLines = p.wrap(labels.thanks, 10.5, 'italic', 420);
  const statementLines = p.wrap(labels.statement, 8.5, 'regular', 420);
  const closingHeight = 16 + rowHeight + 34 + thanksLines.length * 15 + 6 + statementLines.length * 12.5;
  if (y + closingHeight > BODY_BOTTOM) y = await addPage(false);

  y += 16;
  const rowTop = y;

  if (qr) {
    // The page margin, the gap to the caption and the space above and below are
    // the code's quiet zone: nothing is drawn within four modules of it, which
    // is what a scanner needs clear.
    p.qr(qr, M, rowTop + (rowHeight - QR_SIZE) / 2, QR_SIZE, GREEN_DEEP);
    let captionY = rowTop + (rowHeight - captionHeight) / 2 + 6;
    await p.text(labels.scanToVerify.toUpperCase(), {
      x: captionX,
      y: captionY,
      size: 7.5,
      weight: 'bold',
      color: GREEN_DARK,
      tracking: 0.9,
      maxWidth: captionWidth,
    });
    captionY += 4;
    for (const line of hintLines) {
      captionY += HINT_LEADING;
      await p.text(line, {
        x: captionX,
        y: captionY,
        size: HINT_SIZE,
        color: MUTED,
        maxWidth: captionWidth,
      });
    }
  }

  // The total keeps its own height, centred in the row beside the taller code.
  y = rowTop + (rowHeight - TOTAL_H) / 2;
  p.rect(totalX, y, TOTAL_W, TOTAL_H, GREEN_DEEP);
  p.rect(totalX, y, 4, TOTAL_H, GOLD);
  // The amount is the point of the box: it takes what it needs, up to a limit,
  // and the label is set in the room that is left.
  const totalText = data.formatAmount(data.total);
  const totalRoom = TOTAL_W - 18 - 16;
  const totalWidth = Math.min(p.measure(totalText, 18, 'bold'), totalRoom - 70);
  await p.text(labels.totalPaid.toUpperCase(), {
    x: totalX + 18,
    y: y + 28.2,
    size: 8,
    weight: 'bold',
    color: ON_GREEN_SOFT,
    tracking: 0.8,
    maxWidth: totalRoom - totalWidth - 14,
  });
  await p.text(totalText, {
    x: right - 16,
    y: y + 32,
    size: 18,
    weight: 'bold',
    color: WHITE,
    align: 'right',
    maxWidth: totalWidth,
  });
  y = rowTop + rowHeight + 34;

  y = await p.paragraph(labels.thanks, {
    x: PAGE_W / 2,
    y,
    size: 10.5,
    weight: 'italic',
    color: GREEN_DARK,
    align: 'center',
    maxWidth: 420,
    lineHeight: 15,
  });
  await p.paragraph(labels.statement, {
    x: PAGE_W / 2,
    y: y + 6,
    size: 8.5,
    color: MUTED,
    align: 'center',
    maxWidth: 420,
    lineHeight: 12.5,
  });

  return pdf.save();
}

/** PDF metadata is Latin-1 at best; keep the title readable in any viewer. */
function foldAscii(text: string): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

/** Builds the receipt and wraps it in an `application/pdf` Blob. */
export async function buildDonationReceiptBlob(data: DonationReceiptData): Promise<Blob> {
  const bytes = await buildDonationReceipt(data);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: 'application/pdf' });
}

/** Suggested download filename for a receipt. */
export function donationReceiptFileName(reference: string): string {
  const safe = (reference ?? '').replace(/[^A-Za-z0-9-]+/g, '');
  return `RMC-Donation-Receipt${safe ? `-${safe}` : ''}.pdf`;
}
