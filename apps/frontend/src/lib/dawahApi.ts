import axios from 'axios';
import { API_BASE_URL, apiClient, refreshAccessToken } from './api';

/**
 * Dawah Learning — course catalogue and digital library.
 *
 * ── Book files: read this before "fixing" previewUrl/downloadUrl ─────────────
 *
 * Cover images use fileUrl(key). They live under an UNPROTECTED file-server
 * prefix, so an <img src> resolves them directly. Normal.
 *
 * Book PDFs DO NOT. They live under the file-server's PROTECTED `dawah-library/`
 * prefix, which refuses an anonymous request outright — so previewUrl() and
 * downloadUrl() point at the BACKEND, not the file server. That indirection is
 * the whole security design, not an oversight: the backend is the only place
 * that knows whether this reader may see this book (visibility: public vs
 * members) and whether they may keep it (allowDownload), and it resolves the
 * storage key server-side from the slug. The key is never sent to the browser.
 *
 * Rewriting these to fileUrl(book.fileKey) would look tidier and would fail
 * closed with a 401 — or, if the protected prefix were ever misconfigured, fail
 * OPEN and hand every members-only book to anyone with the URL. Don't.
 */

// ── Public read client ───────────────────────────────────────────────────────
// A separate instance that never attaches a bearer token, mirroring
// src/lib/public-api.ts. The catalogue is readable by anonymous visitors.
const publicHttp = axios.create({
  baseURL: API_BASE_URL,
});

function unwrap<T>(promise: Promise<{ data: { data?: T } | T }>): Promise<T> {
  return promise.then((res) => {
    const body = res.data as { data?: T };
    return (body?.data ?? res.data) as T;
  });
}

// ── Types ────────────────────────────────────────────────────────────────────

export type CourseLevel = 'beginner' | 'intermediate' | 'advanced';
export type CourseFormat = 'self_paced' | 'in_person' | 'hybrid';
export type ContentStatus = 'draft' | 'published' | 'archived';

