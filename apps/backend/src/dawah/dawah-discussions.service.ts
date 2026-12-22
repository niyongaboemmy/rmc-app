import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, MoreThan, Not, Repository } from 'typeorm';
import { DawahQuestion } from './entities/dawah-question.entity';
import { DawahModerationLog, type ModerationAction } from './entities/dawah-moderation-log.entity';
import { DawahCategory } from './entities/dawah-category.entity';
import { DawahQuestionRating } from './entities/dawah-question-rating.entity';
import { User } from '../users/entities/user.entity';
import { createHash, randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../integrations/email/email.service';
import { answeredEmail } from './discussions-notifications';
import { postExcerpt, renderAnswerWithToc, renderPostMarkdown } from './discussions-markdown';
import { slugify } from './dawah-slug.util';
import { DISCUSSION_LIMITS, RELATED_LIMIT } from './discussions.constants';
import type { QueryDiscussionsDto } from './dto/query-discussions.dto';
import type { CreateQuestionDto } from './dto/create-question.dto';
import type { AnswerQuestionDto, CreateEntryDto } from './dto/create-entry.dto';
import type { RateQuestionDto } from './dto/rate-question.dto';
import { applyDateRange } from '../common/utils/date-range';

/**
 * The searchable text of an entry, as ONE expression used everywhere it is needed.
 *
 * Written once because it has to be identical in three places — the WHERE clause, the
 * ts_rank ordering, and the GIN index in migration 050 — and a GIN index on an expression
 * is only used when the query repeats it byte-for-byte. Three hand-copied string literals
 * are three chances to drift into a silent sequential scan.
 *
 * `q` is the query-builder alias for dawah_questions; the migration spells the same
 * expression with bare column names.
 */
const FTS_VECTOR = `to_tsvector('simple', coalesce(q.title, '') || ' ' || coalesce(q.body, '') || ' ' || coalesce(q.answer_body, '') || ' ' || coalesce(q.summary, '') || ' ' || coalesce(q.answer_summary, ''))`;

/**
 * Dawah Q&A — an editorial knowledge base, not a forum.
 *
 * ── The model, and how it differs from the one this file used to hold ────────────────
 *
 * RMC authors the answers. A row therefore arrives one of two ways: an admin writes both
 * halves at once (`createEntry`), or a member submits a question (`submitQuestion`) and an
 * admin answers it later (`answerQuestion`). Nothing is public until it has an answer.
 *
 * That single fact removed most of this service. Member-authored answers are gone, and
 * with them voting (nothing to rank against one authoritative answer), the scholar
 * release/verify split (every answer is already RMC's word), and member reporting (an
 * appeal to the moderators against something the moderators wrote).
 *
 * ── toPublic() is still the single most important thing in this file ─────────────────
 *
 * It remains the ONLY way a row reaches a response. What it guards has changed: the old
 * risk was leaking an anonymous asker's identity, so anonymity was a projection concern.
 * Here the asker is **never projected at all** — a published entry is a question and RMC's
 * answer, with no "asked by". That is a stronger guarantee than the flag it replaces:
 * there is no field to leak, in any status, for any caller.
 *
 * The answerer IS named, deliberately. The old code put it well: "Verified by RMC" with
 * nobody behind it is an institution hiding behind itself.
 */
/**
 * One-way hash for the values this module stores about an anonymous rater.
 *
 * Both the browser token and the IP are identifiers a reader never consented to have
 * kept, so neither is stored in the clear — a dump of the ratings table has to be
 * useless as a list of who read what. No pepper: these are dedupe keys compared only
 * against hashes computed the same way, never secrets that have to survive a guess.
 */
function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

@Injectable()
export class DawahDiscussionsService {
  private readonly logger = new Logger(DawahDiscussionsService.name);

  constructor(
    @InjectRepository(DawahQuestion) private readonly questions: Repository<DawahQuestion>,
    @InjectRepository(DawahCategory) private readonly categories: Repository<DawahCategory>,
    @InjectRepository(DawahQuestionRating)
    private readonly ratings: Repository<DawahQuestionRating>,
    private readonly dataSource: DataSource,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  /**
   * The public projection of one Q&A entry. Everything the client is allowed to know.
   *
   * ABSENT ON PURPOSE — each is a decision, not an oversight:
   *   · author / authorId — who ASKED is never public; see the class comment
   *   · body / answerBody — markdown source; the client renders nothing, it gets HTML
   *   · status            — only published rows reach a public route anyway
   */
  toPublic(question: DawahQuestion) {
    // Rendered once, for both the HTML and its contents list: the ids in the markup
    // and the ids in the list have to be the same ones, and rendering twice is the
    // way they quietly stop being.
    const answer = renderAnswerWithToc(question.answerBody);
    return {
      id: question.id,
      slug: question.slug,
      title: question.title,
      // Rendered and sanitised HERE, on read — not stored as HTML. A DOMPurify fix next
      // year protects every entry already written; input-time sanitising would not.
      // Plain text, shown as a lede above the question. Falls back to a derived
      // excerpt for entries an admin has not summarised yet.
      summary: question.summary?.trim() || postExcerpt(question.answerBody, 300),
      // No fallback: an absent answer summary renders nothing, where an absent
      // listing summary must still fill a card. Deriving one would just repeat
      // the lede a few lines below itself.
      answerSummary: question.answerSummary?.trim() || null,
      bodyHtml: renderPostMarkdown(question.body),
      answerHtml: answer.html,
      /**
       * The answer's headings, for a table of contents. Empty for most entries —
       * a short ruling has no headings, and a list of one is not a contents list.
       * The client decides when it is worth showing.
       */
      answerToc: answer.toc,
      language: question.language,
      category: question.category ?? null,
      answeredAt: question.answeredAt,
      viewCount: question.viewCount,
      publishedAt: question.publishedAt,
      createdAt: question.createdAt,
    };
  }

  /**
   * The listing projection: enough to decide whether to open an entry, and no more.
   *
   * Deliberately NOT toPublic(). That returns `bodyHtml` and `answerHtml` fully
   * rendered, so a page of twelve carried twelve complete answers whether or not
   * anyone opened one — the list was shipping the whole knowledge base to show a
   * fragment of it.
   *
   * `summary` is plain text and rendered as a lede, so nothing here needs the
   * markdown renderer at all. When an admin has not written one yet, postExcerpt
   * derives it from the answer: it renders and strips tags properly rather than
   * slicing raw markdown, which would cut a link in half and leak the syntax.
   */
  private toListItem(question: DawahQuestion) {
    return {
      id: question.id,
      slug: question.slug,
      title: question.title,
      summary: question.summary?.trim() || postExcerpt(question.answerBody, 300),
      language: question.language,
      category: question.category ?? null,
      answeredAt: question.answeredAt,
      viewCount: question.viewCount,
      publishedAt: question.publishedAt,
      createdAt: question.createdAt,
    };
  }

  /**
   * The categories that actually have published answers, with how many.
   *
   * NOT added to the shared `categories` endpoint: that taxonomy is used by courses
   * and the library too, and hanging a discussions count off it would make every
   * caller pay for a join none of them asked for.
   *
   * Empty categories are omitted. One in the list is a promise that opening it
   * shows something, and a category with nothing published in it reads as a broken
   * link rather than as an empty shelf — the same reason the Essential panel builds
   * its tabs from the entries rather than from the taxonomy.
   */
  async listCategoriesWithCounts() {
    const rows = await this.questions
      .createQueryBuilder('q')
      .innerJoin('q.category', 'c')
      .select('c.id', 'id')
      .addSelect('c.slug', 'slug')
      .addSelect('c.name_en', 'nameEn')
      .addSelect('c.name_rw', 'nameRw')
      .addSelect('c.name_ar', 'nameAr')
      .addSelect('c.sort_order', 'sortOrder')
      .addSelect('COUNT(q.id)', 'count')
      .where('q.status = :status', { status: 'published' })
      .andWhere('c.is_active = true')
      .groupBy('c.id')
      .addGroupBy('c.slug')
      .addGroupBy('c.name_en')
      .addGroupBy('c.name_rw')
      .addGroupBy('c.name_ar')
      .addGroupBy('c.sort_order')
      .orderBy('c.sort_order', 'ASC')
      .getRawMany<{
        id: string;
        slug: string;
        nameEn: string;
        nameRw: string;
        nameAr: string;
        count: string;
      }>();

    // COUNT comes back as a string from the driver; the client wants a number.
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      nameEn: r.nameEn,
      nameRw: r.nameRw,
      nameAr: r.nameAr,
      count: Number(r.count),
    }));
  }

  /** The listing. Published only — enforced here, so no route can forget to. */
  async list(query: QueryDiscussionsDto) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 12));

    const qb = this.questions
      .createQueryBuilder('q')
      .leftJoinAndSelect('q.category', 'category')
      // No answeredBy join: the public shapes no longer carry who answered, so
      // loading the user and their RBAC role was two joins per listing page for a
      // field nothing reads. The admin projections below still join it.
      .where('q.status = :status', { status: 'published' });

    if (query.category) {
      qb.andWhere('category.slug = :category', { category: query.category });
    }
    // Only the affirmative narrows. `essential=false` means "do not restrict",
    // not "show the un-curated ones" — nothing asks for that, and reading it as a
    // filter would make the parameter's absence and its negation behave
    // differently for no reason.
    if (query.essential === 'true') {
      qb.andWhere('q.isEssential = true');
    }
    if (query.language) {
      qb.andWhere('q.language = :language', { language: query.language });
    }

    // Full-text search across the question AND RMC's answer — the answer is usually the
    // substance, and the phrase a reader remembers may appear only there.
    //
    // ⚠ This expression MUST match the GIN index in migration 050 BYTE-FOR-BYTE. A GIN
    // index on an expression is only usable when the query repeats it exactly; change one
    // without the other and Postgres silently stops using the index and rebuilds the vector
    // per row. No error, no wrong rows — just a sequential scan that only hurts once the
    // table is big.
    //
    // websearch_to_tsquery accepts what a human types ("wudu travelling", quoted phrases,
    // -exclusions) without throwing on punctuation the way to_tsquery does.
    const searchTerm = query.search?.trim();
    if (searchTerm) {
      qb.andWhere(`${FTS_VECTOR} @@ websearch_to_tsquery('simple', :q)`, { q: searchTerm });
    }

    // NOTE: orderBy() takes ENTITY PROPERTY paths (publishedAt), never column names
    // (published_at). A column name typechecks perfectly and throws "Cannot read properties
    // of undefined (reading 'databaseName')" at runtime. Verified the hard way.
    if (searchTerm) {
      // Relevance first when there is a query — a keyword match sorted by date buries the
      // best hit under whatever was published most recently.
      qb.addSelect(`ts_rank(${FTS_VECTOR}, websearch_to_tsquery('simple', :q))`, 'rank')
        .orderBy('rank', 'DESC')
        .addOrderBy('q.publishedAt', 'DESC');
    } else if (query.sort === 'popular') {
      // Views first, then recency. Without the tie-break every unread entry shares a
      // count of 0 and Postgres may return them in any order it likes — so the tail
      // would reshuffle between two identical requests, and paginating over it would
      // repeat some rows and skip others.
      qb.orderBy('q.viewCount', 'DESC').addOrderBy('q.publishedAt', 'DESC');
    } else {
      // Publication order, NOT creation order: a question asked in March and answered in
      // July belongs at the top of the list in July, not buried back in March.
      qb.orderBy('q.publishedAt', 'DESC');
    }

    const [items, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { items: items.map((q) => this.toListItem(q)), total, page, limit };
  }

  /**
   * One entry. 404 — never 403 — for anything not published.
   *
   * A 403 confirms the row exists, which turns the status code itself into a notice:
   * "your question was rejected" is a message RMC should choose to send, not one the HTTP
   * layer leaks to anyone who guesses a slug.
   */
  async bySlug(slug: string) {
    const question = await this.questions.findOne({
      where: { slug, status: 'published' },
      relations: { category: true },
    });
    if (!question) throw new NotFoundException('Question not found');

    // NOT counted here. Rendering is not reading: Next.js prefetches this page's
    // payload when a card is hovered or scrolled into view, which server-renders it
    // and would count a view for an entry nobody opened. Scrolling the listing
    // alone inflated every count. `recordView` is called from the client instead.
    return this.toPublic(question);
  }

  /**
   * Bump a view counter without letting it break the read.
   *
   * Deliberately not awaited and deliberately swallowing its own errors — the same
   * discipline as DawahBookService.bumpCounter. A reader must never see a page fail
   * because a stats UPDATE hit a lock. The entry is the product; the number is not.
   */
  /**
   * Count one read, from the client.
   *
   * Public and unauthenticated, like the rating. 404s anything not published, for
   * the same reason `bySlug` does: the status code must not become a way to probe
   * which slugs exist as unpublished rows.
   */
  async recordView(slug: string): Promise<{ counted: boolean }> {
    const question = await this.questions.findOne({
      where: { slug, status: 'published' },
      select: { id: true },
    });
    if (!question) throw new NotFoundException('Question not found');

    this.bumpViewCount(question.id);
    return { counted: true };
  }

  private bumpViewCount(id: string): void {
    void this.questions
      .increment({ id }, 'viewCount', 1)
      .catch((err) =>
        this.logger.warn(`Failed to bump view_count for question ${id}: ${err.message}`),
      );
  }

  /**
   * Record "was this answer helpful?" from one browser.
   *
   * 404s anything not published, for the same reason `bySlug` does: the status code must
   * not become a way to probe which slugs exist as unpublished rows.
   *
   * ── Why ON CONFLICT rather than find-then-save ──────────────────────────────────────
   *
   * A reader who double-clicks, or who changes their mind from yes to no, sends a second
   * POST against the same (question, voter) pair. Read-then-write loses that race and
   * surfaces a unique-constraint violation as a 500 on what is a perfectly ordinary
   * action; the upsert makes the second write update the first. `updated_at` moves so the
   * change of mind is visible, `created_at` does not so the first rating is still dated.
   *
   * Returns only an acknowledgement. The tallies are an editorial signal for RMC, so
   * nothing here hands a caller a running score it could poll.
   */
  async rate(slug: string, dto: RateQuestionDto, ip?: string): Promise<{ recorded: boolean }> {
    const question = await this.questions.findOne({
      where: { slug, status: 'published' },
      select: { id: true },
    });
    if (!question) throw new NotFoundException('Question not found');

    await this.ratings
      .createQueryBuilder()
      .insert()
      .values({
        questionId: question.id,
        helpful: dto.helpful === 'yes',
        voterHash: sha256(dto.voterKey),
        // Absent behind a proxy that strips it; the column is nullable precisely so a
        // missing IP costs the rating nothing.
        ipHash: ip ? sha256(ip) : null,
        // The follow-up. Sent by a SECOND call — the verdict is recorded the moment
        // it is clicked, and the form asking why is submitted after — so these are
        // null on the first write and filled by the upsert below.
        reason: dto.reason?.trim() || null,
        comment: dto.comment?.trim() || null,
        email: dto.email?.trim() || null,
      })
      // The follow-up columns join the update set, which is what lets the second
      // call attach a reason to the verdict the first already stored.
      .orUpdate(
        ['helpful', 'ip_hash', 'updated_at', 'reason', 'comment', 'email'],
        ['question_id', 'voter_hash'],
      )
      .execute();

    return { recorded: true };
  }

  /**
   * Up to `limit` other published entries to read next.
   *
   * Same category first, then most recently published. One query does both, via a CASE
   * that sorts in-category rows ahead of the rest — which also means the list is never
   * short: an entry with no category, or the only one in its category, still gets filled
   * out with recent entries rather than rendering an empty rail.
   *
   * ── Why CASE and not `(category_id = :id) DESC` ─────────────────────────────────────
   *
   * The boolean form looks equivalent and is not. For a row whose category_id is NULL the
   * comparison yields NULL, not false, and Postgres sorts NULLs FIRST under DESC — so
   * uncategorised entries would outrank entries that are genuinely in a different
   * category. CASE returns a concrete 0 or 1 and has no such trap.
   *
   * Not full-text similarity: the corpus is small and hand-curated, and a shared category
   * is an editorial judgement RMC already made. Ranking by ts_rank against the current
   * title would surface entries that merely repeat its vocabulary.
   */
  async related(slug: string, limit = RELATED_LIMIT) {
    const question = await this.questions.findOne({
      where: { slug, status: 'published' },
      select: { id: true, categoryId: true },
    });
    if (!question) throw new NotFoundException('Question not found');

    const take = Math.min(Math.max(1, limit), RELATED_LIMIT);

    const items = await this.questions
      .createQueryBuilder('q')
      .leftJoinAndSelect('q.category', 'category')
      .where('q.status = :status', { status: 'published' })
      // Never the entry being read. Without this the reader is offered the page they
      // are already on, and the list silently drops to two.
      .andWhere('q.id != :id', { id: question.id })
      .orderBy('CASE WHEN q.category_id = :categoryId THEN 0 ELSE 1 END', 'ASC')
      .addOrderBy('q.publishedAt', 'DESC')
      .setParameter('categoryId', question.categoryId)
      // limit(), NOT take(). take() wraps the query in a SELECT DISTINCT id subquery for
      // paginating one-to-many joins, and Postgres rejects a DISTINCT whose ORDER BY
      // references an expression that is not in the select list — which the CASE above is.
      // `category` is a to-one join, so no row multiplication and nothing for take() to
      // protect against; a plain LIMIT is both correct and what the query means.
      .limit(take)
      .getMany();

    // A deliberately thin shape: this is a list of links, so it carries no bodies and no
    // answer HTML. Rendering markdown for three entries nobody may click is work spent on
    // markup the page throws away.
    return {
      items: items.map((q) => ({
        id: q.id,
        slug: q.slug,
        title: q.title,
        language: q.language,
        category: q.category ? { id: q.category.id, slug: q.category.slug } : null,
        publishedAt: q.publishedAt,
      })),
    };
  }

  /**
   * Helpful / not-helpful counts for a page of entries, in one grouped query.
   *
   * Read live rather than kept as counters on `dawah_questions`. A rating can be changed
   * (yes → no) and a question can be hard-deleted, so a denormalised pair would need
   * every one of those paths to remember to adjust it, and a counter that has drifted is
   * worse than no counter — it reads as fact. This is the admin list only, one query per
   * page of 20, so the aggregate costs nothing worth denormalising for.
   */
  private async ratingTallies(
    ids: string[],
  ): Promise<Map<string, { helpful: number; notHelpful: number }>> {
    if (!ids.length) return new Map();

    const rows = await this.ratings
      .createQueryBuilder('r')
      .select('r.question_id', 'questionId')
      .addSelect('COUNT(*) FILTER (WHERE r.helpful)', 'helpful')
      .addSelect('COUNT(*) FILTER (WHERE NOT r.helpful)', 'notHelpful')
      .where('r.question_id IN (:...ids)', { ids })
      .groupBy('r.question_id')
      .getRawMany<{ questionId: string; helpful: string; notHelpful: string }>();

    // COUNT comes back as a string — Postgres bigint does not fit a JS number, and the
    // driver refuses to guess. Number() here, not on the far side in the UI.
    return new Map(
      rows.map((r) => [
        r.questionId,
        { helpful: Number(r.helpful), notHelpful: Number(r.notHelpful) },
      ]),
    );
  }

  /**
   * Render a draft to sanitised HTML for the compose preview.
   *
   * Exists so the preview goes through the EXACT pipeline the published entry will —
   * render markdown client-side "just for preview" and the two drift, and the day they
   * drift is the day someone finds the gap between what they saw and what shipped.
   */
  previewMarkdown(body: string): { html: string } {
    return { html: renderPostMarkdown(body) };
  }

  // ══ MEMBER SUBMISSION ══════════════════════════════════════════════════════

  /**
   * Submit a question for RMC to answer.
   *
   * Born `pending` — invisible until an admin answers it. This is the inversion of the old
   * model, where a question went live on submit. Status is neither computed nor accepted
   * from the DTO: a client-settable status is a client-settable publication gate.
   *
   * The rate limits are keyed on the USER, not the IP: submitting requires auth, and IP
   * keying punishes shared connections, which in Kigali is many people on one address.
   */
  async submitQuestion(user: User, dto: CreateQuestionDto) {
    await this.assertMayPost(user);

    // Identical-to-last-post guard: catches the double-submit and the copy-paste spammer.
    const last = await this.questions.findOne({
      where: { authorId: user.id },
      order: { createdAt: 'DESC' },
      withDeleted: true,
    });
    if (last && last.title.trim() === dto.title.trim() && last.body.trim() === dto.body.trim()) {
      throw new HttpException('You already submitted this.', HttpStatus.CONFLICT);
    }

    const category = await this.resolveCategory(dto.categoryId);

    const question = await this.insertWithUniqueSlug(dto.title, (slug, entryNumber) =>
      this.questions.create({
        slug,
        entryNumber,
        title: dto.title.trim(),
        body: dto.body,
        language: dto.language,
        categoryId: category?.id ?? null,
        authorId: user.id,
        status: 'pending',
        // Explicit even though it matches the column default — the two writers should
        // read the same way, and a default is not a statement of intent.
        origin: 'member',
      }),
    );

    // Deliberately NOT toPublic(): there is nothing public about it yet. The submitter is
    // told it was received and is awaiting an answer, and nothing more.
    return { id: question.id, title: question.title, status: question.status };
  }

  /**
   * The rate-limit gate. Throws 429 (or 403 for a brand-new account).
   *
   * Not @nestjs/throttler: that guard keys on IP and is not even registered globally here.
   * A DB count keyed on author_id survives a restart, which an in-memory limiter does not.
   */
  private async assertMayPost(user: User): Promise<void> {
    const ageHours = (Date.now() - new Date(user.createdAt).getTime()) / 3_600_000;
    if (ageHours < DISCUSSION_LIMITS.NEW_ACCOUNT_POST_DELAY_HOURS) {
      throw new ForbiddenException(
        'New accounts can post after 24 hours. This is a spam guard, not a judgement.',
      );
    }
    const anHourAgo = new Date(Date.now() - 3_600_000);
    const recent = await this.questions.count({
      where: { authorId: user.id, createdAt: MoreThan(anHourAgo) },
      withDeleted: true, // deleting your spam must not reset the meter
    });
    if (recent >= DISCUSSION_LIMITS.MAX_QUESTIONS_PER_HOUR) {
      throw new HttpException(
        "You're posting too quickly — try again in a little while.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async resolveCategory(categoryId?: string | null): Promise<DawahCategory | null> {
    if (!categoryId) return null;
    const category = await this.categories.findOne({ where: { id: categoryId } });
    if (!category) throw new NotFoundException('Category not found');
    return category;
  }

  /**
   * Insert, retrying with a fresh suffix if the slug collides. The DB's unique index is the
   * arbiter — a pre-check SELECT races.
   *
   * A non-Latin title (Arabic, or Kinyarwanda after diacritics strip) can slugify to empty,
   * so the base falls back to a stable word rather than leaving the URL as just a suffix.
   */
  /**
   * The next staff-facing entry number: one past the highest ever used.
   *
   * MAX rather than COUNT, and `withDeleted` so soft-deleted rows still count:
   * numbering by how many rows are visible would hand out a number that is
   * already taken the moment anything is deleted. Gaps are correct — a number
   * that gets recycled stops identifying an entry.
   */
  private async nextEntryNumber(): Promise<number> {
    const row = await this.questions
      .createQueryBuilder('q')
      .withDeleted()
      .select('MAX(q.entryNumber)', 'max')
      .getRawOne<{ max: number | null }>();
    return (row?.max ?? 0) + 1;
  }

  /** The next number, for the admin form to show before the entry is saved. */
  async peekNextEntryNumber(): Promise<{ nextEntryNumber: number }> {
    return { nextEntryNumber: await this.nextEntryNumber() };
  }

  /**
   * Insert with a unique slug AND a unique entry number.
   *
   * Both are recomputed on every attempt, which is what makes the retry correct
   * for the number: two admins saving at the same instant read the same MAX, one
   * of them loses on the unique index, and the loser re-reads rather than
   * retrying with the value that just failed.
   */
  private async insertWithUniqueSlug(
    title: string,
    build: (slug: string, entryNumber: number) => DawahQuestion,
  ): Promise<DawahQuestion> {
    const base = slugify(title) || 'question';
    for (let attempt = 0; attempt < 5; attempt++) {
      const suffix = randomBytes(3).toString('hex');
      try {
        const entryNumber = await this.nextEntryNumber();
        return await this.questions.save(
          build(`${base}-${suffix}`.slice(0, 180), entryNumber),
        );
      } catch (err: unknown) {
        // 23505 = unique_violation, on either the slug or the number. Anything
        // else is a real error.
        if ((err as { code?: string }).code === '23505' && attempt < 4) continue;
        throw err;
      }
    }
    throw new HttpException('Could not generate a unique link.', HttpStatus.INTERNAL_SERVER_ERROR);
  }

  // ══ EDITORIAL (gated on DISCUSSIONS_VERIFY at the controller) ═══════════════

  /**
   * Author a complete entry — question and answer together — and publish it.
   *
   * `authorId` is the admin: somebody asked this, even if only rhetorically, and the column
   * is NOT NULL because an unattributable row is an unauditable one. It is never projected
   * publicly, so this does not imply the admin "asked" it in the reader's eyes.
   */
  async createEntry(admin: User, dto: CreateEntryDto) {
    const category = await this.resolveCategory(dto.categoryId);
    const now = new Date();

    const question = await this.insertWithUniqueSlug(dto.title, (slug, entryNumber) =>
      this.questions.create({
        slug,
        entryNumber,
        title: dto.title.trim(),
        // Optional here: on an admin-authored entry the title IS the question.
        // The column is NOT NULL with a '' default, so an absent one stores ''.
        body: dto.body ?? '',
        summary: dto.summary?.trim() || null,
        answerSummary: dto.answerSummary?.trim() || null,
        isEssential: dto.isEssential ?? false,
        answerBody: dto.answerBody,
        language: dto.language,
        categoryId: category?.id ?? null,
        authorId: admin.id,
        answeredById: admin.id,
        answeredAt: now,
        publishedAt: now,
        status: 'published',
        // Set here rather than left to the column default: this is the one path that
        // produces a scholar-authored entry, and the default is deliberately 'member'.
        origin: 'scholar',
      }),
    );

    return this.reload(question.id);
  }

  /**
   * Answer a member's pending submission and publish it.
   *
   * Only `pending` and `rejected` rows can be answered — answering an already-published
   * entry is `updateEntry`, which does not re-notify the asker. Conflating the two would
   * email somebody "your question has been answered" every time a typo was fixed.
   */
  async answerQuestion(admin: User, id: string, dto: AnswerQuestionDto) {
    const question = await this.questions.findOne({ where: { id } });
    if (!question) throw new NotFoundException('Question not found');
    if (question.status === 'published') {
      throw new HttpException(
        'This entry is already published — edit it instead.',
        HttpStatus.CONFLICT,
      );
    }

    const now = new Date();
    await this.questions.update(id, {
      answerBody: dto.answerBody,
      ...(dto.summary !== undefined ? { summary: dto.summary.trim() || null } : {}),
      ...(dto.answerSummary !== undefined
        ? { answerSummary: dto.answerSummary.trim() || null }
        : {}),
      answeredById: admin.id,
      answeredAt: now,
      publishedAt: question.publishedAt ?? now,
      status: 'published',
      // Categorising at answer time is often when it is first obvious what the question
      // actually is, so the admin may set it here.
      ...(dto.categoryId !== undefined
        ? { categoryId: (await this.resolveCategory(dto.categoryId))?.id ?? null }
        : {}),
    });

    this.notifyAnswered(id, admin.id);
    return this.reload(id);
  }

  /** Edit a published entry in place. Silent by design — see answerQuestion. */
  async updateEntry(id: string, dto: Partial<CreateEntryDto>) {
    const question = await this.questions.findOne({ where: { id } });
    if (!question) throw new NotFoundException('Question not found');

    await this.questions.update(id, {
      ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
      ...(dto.body !== undefined ? { body: dto.body } : {}),
      // Blanking it is meaningful — it returns the entry to the derived excerpt —
      // so an empty string stores null rather than being ignored.
      ...(dto.summary !== undefined ? { summary: dto.summary.trim() || null } : {}),
      ...(dto.answerSummary !== undefined
        ? { answerSummary: dto.answerSummary.trim() || null }
        : {}),
      ...(dto.isEssential !== undefined ? { isEssential: dto.isEssential } : {}),
      ...(dto.answerBody !== undefined ? { answerBody: dto.answerBody } : {}),
      ...(dto.language !== undefined ? { language: dto.language } : {}),
      ...(dto.categoryId !== undefined
        ? { categoryId: (await this.resolveCategory(dto.categoryId))?.id ?? null }
        : {}),
    });
    return this.reload(id);
  }

  /**
   * Decline to answer a submission.
   *
   * Distinct from `hide`: rejected means "we are not answering this", hidden means "we
   * published this and have withdrawn it". Both are invisible publicly, but a reviewer
   * working the queue has to tell those apart, and one bucket of `hidden` cannot.
   */
  async rejectQuestion(admin: User, id: string, reason: string) {
    const question = await this.questions.findOne({ where: { id } });
    if (!question) throw new NotFoundException('Question not found');
    if (question.status === 'published') {
      throw new HttpException('Published entries are hidden, not rejected.', HttpStatus.CONFLICT);
    }

    await this.dataSource.transaction(async (manager) => {
      await manager.update(DawahQuestion, id, { status: 'rejected' });
      await manager.insert(DawahModerationLog, {
        moderatorId: admin.id,
        action: 'hide' as ModerationAction,
        targetType: 'question',
        targetId: id,
        reason: reason ?? '',
      });
    });
    return { id, status: 'rejected' as const };
  }

  /** The queue of member submissions awaiting an answer — oldest first, with an age so a
   *  queue nobody is working is visible at a glance. */
  async submissionQueue() {
    const rows = await this.questions.find({
      where: { status: 'pending' },
      relations: { author: true, category: true },
      order: { createdAt: 'ASC' },
      take: 100,
    });
    return rows.map((q) => ({
      id: q.id,
      entryNumber: q.entryNumber,
      title: q.title,
      bodyHtml: renderPostMarkdown(q.body),
      language: q.language,
      category: q.category ? { id: q.category.id, nameEn: q.category.nameEn } : null,
      // The real name. Admins are trusted and need to know who asked — the asker being
      // absent from the PUBLIC projection is not the same as hiding them from review.
      author: q.author ? `${q.author.firstName} ${q.author.lastName}`.trim() : null,
      createdAt: q.createdAt,
      ageHours: Math.floor((Date.now() - q.createdAt.getTime()) / 3_600_000),
    }));
  }

  /**
   * ALL entries for an admin, in any status — including the pending, rejected and hidden
   * rows the public list never returns. Soft-deleted rows stay hidden (default scope).
   */
  async adminList(query: {
    search?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const qb = this.questions
      .createQueryBuilder('q')
      .leftJoinAndSelect('q.category', 'category')
      .leftJoinAndSelect('q.author', 'author')
      .leftJoinAndSelect('q.answeredBy', 'answeredBy');
    if (query.status) qb.andWhere('q.status = :status', { status: query.status });
    if (query.search?.trim()) {
      // Same expression as the public search — an admin looking for an entry by a phrase
      // from its answer should find it exactly as a reader would.
      qb.andWhere(`${FTS_VECTOR} @@ websearch_to_tsquery('simple', :q)`, {
        q: query.search.trim(),
      });
    }
    applyDateRange(qb, 'q.createdAt', query);
    const [items, total] = await qb
      .orderBy('q.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const tallies = await this.ratingTallies(items.map((q) => q.id));

    return {
      items: items.map((q) => ({
        id: q.id,
        slug: q.slug,
        entryNumber: q.entryNumber,
        title: q.title,
        language: q.language,
        status: q.status,
        hasAnswer: q.answerBody.length > 0,
        // Raw, so the library can tell an authored summary from a derived one.
        hasSummary: !!q.summary?.trim(),
        isEssential: q.isEssential,
        // Lets the queue say "9 member questions awaiting an answer" without inferring
        // it from author_id = answered_by_id.
        origin: q.origin,
        category: q.category ? { id: q.category.id, nameEn: q.category.nameEn } : null,
        author: q.author ? `${q.author.firstName} ${q.author.lastName}`.trim() : null,
        answeredBy: q.answeredBy
          ? `${q.answeredBy.firstName} ${q.answeredBy.lastName}`.trim()
          : null,
        publishedAt: q.publishedAt,
        createdAt: q.createdAt,
        // Readers' "was this helpful?" — an editorial signal, never shown publicly.
        rating: tallies.get(q.id) ?? { helpful: 0, notHelpful: 0 },
      })),
      total,
      page,
      limit,
    };
  }

  /**
   * What readers said about one entry, for the admin working on it.
   *
   * ADMIN ONLY — it carries reader-supplied email addresses, which belong to the
   * reader rather than to the entry and appear in no public projection.
   *
   * Only rows that actually said something: a verdict with no follow-up is already
   * counted in the tallies, and listing it here would bury the handful of rows
   * with words in them under everything else.
   */
  async adminFeedback(id: string) {
    const rows = await this.ratings.find({
      where: [
        { questionId: id, reason: Not(IsNull()) },
        { questionId: id, comment: Not(IsNull()) },
      ],
      order: { updatedAt: 'DESC' },
      take: 100,
    });

    return rows.map((r) => ({
      id: r.id,
      helpful: r.helpful,
      reason: r.reason,
      comment: r.comment,
      email: r.email,
      at: r.updatedAt,
    }));
  }

  /** One entry with its raw markdown, for the admin editor. Never a public shape. */
  async adminGetById(id: string) {
    const q = await this.questions.findOne({
      where: { id },
      relations: { category: true, author: true, answeredBy: true },
      withDeleted: true,
    });
    if (!q) throw new NotFoundException('Question not found');
    return {
      id: q.id,
      slug: q.slug,
      entryNumber: q.entryNumber,
      title: q.title,
      // MARKDOWN SOURCE — this is the edit form, not a reader.
      body: q.body,
      // The RAW value, not the derived fallback the public projections use: an
      // admin opening and saving an untouched form would otherwise freeze
      // today's auto-excerpt in as an authored summary.
      summary: q.summary,
      answerSummary: q.answerSummary,
      isEssential: q.isEssential,
      answerBody: q.answerBody,
      language: q.language,
      status: q.status,
      categoryId: q.categoryId,
      author: q.author ? `${q.author.firstName} ${q.author.lastName}`.trim() : null,
      answeredBy: q.answeredBy ? `${q.answeredBy.firstName} ${q.answeredBy.lastName}`.trim() : null,
      answeredAt: q.answeredAt,
      publishedAt: q.publishedAt,
      createdAt: q.createdAt,
    };
  }

  /** Withdraw or restore a PUBLISHED entry. Every act is logged — no exceptions. */
  async moderateQuestion(
    moderator: User,
    id: string,
    action: 'hide' | 'restore' | 'delete',
    reason: string,
  ) {
    // withDeleted: a moderator may need to restore a soft-deleted entry, so it must be
    // findable here even though every public path excludes it.
    const question = await this.questions.findOne({ where: { id }, withDeleted: true });
    if (!question) throw new NotFoundException('Question not found');

    // Restoring only makes sense for something that was published — and the DB would refuse
    // an answerless row at 'published' anyway (CHK_dawah_questions_published_has_answer).
    // Catching it here turns a 500 into a sentence that explains itself.
    if (action === 'restore' && !question.answerBody) {
      throw new HttpException(
        'This entry has no answer yet — answer it to publish it.',
        HttpStatus.CONFLICT,
      );
    }

    const nextStatus: Record<string, DawahQuestion['status']> = {
      hide: 'hidden',
      restore: 'published',
      delete: 'deleted',
    };

    await this.dataSource.transaction(async (manager) => {
      await manager.update(DawahQuestion, id, { status: nextStatus[action] });
      if (action === 'delete') {
        // Soft delete: gone from every view, but the row survives for audit.
        await manager.softDelete(DawahQuestion, id);
      }
      if (action === 'restore') {
        await manager.restore(DawahQuestion, id);
      }
      await manager.insert(DawahModerationLog, {
        moderatorId: moderator.id,
        action: action as ModerationAction,
        targetType: 'question',
        targetId: id,
        reason: reason ?? '',
      });
    });

    return { id, status: nextStatus[action] };
  }

  /** Reload with the relations toPublic() needs. */
  private async reload(id: string) {
    const full = await this.questions.findOne({
      where: { id },
      relations: { category: true },
    });
    return this.toPublic(full!);
  }

  // ══ NOTIFICATIONS ══════════════════════════════════════════════════════════
  // Fire-and-forget, errors swallowed — exactly like the view counter. Publishing an
  // answer must succeed even if SMTP is down; the email is a courtesy, the act is the
  // product. Self-notification is skipped: nobody needs an email about their own click.

  private get frontendUrl(): string {
    return this.config.get<string>('FRONTEND_URL') || 'http://localhost:3001';
  }

  /** Email the person who ASKED that RMC has answered and published it. */
  private notifyAnswered(questionId: string, answeringUserId: string): void {
    void (async () => {
      const rows = await this.dataSource.query(
        `SELECT q.title, q.slug, q.language, q.author_id, u.email
           FROM dawah_questions q JOIN users u ON u.id = q.author_id WHERE q.id = $1`,
        [questionId],
      );
      const q = rows[0];
      // An admin-authored entry has the admin as its author, so this also skips emailing
      // somebody about a question they wrote themselves.
      if (!q || !q.email || q.author_id === answeringUserId) return;
      const mail = answeredEmail(this.frontendUrl, q.language, q.title, q.slug);
      await this.email.sendEmail({ to: q.email, ...mail });
    })().catch((err) => this.logger.warn(`answered notification failed: ${err.message}`));
  }
}
