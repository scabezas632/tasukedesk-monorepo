// The academy of the in-memory fake (ADR-0170 §8). DEVELOPMENT AND TESTS ONLY, as `fake-api.ts`. It answers with the shapes and the rules a customer can see of the real one
// (`apps/api/src/knowledge/application/customer-academy.ts` and `customer-courses.ts`): sections by first-level topic, or by alias for a group, only with something to read, and what no
// topic leads to; courses with how far each customer is, in memory until the server stops, the exams (`fake-exams.ts`), the certificates (`fake-certificates.ts`), the paths of courses (`customer-learning-paths.ts`) and the people of the company
// (`fake-company.ts`).
import type { Academy, AcademyArticle, AcademyCourse, AcademyCourseSummary, AcademyLearningPath, AcademyLearningPathSummary, AcademySection, AcademyTopic, AnswerExamRequest, ArticleCompletion, ArticleVideo, CustomerAlias, CustomerArticle, CustomerCertificate, CustomerExam, CustomerTopic, ExcerptPiece, FoundArticle, FoundArticleList, OfferedCertificateList } from '@tasuke/sdk';
import { DEMO_AUDIO, DEMO_CAPTIONS, DEMO_VIDEO } from './demo-articles.ts';
import type { DemoArticle, DemoExam, DemoCourse, DemoLearningPath } from './demo-articles.ts';
import type { DemoPerson } from './demo-people.ts';
import { DEFAULT_LOOK, FakeCertificates } from './fake-certificates.ts';
import type { Earned, Refusal } from './fake-certificates.ts';
import { FakeCompany } from './fake-company.ts';
import { FakeExams } from './fake-exams.ts';
import type { Examined } from './fake-exams.ts';

interface Section {
  readonly id: string;
  readonly label: string | null;
  readonly topics: readonly CustomerTopic[];
}

/** The one publication of every article, and the one version of every exam. */
const NUMBER = 1;
/** What a customer completed: the day, by article. */
type Progress = ReadonlyMap<string, ArticleCompletion>;
/** About what the API works out (ADR-0178 §1): 200 words a minute, and the video. */
const minutesOf = ({ text, video }: DemoArticle): number => Math.max(1, Math.round((text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) / 200 + (video?.duration ?? 0) / 60));
const totalOf = (items: ReadonlyArray<{ readonly minutes: number }>): number => items.reduce((total, { minutes }) => total + minutes, 0);
const offers =
  (progress: Progress) =>
  (article: DemoArticle): AcademyArticle => {
    const { id, title, summary, language } = article;
    return { id, title, summary, language, minutes: minutesOf(article), hasVideo: article.video !== null, completion: progress.get(id) ?? null };
  };
const plain = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
/** What the one video says, in the language its articles are in. */
const spoken = DEMO_CAPTIONS.find(({ language }) => language === 'es')?.cues ?? [];
/** How many articles of each topic the home names (ADR-0187). */
const NAMED = 3;

const summaryOf = ({ articles, ...course }: AcademyCourse): AcademyCourseSummary => ({ ...course, articleCount: articles.length });

/** A path is finished when all its courses are (ADR-0177 §3). */
const pathSummaryOf = ({ id, title, description, certificate }: DemoLearningPath, courses: readonly AcademyCourseSummary[]): Omit<AcademyLearningPathSummary, 'courseIds'> => {
  const days = courses.flatMap(({ finishedAt }) => finishedAt ?? []);
  const finishedAt = days.length === courses.length ? (days.sort().at(-1) ?? null) : null;
  return { id, title, description, language: 'es', courseCount: courses.length, minutes: totalOf(courses), completedCount: days.length, finishedAt, givesCertificate: certificate };
};

/** The sections of a course as the customer reads them (ADR-0177 §2): those with something to read, and how much of each they did. */
const sectionsOf = ({ sections = [] }: DemoCourse, articles: readonly AcademyArticle[]): AcademyCourse['sections'] =>
  sections.flatMap(({ title, articles: ends }) => {
    const inside = articles.filter(({ id }) => ends.some((end) => id.endsWith(end)));
    return inside.length === 0 ? [] : [{ title, language: 'es', articleIds: inside.map(({ id }) => id), minutes: totalOf(inside), completedCount: inside.filter(({ completion }) => completion !== null).length }];
  });