/** Language a course is TAUGHT in / a book is WRITTEN in — not the UI locale. */
export type CourseLanguage = 'en' | 'rw' | 'ar' | 'multi';
export type BookLanguage = 'en' | 'rw' | 'ar' | 'other';

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface DawahCategory {
  id: string;
  slug: string;
  nameEn: string;
  nameRw: string;
  nameAr: string;
  /** lucide-react icon name, e.g. 'BookOpen'. */
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DawahCourseLesson {
  id: string;
  courseId: string;
  titleEn: string;
  titleRw: string;
  titleAr: string;
  summaryEn: string;
  summaryRw: string;
  summaryAr: string;
  bodyEn: string;
  bodyRw: string;
  bodyAr: string;
  /** Only 'text' is reachable today — the rest are the deferred media phase. */
  contentType: 'text' | 'video' | 'audio' | 'pdf' | 'link';
  mediaKey: string | null;
  mediaUrl: string | null;
  durationMinutes: number | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface DawahCourse {
  id: string;
  slug: string;
  categoryId: string | null;
  category?: DawahCategory | null;
  titleEn: string;
  titleRw: string;
  titleAr: string;
  summaryEn: string;
  summaryRw: string;
  summaryAr: string;
  /** Rich HTML — sanitise before rendering. */
  descriptionEn: string;
  descriptionRw: string;
  descriptionAr: string;
  level: CourseLevel;
  language: CourseLanguage;
  format: CourseFormat;
  /** File-server key, PUBLIC prefix — resolve with fileUrl(). */
  coverImageKey: string | null;
  instructorName: string | null;
  instructorTitle: string | null;
  instructorPhotoKey: string | null;
  durationMinutes: number | null;
  /** Denormalised; the backend maintains it. Read-only. */
  lessonCount: number;
  /** Denormalised count of enrolled learners — the "N learners" stat. Read-only. */
  enrollmentCount: number;
  isFeatured: boolean;
  status: ContentStatus;
  sortOrder: number;
  publishedAt: string | null;
  /** Present on the detail route and the admin get; absent from listings. */
  lessons?: DawahCourseLesson[];
  createdAt: string;
  updatedAt: string;
}

/**
 * The signed-in member's progress in one course. Returned by the progress read
 * and by every mark/un-mark call. `enrolled` is false until the first lesson is
 * completed (there is no explicit enrol step — the first completion enrols).
 */
export interface CourseProgress {
  enrolled: boolean;
  completedLessons: number;
  totalLessons: number;
  progressPercent: number;
  completedAt: string | null;
  /** Lesson ids the member has completed — drives the per-lesson ticks. */
  completedLessonIds: string[];
}

/**
 * A book as the PUBLIC routes return it.
 *
 * There is no fileKey — the backend strips it. Use previewUrl()/downloadUrl()
 * to read the bytes. The admin routes return DawahBookAdmin, which does carry
 * the key. Every book is public.
 */
export interface DawahBook {
  id: string;
  slug: string;
  categoryId: string | null;
  category?: DawahCategory | null;
  titleEn: string;
  titleRw: string;
  titleAr: string;
  author: string;
  descriptionEn: string;
  descriptionRw: string;
  descriptionAr: string;
  language: BookLanguage;
  /** File-server key, PUBLIC prefix — resolve with fileUrl(). */
  coverImageKey: string | null;
  fileName: string;
  fileSize: number;
  mimeType: string;
  pageCount: number | null;
  allowDownload: boolean;
  viewCount: number;
  downloadCount: number;
  isFeatured: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The admin projection: same book, plus the protected storage key. */
export interface DawahBookAdmin extends DawahBook {
  fileKey: string;
  status: ContentStatus;
  sortOrder: number;
}

/** What the upload endpoint hands back, to be posted on to books.create(). */
export interface UploadedBookFile {
  fileKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

export interface CoursesQuery {
  /** Category SLUG or id — the backend resolves either. */
  category?: string;
  level?: CourseLevel;
  language?: CourseLanguage;
  search?: string;
  /** Admin listings only; the public routes ignore it and force 'published'. */
  status?: ContentStatus;
  page?: number;
  limit?: number;
}

export interface BooksQuery {
  category?: string;
  language?: BookLanguage;
  search?: string;
  status?: ContentStatus;
  page?: number;
  limit?: number;
}

export interface CategoryPayload {
  slug?: string;
  nameEn: string;
  nameRw?: string;
  nameAr?: string;
  icon?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export interface CoursePayload {
  slug?: string;
  categoryId?: string | null;
  titleEn: string;
  titleRw?: string;
  titleAr?: string;
  summaryEn: string;
  summaryRw?: string;
  summaryAr?: string;
  descriptionEn?: string;
  descriptionRw?: string;
  descriptionAr?: string;
  level?: CourseLevel;
  language?: CourseLanguage;
  format?: CourseFormat;
  coverImageKey?: string | null;
  instructorName?: string | null;
  instructorTitle?: string | null;
  instructorPhotoKey?: string | null;
  durationMinutes?: number | null;
  isFeatured?: boolean;
  status?: ContentStatus;
  sortOrder?: number;
}

export interface LessonPayload {
  titleEn: string;
  titleRw?: string;
  titleAr?: string;
  summaryEn?: string;
  summaryRw?: string;
  summaryAr?: string;
  bodyEn?: string;
  bodyRw?: string;
  bodyAr?: string;
  /** 'text' (rich body), 'video' (external URL), 'audio' (uploaded file). */
  contentType?: 'text' | 'video' | 'audio' | 'pdf' | 'link';
  /** Audio: a `dawah-media/…` key from uploadLessonMedia(). Null for other types. */
  mediaKey?: string | null;
  /** Video: a YouTube/Vimeo URL. Null for other types. */
  mediaUrl?: string | null;
  durationMinutes?: number | null;
  sortOrder?: number;
}

export interface BookPayload {
  slug?: string;
  categoryId?: string | null;
  titleEn: string;
  titleRw?: string;
  titleAr?: string;
  author?: string;
  descriptionEn?: string;
  descriptionRw?: string;
  descriptionAr?: string;
  language?: BookLanguage;
  coverImageKey?: string | null;
  /** From admin.books.upload() — required on create. */
  fileKey: string;
  fileName: string;
  fileSize: number;
  mimeType?: string;
  pageCount?: number | null;
  allowDownload?: boolean;
  isFeatured?: boolean;
  status?: ContentStatus;
  sortOrder?: number;
}

// ── Book PDF upload with progress (raw XHR) ──────────────────────────────────
// The book file goes to the BACKEND upload route (not the file server): the
// backend moves it under the PROTECTED `dawah-library/` prefix and hands back
// the stored key. Raw XHR rather than apiClient so we get `xhr.upload` progress
// events — a 25 MB PDF on a slow link with no bar reads as a hang. Mirrors the
// pattern in src/lib/galleryApi.ts, including the once-only refresh-and-retry on
// a 401 (raw XHR bypasses apiClient's refresh interceptor).
class BookUploadError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function sendUpload(
  path: string,
  file: File,
  token: string | null,
  onProgress?: (pct: number) => void,
): Promise<UploadedBookFile> {
  return new Promise<UploadedBookFile>((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}/${path}`);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (onProgress && e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const body = JSON.parse(xhr.responseText);
          resolve((body.data ?? body) as UploadedBookFile);
        } catch {
          reject(new BookUploadError(xhr.status, 'Unexpected response from server'));
        }
      } else {
        let detail = '';
        try { detail = JSON.parse(xhr.responseText)?.error?.message ?? ''; } catch { /* noop */ }
        reject(new BookUploadError(xhr.status, detail || `Upload failed — HTTP ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new BookUploadError(0, 'Network error during upload'));
    xhr.ontimeout = () => reject(new BookUploadError(0, 'Upload timed out'));
    xhr.timeout = 180_000; // 3 min ceiling for a large file on a slow link
    xhr.send(form);
  });
}

async function uploadViaBackend(
  path: string,
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedBookFile> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('rmc_access_token') : null;
  try {
    return await sendUpload(path, file, token, onProgress);
  } catch (err) {
    // Raw XHR bypasses apiClient's refresh interceptor — refresh once and retry.
    if (err instanceof BookUploadError && err.status === 401) {
      const fresh = await refreshAccessToken();
      if (fresh) return sendUpload(path, file, fresh, onProgress);
    }
    throw err;
  }
}

/**
 * Upload a book PDF (PDF only, 25 MB — both enforced by the backend) with
 * progress, then pass the result into books.create()/update().
 */
export function uploadBookFile(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedBookFile> {
  return uploadViaBackend('admin/dawah/books/upload', file, onProgress);
}

/**
 * Upload lesson audio (audio only, 90 MB — both enforced by the backend) with
 * progress, then pass `fileKey` into a lesson's `mediaKey`. Video is never
 * uploaded — it's an external URL in `mediaUrl`.
 */
export function uploadLessonMedia(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedBookFile> {
  return uploadViaBackend('admin/dawah/media/upload', file, onProgress);
}

// ── API ──────────────────────────────────────────────────────────────────────

// ── Dawah Q&A ─────────────────────────────────────────────────────────────
// Shapes mirror the backend's toPublic() EXACTLY — see docs/dawah-discussions-contract.md.
// Do not add a field here "for later": a type that promises something the API does not
// send is worse than a missing one, because the bug surfaces as `undefined` in a component
// instead of a compile error.

/** `en` | `rw` | `ar` — the language an entry is WRITTEN in, not a translation axis. */
export type PostLanguage = 'en' | 'rw' | 'ar';
export type QuestionStatus = 'pending' | 'published' | 'rejected' | 'hidden' | 'deleted';
/** Newest-published first. A `search` term overrides it with relevance ranking. */
/**
 * `new` — newest published first, the listing's own order.
 * `popular` — most read first, for the Most-Read panel.
 *
 * Mirrors DISCUSSION_SORTS on the server; a value not in that union is a 400.
 */
export type DiscussionSort = 'new' | 'popular';

/**
 * One published Q&A entry: a question and RMC's answer.
 *
 * There is no asker here, in any form. RMC answers the question; who raised it is not part
 * of the published record. That is why there is no `author`, no `authorId` and no
 * `isAnonymous` — not a flag set to false, but no field at all, so no component can leak
 * one by accident.
 */
/**
 * A row in the listing.
 *
 * Note what is NOT here: `bodyHtml` and `answerHtml`. The list used to return the
 * full entry per row, so a page of twelve carried twelve complete answers to show
 * a fragment of each. It now returns `summary` instead, and the full text lives on
 * the detail page — which is why this is a separate type from DiscussionQuestion
 * rather than a Partial of it. A row genuinely cannot render an answer.
 */
export interface DiscussionListItem {
  id: string;
  slug: string;
  title: string;
  /** Plain text — an authored lede, or an excerpt derived from the answer. */
  summary: string;
  language: PostLanguage;
  category: DawahCategory | null;
  answeredAt: string | null;
  viewCount: number;
  publishedAt: string | null;
  createdAt: string;
}

/** One entry in full, for the detail page. */
export interface DiscussionQuestion {
  id: string;
  slug: string;
  title: string;
  /** Plain text — an authored lede, or an excerpt derived from the answer. */
  summary: string;
  /**
   * The ruling in short, shown above the full answer. Distinct from `summary`,
   * which is the listing lede: this is read after the entry is already open.
   * Null when nobody wrote one, and nothing renders in its place.
   */
  answerSummary: string | null;
  /** Rendered + sanitised SERVER-SIDE. The client renders no markdown, ever. */
  bodyHtml: string;
  /**
   * The answer's headings, for a table of contents.
   *
   * The ids match anchors the SERVER stamped onto the rendered answer, after
   * sanitising — so they are ids nobody authored. Empty for most entries: a short
   * ruling has no headings, and a contents list of one is not a contents list.
   */
  answerToc: { id: string; text: string; level: number }[];
  /** RMC's answer, likewise rendered and sanitised server-side. */
  answerHtml: string;
  /** Drives `dir` on THIS entry — never the page locale. An Arabic entry on the
   *  English page is still RTL. */
  language: PostLanguage;
  category: DawahCategory | null;
  answeredAt: string | null;
  viewCount: number;
  publishedAt: string | null;
  createdAt: string;
}

/** A member's submitted question. No `status`: the server always holds it as pending. */
export interface CreateQuestionPayload {
  title: string;
  body: string;            // markdown; rendered + sanitised server-side
  categoryId?: string;
  language: PostLanguage;
}

/** What a submission returns — receipt only. Nothing is public until RMC answers it. */
export interface SubmittedQuestion {
  id: string;
  title: string;
  status: QuestionStatus;
}

/** Thrown on HTTP 429 so a caller can say "you're posting too quickly" rather than
 *  string-matching a generic error. */
export class ThrottledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ThrottledError';
  }
}

/** A row in the admin's entry list — any status, including the ones no reader ever sees. */
export interface AdminQuestion {
  id: string;
  slug: string;
  /** Staff-facing reference number — "Question 18". Never shown publicly. */
  entryNumber: number;
  title: string;
  language: PostLanguage;
  status: QuestionStatus;
  hasAnswer: boolean;
  /**
   * Which path produced the entry: RMC wrote both halves ('scholar'), or somebody asked
   * and a scholar answered — or has yet to ('member'). Admin-only, like the rest of this
   * shape; the public API never says who asked.
   */
  origin: 'scholar' | 'member';
  category: { id: string; nameEn: string } | null;
  /** The real name of whoever asked. Admins are trusted; this is review, not publication. */
  author: string | null;
  answeredBy: string | null;
  publishedAt: string | null;
  createdAt: string;
  /**
   * Readers' "was this helpful?" tally. Admin-only — the public page shows a reader
   * nothing but an acknowledgement, so this is the one place the number surfaces.
   */
  rating: { helpful: number; notHelpful: number };
}

/**
 * A neighbouring entry offered at the foot of a detail page.
 *
 * Deliberately thin — a link and what it needs to render as one. No body, no answer HTML:
 * three entries' worth of rendered markdown for links nobody may click is markup the page
 * would throw away.
 */
export interface RelatedQuestion {
  id: string;
  slug: string;
  title: string;
  language: PostLanguage;
  category: { id: string; slug: string } | null;
  publishedAt: string | null;
}

/** A member's question waiting for RMC to answer it. */
export interface PendingSubmission {
  id: string;
  /** Staff-facing reference number — the queue is where entries get discussed by it. */
  entryNumber: number;
  title: string;
  bodyHtml: string;
  language: PostLanguage;
  category: { id: string; nameEn: string } | null;
  author: string | null;
  createdAt: string;
  /** So a queue nobody is working is visible at a glance. */
  ageHours: number;
}

/** One entry with its MARKDOWN SOURCE, for the admin editor. Never a reader shape. */
export interface AdminEntry {
  id: string;
  slug: string;
  /** Staff-facing reference number — "Question 18". Never shown publicly. */
  entryNumber: number;
  /** Curated into The Essential Answers panel. */
  isEssential: boolean;
  title: string;
  body: string;
  /**
   * The RAW stored value, so the editor shows a blank box when nothing has been
   * authored. The public shapes substitute a derived excerpt; loading THAT into
   * the form would let an admin freeze today's auto-excerpt in by saving an
   * untouched entry.
   */
  summary: string | null;
  /** The RAW stored value, like `summary` — an empty box when nothing is authored. */
  answerSummary: string | null;
  answerBody: string;
  language: PostLanguage;
  status: QuestionStatus;
  categoryId: string | null;
  author: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
  publishedAt: string | null;
  createdAt: string;
}

/** Author a complete entry. Creating one publishes it — it has nothing left to wait for. */
export interface CreateEntryPayload {
  title: string;
  /** Extra detail beneath the question. Absent on admin-authored entries, where
   *  the title is the whole question; present on answered member submissions. */
  body?: string;
  answerBody: string;
  /** Plain-text lede for the listing. Optional — blank falls back to a derived excerpt. */
  summary?: string;
  /** The ruling in short, shown above the answer. Optional; nothing renders when blank. */
  answerSummary?: string;
  /** Curate into The Essential Answers panel. */
  isEssential?: boolean;
  categoryId?: string;
  language: PostLanguage;
}

/** Answer a member's submission. The question text is not editable here — that is an edit. */
export interface AnswerQuestionPayload {
  answerBody: string;
  /** Plain-text lede. Answering is usually when the short form becomes clear. */
  summary?: string;
  /** The ruling in short, shown above the answer. */
  answerSummary?: string;
  categoryId?: string;
}

/** A category with published answers in it, and how many. */
export interface DiscussionCategoryCount {
  id: string;
  slug: string;
  nameEn: string;
  nameRw: string;
  nameAr: string;
  count: number;
}

export interface DiscussionsQuery {
  category?: string;
  /**
   * Restrict to the curated Essential Answers.
   *
   * A STRING, matching the wire format the server insists on: a query parameter
   * always arrives as text, and a boolean here would be coerced so that
   * `essential=false` filtered TO the curated set. See QueryDiscussionsDto.
   */
  essential?: 'true' | 'false';
  language?: PostLanguage;
  sort?: DiscussionSort;
  search?: string;
  page?: number;
  limit?: number;
}

/** Re-throw a 429 as a typed ThrottledError, carrying the server's message; pass anything
 *  else through untouched. */
/** The server's human message from an axios error, if any. */
export function serverMessage(err: unknown): string | null {
  return (err as { response?: { data?: { error?: { message?: string } } } })
    ?.response?.data?.error?.message ?? null;
}

function asThrottled(err: unknown): unknown {
  const status = (err as { response?: { status?: number } })?.response?.status;
  if (status === 429) {
    const msg = (err as { response?: { data?: { error?: { message?: string } } } })
      ?.response?.data?.error?.message;
    return new ThrottledError(msg || 'You are posting too quickly. Try again shortly.');
  }
  return err;
}

export const dawahApi = {
  /** Active categories, in display order. Shared by courses and the library. */
  categories: (): Promise<DawahCategory[]> =>
    unwrap(publicHttp.get('/dawah/categories')),

  /**
   * Dawah Q&A. RMC authors the answers, so a member can read and submit — nothing else.
   * There is no answer/vote/report method because there are no such endpoints.
   */
  discussions: {
    list: (query: DiscussionsQuery = {}): Promise<Paginated<DiscussionListItem>> =>
      unwrap(publicHttp.get('/dawah/discussions', { params: query })),

    /** One entry with RMC's answer. 404s anything not published. */
    bySlug: (slug: string): Promise<DiscussionQuestion> =>
      unwrap(publicHttp.get(`/dawah/discussions/${slug}`)),

    /**
     * Submit a question for RMC to answer. Authed (apiClient carries the token).
     * Maps 429 → ThrottledError. Returns a receipt, not a published entry — nothing is
     * public until RMC has answered it.
     */
    submit: async (payload: CreateQuestionPayload): Promise<SubmittedQuestion> => {
      try {
        return await unwrap(apiClient.post('/dawah/discussions', payload));
      } catch (err) {
        throw asThrottled(err);
      }
    },

    /** Render markdown → sanitised HTML through the server's real pipeline, so the
     *  preview cannot diverge from the published entry. */
    /**
     * Categories that have published answers, with counts — for the listing's
     * category view. Separate from `categories()`, which is the taxonomy shared
     * with courses and the library.
     */
    categories: (): Promise<DiscussionCategoryCount[]> =>
      unwrap(publicHttp.get('/dawah/discussions/categories')),

    /**
     * Count a read. Called from the BROWSER once the entry page has rendered.
     *
     * Not counted on the server: Next.js prefetches this page when a card is
     * hovered or scrolled into view, and that server render is not somebody
     * reading the answer.
     */
    recordView: (slug: string): Promise<{ counted: boolean }> =>
      unwrap(publicHttp.post(`/dawah/discussions/${slug}/view`, {})),

    preview: (body: string): Promise<{ html: string }> =>
      unwrap(apiClient.post('/dawah/discussions/preview', { body })),

    /**
     * Up to three entries to read next: same category first, then most recent.
     *
     * Public and unauthenticated, so it server-renders with the page — these are real
     * crawlable links between entries, not a client-side afterthought.
     */
    related: (slug: string): Promise<{ items: RelatedQuestion[] }> =>
      unwrap(publicHttp.get(`/dawah/discussions/${slug}/related`)),

    /**
     * "Was this answer helpful?" — anonymous, so `publicHttp` and not `apiClient`.
     *
     * `voterKey` is the browser's own token (see `voterKey()` in QuestionRating); the
     * server stores only its hash and uses it to keep one rating per browser. Sending the
     * same key again updates that rating rather than adding one, which is what lets a
     * reader change their mind.
     *
     * Returns an acknowledgement, never a tally — the counts are for RMC, not readers.
     */
    /**
     * Record a verdict, and optionally the follow-up that explains it.
     *
     * Called twice for one rating: once when the button is pressed, so a reader who
     * leaves still counts, and again when they send the form. The server upserts on
     * (question, voter), so the second call attaches to the first row.
     */
    rate: (
      slug: string,
      helpful: boolean,
      voterKey: string,
      feedback?: { reason?: string; comment?: string; email?: string },
    ): Promise<{ recorded: boolean }> =>
      unwrap(
        publicHttp.post(`/dawah/discussions/${slug}/rating`, {
          // 'yes'/'no', not a boolean: the API takes a string on purpose, because the
          // backend's global validation pipe coerces booleans with Boolean() and
          // Boolean("false") is true. See RateQuestionDto.
          helpful: helpful ? 'yes' : 'no',
          voterKey,
          ...feedback,
        }),
      ),
  },

  courses: {
    list: (query: CoursesQuery = {}): Promise<Paginated<DawahCourse>> =>
      unwrap(publicHttp.get('/dawah/courses', { params: query })),

    /** Max 6 — the landing page's course outline. */
    featured: (): Promise<DawahCourse[]> =>
      unwrap(publicHttp.get('/dawah/courses/featured')),

    /** The course plus its ordered lessons. 404s on an unpublished slug. */
    bySlug: (slug: string): Promise<DawahCourse> =>
      unwrap(publicHttp.get(`/dawah/courses/${slug}`)),

    /**
     * The signed-in member's progress. AUTHED (apiClient) — call only when a
     * member is present; anonymous callers get a 401.
     */
    progress: (slug: string): Promise<CourseProgress> =>
      unwrap(apiClient.get(`/dawah/courses/${slug}/progress`)),

    /** Mark a lesson complete; auto-enrols on the first completion. Returns fresh progress. */
    completeLesson: (slug: string, lessonId: string): Promise<CourseProgress> =>
      unwrap(apiClient.post(`/dawah/courses/${slug}/lessons/${lessonId}/complete`)),

    /** Un-mark a lesson complete. Enrolment stays; progress drops. Returns fresh progress. */
    uncompleteLesson: (slug: string, lessonId: string): Promise<CourseProgress> =>
      unwrap(apiClient.delete(`/dawah/courses/${slug}/lessons/${lessonId}/complete`)),
  },

  books: {
    list: (query: BooksQuery = {}): Promise<Paginated<DawahBook>> =>
      unwrap(publicHttp.get('/dawah/books', { params: query })),

    featured: (): Promise<DawahBook[]> =>
      unwrap(publicHttp.get('/dawah/books/featured')),

    /** Metadata only — never the storage keys. */
    bySlug: (slug: string): Promise<DawahBook> =>
      unwrap(publicHttp.get(`/dawah/books/${slug}`)),

    /**
     * BACKEND url, not a file-server one — see the note at the top of this file.
     *
     * Safe to drop straight into an <iframe src> for a `public` book. A
     * `members` book is a different matter: an iframe cannot send an
     * Authorization header, so the request arrives anonymous and the backend
     * answers 401. For those, fetch the bytes with previewBlobUrl() below,
     * which goes through apiClient and therefore carries the token.
     */
    previewUrl: (slug: string): string => `${API_BASE_URL}/dawah/books/${slug}/preview`,

    /** BACKEND url. 403 when allowDownload is false; 401 when members-only and anonymous. */
    downloadUrl: (slug: string): string => `${API_BASE_URL}/dawah/books/${slug}/download`,

    /**
     * Fetch the preview as an object URL, WITH the bearer token attached.
     *
     * This is what a members-only book needs: apiClient adds the Authorization
     * header, so the backend sees an authenticated reader and streams the file.
     * Same shape as components/drive/FilePreview.tsx, which already does
     * authenticated-blob → createObjectURL → <iframe>.
     *
     * The caller MUST URL.revokeObjectURL() the result on unmount, or the PDF
     * stays pinned in memory for the life of the tab.
     */
    previewBlobUrl: async (slug: string): Promise<string> => {
      const res = await apiClient.get(`/dawah/books/${slug}/preview`, {
        responseType: 'blob',
      });
      return URL.createObjectURL(res.data as Blob);
    },
  },

  admin: {
    discussions: {
      /** Member questions awaiting an answer — oldest first. */
      submissions: (): Promise<PendingSubmission[]> =>
        unwrap(apiClient.get('/admin/dawah/discussions/submissions')),

      /**
       * ALL entries in any status — pending, published, rejected, hidden.
       * `dateFrom`/`dateTo` (YYYY-MM-DD, both included) narrow by the day an entry was created.
       */
      entries: (query: {
        search?: string; status?: string; dateFrom?: string; dateTo?: string;
        page?: number; limit?: number;
      } = {}):
        Promise<Paginated<AdminQuestion>> =>
        unwrap(apiClient.get('/admin/dawah/discussions/entries', { params: query })),

      /**
       * The number the next new entry will receive. Display only — the value is
       * assigned server-side on insert, so a stale preview cannot duplicate one.
       */
      nextEntryNumber: (): Promise<{ nextEntryNumber: number }> =>
        unwrap(apiClient.get('/admin/dawah/discussions/next-number')),

      /** One entry with its MARKDOWN SOURCE, for the editor. */
      entry: (id: string): Promise<AdminEntry> =>
        unwrap(apiClient.get(`/admin/dawah/discussions/entries/${id}`)),

      /** Author a question and its answer together. Publishes immediately. */
      createEntry: (payload: CreateEntryPayload): Promise<DiscussionQuestion> =>
        unwrap(apiClient.post('/admin/dawah/discussions/entries', payload)),

      /** Edit a published entry. Deliberately silent — does NOT re-notify the asker. */
      updateEntry: (id: string, payload: Partial<CreateEntryPayload>): Promise<DiscussionQuestion> =>
        unwrap(apiClient.patch(`/admin/dawah/discussions/entries/${id}`, payload)),

      /** Answer a member's submission and publish it. Emails the asker. */
      answer: (id: string, payload: AnswerQuestionPayload): Promise<DiscussionQuestion> =>
        unwrap(apiClient.post(`/admin/dawah/discussions/entries/${id}/answer`, payload)),

      /** Decline to answer a submission. Distinct from hiding a published entry. */
      reject: (id: string, reason = ''): Promise<{ id: string; status: string }> =>
        unwrap(apiClient.post(`/admin/dawah/discussions/entries/${id}/reject`, { reason })),

      /** Hide / restore / delete a PUBLISHED entry. Delete is a soft-delete. Always logged. */
      moderate: (id: string, action: 'hide' | 'restore' | 'delete', reason = ''):
        Promise<{ id: string; status: string }> =>
        unwrap(apiClient.post(`/admin/dawah/discussions/${id}/${action}`, { reason })),
    },

    categories: {
      list: (): Promise<DawahCategory[]> =>
        unwrap(apiClient.get('/admin/dawah/categories')),

      create: (payload: CategoryPayload): Promise<DawahCategory> =>
        unwrap(apiClient.post('/admin/dawah/categories', payload)),

      /** `slug` is immutable — it is a public URL filter. Omit it. */
      update: (id: string, payload: Partial<Omit<CategoryPayload, 'slug'>>): Promise<DawahCategory> =>
        unwrap(apiClient.patch(`/admin/dawah/categories/${id}`, payload)),

      remove: async (id: string): Promise<void> => {
        await apiClient.delete(`/admin/dawah/categories/${id}`);
      },
    },

    courses: {
      /** Every status. Pass `status` to filter. */
      list: (query: CoursesQuery = {}): Promise<Paginated<DawahCourse>> =>
        unwrap(apiClient.get('/admin/dawah/courses', { params: query })),

      get: (id: string): Promise<DawahCourse> =>
        unwrap(apiClient.get(`/admin/dawah/courses/${id}`)),

      create: (payload: CoursePayload): Promise<DawahCourse> =>
        unwrap(apiClient.post('/admin/dawah/courses', payload)),

      /** A slug change is silently IGNORED once the course is published. */
      update: (id: string, payload: Partial<CoursePayload>): Promise<DawahCourse> =>
        unwrap(apiClient.patch(`/admin/dawah/courses/${id}`, payload)),

      remove: async (id: string): Promise<void> => {
        await apiClient.delete(`/admin/dawah/courses/${id}`);
      },

      setStatus: (id: string, status: ContentStatus): Promise<DawahCourse> =>
        unwrap(apiClient.patch(`/admin/dawah/courses/${id}/status`, { status })),
    },

    lessons: {
      add: (courseId: string, payload: LessonPayload): Promise<DawahCourseLesson> =>
        unwrap(apiClient.post(`/admin/dawah/courses/${courseId}/lessons`, payload)),

      update: (id: string, payload: Partial<LessonPayload>): Promise<DawahCourseLesson> =>
        unwrap(apiClient.patch(`/admin/dawah/lessons/${id}`, payload)),

      /** Hard delete — lessons have no soft-delete. */
      remove: async (id: string): Promise<void> => {
        await apiClient.delete(`/admin/dawah/lessons/${id}`);
      },

      /**
       * `ids` must be the COMPLETE lesson set of the course, in the new order.
       * The backend rejects a partial or duplicated list rather than reordering
       * what it can — so send every id, not just the ones that moved.
       */
      reorder: (courseId: string, ids: string[]): Promise<DawahCourseLesson[]> =>
        unwrap(apiClient.post(`/admin/dawah/courses/${courseId}/lessons/reorder`, { ids })),
    },

    books: {
      list: (query: BooksQuery = {}): Promise<Paginated<DawahBookAdmin>> =>
        unwrap(apiClient.get('/admin/dawah/books', { params: query })),

      get: (id: string): Promise<DawahBookAdmin> =>
        unwrap(apiClient.get(`/admin/dawah/books/${id}`)),

      create: (payload: BookPayload): Promise<DawahBookAdmin> =>
        unwrap(apiClient.post('/admin/dawah/books', payload)),

      update: (id: string, payload: Partial<BookPayload>): Promise<DawahBookAdmin> =>
        unwrap(apiClient.patch(`/admin/dawah/books/${id}`, payload)),

      remove: async (id: string): Promise<void> => {
        await apiClient.delete(`/admin/dawah/books/${id}`);
      },

      /**
       * Upload a book PDF, then pass the result into create()/update().
       *
       * PDF only, 25 MB max — both enforced by the backend. The file lands under
       * the protected prefix, so from here on it is only readable through the
       * backend's own routes.
       */
      upload: async (file: File): Promise<UploadedBookFile> => {
        const form = new FormData();
        form.append('file', file);
        const { data } = await apiClient.post('/admin/dawah/books/upload', form);
        return data.data ?? data;
      },

      /** Same upload, but with progress events — for the admin book form. */
      uploadWithProgress: uploadBookFile,

      /** Authenticated inline stream — lets an admin proof a DRAFT book. */
      fileUrl: (id: string): string => `${API_BASE_URL}/admin/dawah/books/${id}/file`,

      /**
       * Fetch that inline stream as an object URL WITH the bearer token, for the
       * admin proof overlay: an <iframe> can't send the Authorization header the
       * `:id/file` route requires, so we fetch through apiClient and hand the
       * iframe a blob URL. Revoke it on unmount (a 25 MB PDF stays pinned in
       * memory otherwise). Same shape as books.previewBlobUrl().
       */
      fileBlobUrl: async (id: string): Promise<string> => {
        const res = await apiClient.get(`/admin/dawah/books/${id}/file`, {
          responseType: 'blob',
        });
        return URL.createObjectURL(res.data as Blob);
      },
    },
  },
};