/** Something written, with the words looked for told apart. */
const markedIn = (written: string, words: readonly string[]): ExcerptPiece[] =>
  written
    .split(/([\p{L}\p{N}\p{M}]+)/u)
    .filter((piece) => piece !== '')
    .map((piece) => ({ text: piece, found: words.some((word) => plain(piece).includes(word)) }));

/** When the video says a word that the article has nowhere in writing (ADR-0187). */
function momentOf({ title, summary, text, video }: DemoArticle, words: readonly string[]): FoundArticle['moment'] {
  const onlySpoken = words.filter((word) => !plain(`${title} ${summary} ${text}`).includes(word));
  const cue = video === null ? undefined : spoken.find((one) => onlySpoken.some((word) => plain(one.text).includes(word)));
  return cue === undefined ? null : { seconds: Math.floor(cue.start / 1000), excerpt: markedIn(cue.text.replace('\n', ' '), words) };
}

/** Its summary, or the line of its text that has one of the words when nothing else does, with them told apart. The real one also cuts a long line and knows the forms of a word (`article-excerpt.ts`). */
function excerptOf({ title, summary, text }: DemoArticle, words: readonly string[]): ExcerptPiece[] {
  const has = (line: string, word: string): boolean => plain(line).includes(word);
  const onlyInText = words.filter((word) => !has(`${title} ${summary}`, word));
  const line = text.split('\n').find((one) => !one.startsWith('![') && onlyInText.some((word) => has(one, word))) ?? summary;
  const said = line.startsWith('|') ? line.split('|').map((cell) => cell.trim()).filter((cell) => cell !== '').join(' · ') : line.replace(/^[-#>\d.\s]+/, '');
  return markedIn(said.replaceAll('**', ''), words);
}

export class FakeAcademy {
  /** The one image of every article, an SVG. */
  readonly picture: string;
  /** What whoever follows the training of the company sees: what its fictional people did, never what a customer of a test does. */
  readonly company: FakeCompany;
  private readonly name: string;
  private readonly articles: readonly DemoArticle[];
  private readonly courses: readonly DemoCourse[];
  private readonly paths: readonly DemoLearningPath[];
  private readonly exams: FakeExams;
  private readonly certificates: FakeCertificates;
  private readonly progress = new Map<string, Map<string, ArticleCompletion>>();

  constructor(name: string, articles: readonly DemoArticle[], picture: string, courses: readonly DemoCourse[] = [], exams: readonly DemoExam[] = [], people: readonly DemoPerson[] = [], paths: readonly DemoLearningPath[] = []) {
    this.name = name;
    this.picture = picture;
    this.courses = courses;
    this.paths = paths;
    this.exams = new FakeExams(exams);
    this.certificates = new FakeCertificates(name);
    this.company = new FakeCompany(people, courses, articles, paths);
    this.articles = [...articles].sort((a, b) => a.title.localeCompare(b.title, 'es'));
  }

  /** `aliases` for a group: its academy has no name, and what no alias leads to is only found by searching. */
  home(customer: string, followsCompany: boolean, topics: readonly CustomerTopic[], aliases?: readonly CustomerAlias[]): Academy {
    const courses = this.courses.flatMap(({ id }) => this.course(customer, id) ?? []);
    return {
      name: aliases === undefined ? this.name : null,
      courses: courses.map(summaryOf),
      current: courses.find(({ finishedAt }) => finishedAt === null) ?? null,
      sections: this.sections(topics, aliases).map((section) => ({ id: section.id, label: section.label, articleCount: this.under(section).length, first: this.under(section).slice(0, NAMED).map(offers(new Map())).map(({ id, title, language, hasVideo }) => ({ id, title, language, hasVideo })) })),
      learningPaths: this.pathsOf(customer),
      certificateCount: this.earnedBy(customer).length,
      companyProgress: followsCompany,
    } satisfies Academy;
  }

  /** A path with the summaries of its courses, in order (ADR-0177 §3). */
  path(customer: string, id: string): AcademyLearningPath | undefined {
    const path = this.paths.find((candidate) => candidate.id === id);
    if (path === undefined) return undefined;
    const courses = this.coursesIn(customer, path);
    return { ...pathSummaryOf(path, courses), certificateLook: path.certificate ? DEFAULT_LOOK : null, courses };
  }

  /** Those in the middle first, the finished ones last. */
  private pathsOf(customer: string): AcademyLearningPathSummary[] {
    const rank = ({ completedCount, finishedAt }: AcademyLearningPathSummary): number => (finishedAt !== null ? 2 : completedCount > 0 ? 0 : 1);
    return this.paths
      .map((path) => {
        const courses = this.coursesIn(customer, path);
        return { ...pathSummaryOf(path, courses), courseIds: courses.map(({ id }) => id) };
      })
      .sort((a, b) => rank(a) - rank(b));
  }

  private coursesIn(customer: string, { courses }: DemoLearningPath): AcademyCourseSummary[] {
    return courses.flatMap((last) => this.courses.filter((course) => course.id.endsWith(last)).flatMap(({ id }) => this.course(customer, id) ?? [])).map(summaryOf);
  }

  course(customer: string, id: string): AcademyCourse | undefined {
    const course = this.courses.find((candidate) => candidate.id === id);
    if (course === undefined) return undefined;
    const articles = course.articles.flatMap((last) => this.articles.filter((article) => article.id.endsWith(last))).map(offers(this.progressOf(customer)));
    const [days, exam] = [articles.flatMap(({ completion }) => completion?.completedAt ?? []), this.exams.offered(customer, id)];
    const finished = days.length === articles.length && exam?.passedAt !== null;
    return { id, title: course.title, description: course.description, audience: course.audience ?? null, image: course.image ?? null, language: 'es', minutes: totalOf(articles), completedCount: days.length, finishedAt: finished ? ([...days, exam?.passedAt ?? ''].sort().at(-1) ?? null) : null, exam, givesCertificate: course.certificate, certificateLook: course.certificate ? DEFAULT_LOOK : null, articles, sections: sectionsOf(course, articles) };
  }

  exam(customer: string, id: string, now: Date): CustomerExam | undefined {
    const examined = this.examined(id);
    return examined === undefined ? undefined : this.exams.view(customer, id, examined, now, this.earned(customer, id) !== undefined);
  }

  /** `name`, here and in what follows: that of the customer in their token. */
  certificatesOf(customer: string, name: string): OfferedCertificateList {
    return this.certificates.list(customer, this.earnedBy(customer), name);
  }

  openCertificate(customer: string, id: string, name: string, now: Date): CustomerCertificate | Refusal {
    return this.certificates.open(customer, this.earned(customer, id), name, now);
  }

  correctCertificate(customer: string, id: string, name: string, now: Date): CustomerCertificate | Refusal {
    return this.certificates.correct(customer, id, name, now);
  }

  shareCertificate(customer: string, id: string, shared: boolean, name: string): CustomerCertificate | Refusal {
    return this.certificates.share(customer, id, shared, name);
  }

  offerCertificateLinks(customer: string, offered: boolean): void {
    this.certificates.offerLinks(customer, offered);
  }

  annulCertificate(customer: string, id: string, now: Date): void {
    this.certificates.annul(customer, id, now);
  }

  private earned(customer: string, id: string): Earned | undefined {
    return this.earnedBy(customer).find((one) => one.id === id);
  }

  private earnedBy(customer: string): readonly Earned[] {
    const courses = this.courses.flatMap(({ id, certificate }): Earned[] => {
      const course = this.course(customer, id);
      return !certificate || course === undefined || course.finishedAt === null ? [] : [{ id, kind: 'COURSE', title: course.title, examNumber: course.exam === null ? null : NUMBER, at: course.finishedAt }];
    });
    const articles = this.articles.flatMap(({ id, title }): Earned[] => {
      const passedAt = this.exams.certifies(id) ? this.exams.offered(customer, id)?.passedAt : null;
      return passedAt == null ? [] : [{ id, kind: 'ARTICLE', title, examNumber: NUMBER, at: passedAt }];
    });
    const paths = this.paths.flatMap(({ id }): Earned[] => {
      const path = this.path(customer, id);
      return path === undefined || !path.givesCertificate || path.finishedAt === null ? [] : [{ id, kind: 'PATH', title: path.title, examNumber: null, at: path.finishedAt }];
    });
    return [...courses, ...paths, ...articles];
  }

  /** Passing the exam of an article completes it. */
  answer(customer: string, id: string, request: AnswerExamRequest, now: Date): ReturnType<FakeExams['answer']> {
    const refused = this.exams.answer(customer, id, request, now);
    if (refused === undefined && this.examined(id)?.kind === 'ARTICLE' && this.exams.offered(customer, id)?.passedAt) this.complete(customer, id, now);
    return refused;
  }

  private examined(id: string): Examined | undefined {
    const { articles } = this;
    const [article, course] = [articles.find((candidate) => candidate.id === id), this.courses.find((candidate) => candidate.id === id)];
    if (course !== undefined) return { kind: 'COURSE', title: course.title, articles };
    return article === undefined ? undefined : { kind: 'ARTICLE', title: article.title, articles };
  }

  /** Whether only its exam completes the article: nobody who completed it before is asked again. */
  needsExam(customer: string, articleId: string): boolean {
    return this.exams.offered(customer, articleId)?.passedAt === null && !this.progressOf(customer).has(articleId);
  }

  /** `end`: the last digits of the id, as the demo names its articles. */
  seedCompleted(customer: string, end: string, at: Date): void {
    const article = this.articles.find(({ id }) => id.endsWith(end));
    if (article !== undefined) this.complete(customer, article.id, at);
  }

  /** «Marcar como leído»: said again it is the same, with the day it was. */
  complete(customer: string, articleId: string, now: Date): ArticleCompletion {
    const progress = this.progress.get(customer) ?? new Map<string, ArticleCompletion>();
    const completion = progress.get(articleId) ?? { completedAt: now.toISOString(), updated: false };
    this.progress.set(customer, progress.set(articleId, completion));
    return completion;
  }

  section(customer: string, id: string, topics: readonly CustomerTopic[], aliases?: readonly CustomerAlias[]): AcademySection | undefined {
    const offer = offers(this.progressOf(customer));
    const section = this.sections(topics, aliases).find((candidate) => candidate.id === id);
    if (section === undefined) return undefined;
    const [root] = section.topics;
    const inside = root === undefined ? [] : this.branch(section.topics, root.id, 1, offer);
    return { id, label: section.label, articles: (root === undefined ? this.loose : this.directlyIn(root)).map(offer), topics: inside } satisfies AcademySection;
  }

  search(customer: string, q: string, topics: readonly CustomerTopic[] = [], aliases?: readonly CustomerAlias[]): FoundArticleList {
    const offer = offers(this.progressOf(customer));
    const words = plain(q).split(/\s+/).filter((word) => word.length > 1);
    const has = (...written: readonly string[]): boolean => words.every((word) => plain(written.join(' ')).includes(word));
    const courses = this.courses.flatMap(({ id }) => this.course(customer, id) ?? []);
    const current = courses.find(({ finishedAt }) => finishedAt === null);
    const stepOf = (id: string): FoundArticle['step'] => {
      const course = [...(current === undefined ? [] : [current]), ...courses].find(({ articles }) => articles.some((article) => article.id === id));
      return course === undefined ? null : { courseId: course.id, title: course.title, number: course.articles.findIndex((article) => article.id === id) + 1 };
    };
    const written = this.articles.filter(({ title, summary, text }) => has(title, summary, text));
    const said = this.articles.filter((article) => !written.includes(article) && article.video !== null && has(article.title, article.summary, article.text, ...spoken.map(({ text }) => text)));
    return {
      items: [...written, ...said].slice(0, 20).map((article) => ({
        ...offer(article),
        excerpt: excerptOf(article, words),
        moment: momentOf(article, words),
        topic: this.sections(topics, aliases).find((section) => this.under(section).includes(article))?.label ?? null,
        step: stepOf(article.id),
      })),
      courses: courses
        .filter(({ title, description, audience, sections }) => has(title, description, audience ?? '', ...sections.map((section) => section.title)))
        .slice(0, 3)
        .map((course) => ({ ...summaryOf(course), marked: { title: markedIn(course.title, words), description: markedIn(course.description, words) } })),
    } satisfies FoundArticleList;
  }

  read(customer: string, id: string, topics: readonly CustomerTopic[] = [], aliases?: readonly CustomerAlias[]): CustomerArticle | undefined {
    const article = this.articles.find((candidate) => candidate.id === id);
    if (article === undefined) return undefined;
    const found = this.sections(topics, aliases).find((candidate) => this.under(candidate).includes(article));
    const section = found === undefined ? null : { id: found.id, label: found.label };
    const { video } = article;
    return { ...offers(this.progressOf(customer))(article), languages: [article.language], text: article.text, screen: article.screen, number: NUMBER, exam: this.exams.offered(customer, id), givesCertificate: this.exams.certifies(id), video: video === null ? null : { ...video, captions: DEMO_CAPTIONS.map(({ language, id: captionsId }) => ({ language, id: captionsId })), audios: [DEMO_AUDIO] }, videos: video === null ? [] : [{ id: video.id, duration: video.duration }], section } satisfies CustomerArticle;
  }

  /** The versions of the one video, as heavy as real ones would be, at the addresses the development server serves them from. */
  video(origin: string, id: string): ArticleVideo {
    const version = (quality: '1080p' | '720p' | '480p', width: number, height: number, megabits: number) => ({
      quality,
      width,
      height,
      size: (megabits * 1_000_000 * DEMO_VIDEO.duration) / 8,
      address: { method: 'GET' as const, url: `${origin}/demo/videos/${quality}.webm${id === DEMO_AUDIO.id ? `?audio=${DEMO_AUDIO.language}` : ''}`, headers: {}, expiresAt: '2099-01-01T00:00:00.000Z' },
    });
    return { id, duration: DEMO_VIDEO.duration, versions: [version('1080p', 1920, 1080, 5), version('720p', 1280, 720, 2.5), version('480p', 854, 480, 1.2)] } satisfies ArticleVideo;
  }

  private progressOf(customer: string): Progress {
    return this.progress.get(customer) ?? new Map();
  }

  private get loose(): readonly DemoArticle[] {
    return this.articles.filter(({ topic }) => topic === null);
  }

  private directlyIn({ id }: CustomerTopic): readonly DemoArticle[] {
    return this.articles.filter(({ topic }) => topic !== null && id.endsWith(topic));
  }

  private under({ topics }: Section): readonly DemoArticle[] {
    return topics.length === 0 ? this.loose : this.articles.filter((article) => topics.some((topic) => this.directlyIn(topic).includes(article)));
  }

  private sections(topics: readonly CustomerTopic[], aliases?: readonly CustomerAlias[]): readonly Section[] {
    const sections: readonly Section[] =
      aliases === undefined
        ? [...topics.filter(({ depth }) => depth === 1).map((root) => ({ id: root.id, label: root.name, topics: this.within(topics, root) })), { id: 'other', label: null, topics: [] }]
        : aliases;
    return sections.filter((section) => this.under(section).length > 0);
  }

  private within(topics: readonly CustomerTopic[], root: CustomerTopic): readonly CustomerTopic[] {
    return [root, ...topics.filter(({ parentTopicId }) => parentTopicId === root.id).flatMap((child) => this.within(topics, child))];
  }

  private branch(topics: readonly CustomerTopic[], parentId: string, depth: number, offer: (article: DemoArticle) => AcademyArticle): AcademyTopic[] {
    return topics
      .filter(({ parentTopicId }) => parentTopicId === parentId)
      .flatMap((topic) => {
        const inside = this.branch(topics, topic.id, depth + 1, offer);
        const articles = this.directlyIn(topic).map(offer);
        return articles.length + inside.length === 0 ? [] : [{ id: topic.id, name: topic.name, depth, articles }, ...inside];
      });
  }
}
