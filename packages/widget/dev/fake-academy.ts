// The academy of the in-memory fake (ADR-0170 §8). DEVELOPMENT AND TESTS ONLY, as `fake-api.ts`. It answers with the shapes and the rules a customer can see of the real one
// (`apps/api/src/knowledge/application/customer-academy.ts` and `customer-paths.ts`): sections by first-level topic, or by alias for a group, only with something to read, and what no
// topic leads to; paths with how far each customer is, in memory until the server stops, and the exams (`fake-exams.ts`).
import type { Academy, AcademyArticle, AcademyArticleList, AcademyPath, AcademyPathSummary, AcademySection, AcademyTopic, AnswerExamRequest, ArticleCompletion, ArticleVideo, CustomerAlias, CustomerArticle, CustomerExam, CustomerTopic } from '@tasuke/sdk';
import { DEMO_VIDEO } from './demo-articles.ts';
import type { DemoArticle, DemoExam, DemoPath } from './demo-articles.ts';
import { FakeExams } from './fake-exams.ts';
import type { Examined } from './fake-exams.ts';

interface Section {
  readonly id: string;
  readonly label: string | null;
  readonly topics: readonly CustomerTopic[];
}

/** How many articles of a section the home shows (`ARTICLES_SHOWN_IN_SECTION`). */
const SHOWN = 5;
/** The one publication of every article. */
const NUMBER = 1;
/** What a customer completed: the day, by article. */
type Progress = ReadonlyMap<string, ArticleCompletion>;
const offers =
  (progress: Progress) =>
  ({ id, title, summary, language }: DemoArticle): AcademyArticle => ({ id, title, summary, language, completion: progress.get(id) ?? null });
const plain = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const summaryOf = ({ articles, ...path }: AcademyPath): AcademyPathSummary => ({ ...path, articleCount: articles.length });

export class FakeAcademy {
  /** The one image of every article, an SVG. */
  readonly picture: string;
  private readonly name: string;
  private readonly articles: readonly DemoArticle[];
  private readonly paths: readonly DemoPath[];
  private readonly exams: FakeExams;
  private readonly progress = new Map<string, Map<string, ArticleCompletion>>();

  constructor(name: string, articles: readonly DemoArticle[], picture: string, paths: readonly DemoPath[] = [], exams: readonly DemoExam[] = []) {
    this.name = name;
    this.picture = picture;
    this.paths = paths;
    this.exams = new FakeExams(exams);
    this.articles = [...articles].sort((a, b) => a.title.localeCompare(b.title, 'es'));
  }

  /** `aliases` for a group: its academy has no name, and what no alias leads to is only found by searching. */
  home(customer: string, topics: readonly CustomerTopic[], aliases?: readonly CustomerAlias[]): Academy {
    const offer = offers(this.progressOf(customer));
    return {
      name: aliases === undefined ? this.name : null,
      paths: this.paths.map(({ id }) => this.path(customer, id)).flatMap((path) => (path === undefined ? [] : [summaryOf(path)])),
      sections: this.sections(topics, aliases).map((section) => {
        const articles = this.under(section);
        return { id: section.id, label: section.label, articleCount: articles.length, articles: articles.slice(0, SHOWN).map(offer) };
      }),
    } satisfies Academy;
  }

  path(customer: string, id: string): AcademyPath | undefined {
    const path = this.paths.find((candidate) => candidate.id === id);
    if (path === undefined) return undefined;
    const articles = path.articles.flatMap((last) => this.articles.filter((article) => article.id.endsWith(last))).map(offers(this.progressOf(customer)));
    const [days, exam] = [articles.flatMap(({ completion }) => completion?.completedAt ?? []), this.exams.offered(customer, id)];
    const finished = days.length === articles.length && exam?.passedAt !== null;
    return { id, title: path.title, description: path.description, completedCount: days.length, finishedAt: finished ? ([...days, exam?.passedAt ?? ''].sort().at(-1) ?? null) : null, exam, articles };
  }

  exam(customer: string, id: string, now: Date): CustomerExam | undefined {
    const examined = this.examined(id);
    return examined === undefined ? undefined : this.exams.view(customer, id, examined, now);
  }

  /** Passing the exam of an article completes it. */
  answer(customer: string, id: string, request: AnswerExamRequest, now: Date): ReturnType<FakeExams['answer']> {
    const refused = this.exams.answer(customer, id, request, now);
    if (refused === undefined && this.examined(id)?.kind === 'ARTICLE' && this.exams.offered(customer, id)?.passedAt) this.complete(customer, id, now);
    return refused;
  }

  private examined(id: string): Examined | undefined {
    const { articles } = this;
    const [article, path] = [articles.find((candidate) => candidate.id === id), this.paths.find((candidate) => candidate.id === id)];
    if (path !== undefined) return { kind: 'PATH', title: path.title, articles };
    return article === undefined ? undefined : { kind: 'ARTICLE', title: article.title, articles };
  }

  /** Whether only its exam completes the article: nobody who completed it before is asked again. */
  needsExam(customer: string, articleId: string): boolean {
    return this.exams.offered(customer, articleId)?.passedAt === null && !this.progressOf(customer).has(articleId);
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

  search(customer: string, q: string): AcademyArticleList {
    const offer = offers(this.progressOf(customer));
    const words = plain(q).split(/\s+/).filter((word) => word.length > 1);
    return { items: this.articles.filter(({ title, summary, text }) => words.every((word) => plain(`${title} ${summary} ${text}`).includes(word))).slice(0, 20).map(offer) } satisfies AcademyArticleList;
  }

  read(customer: string, id: string): CustomerArticle | undefined {
    const article = this.articles.find((candidate) => candidate.id === id);
    if (article === undefined) return undefined;
    const videos = article.text.includes(`(video:${DEMO_VIDEO.id})`) ? [DEMO_VIDEO] : [];
    return { ...offers(this.progressOf(customer))(article), text: article.text, number: NUMBER, exam: this.exams.offered(customer, id), videos } satisfies CustomerArticle;
  }

  /** The versions of the one video, as heavy as real ones would be, at the addresses the development server serves them from. */
  video(origin: string): ArticleVideo {
    const version = (quality: '1080p' | '720p' | '480p', width: number, height: number, megabits: number) => ({
      quality,
      width,
      height,
      size: (megabits * 1_000_000 * DEMO_VIDEO.duration) / 8,
      address: { method: 'GET' as const, url: `${origin}/demo/videos/${quality}.webm`, headers: {}, expiresAt: '2099-01-01T00:00:00.000Z' },
    });
    return { ...DEMO_VIDEO, versions: [version('1080p', 1920, 1080, 5), version('720p', 1280, 720, 2.5), version('480p', 854, 480, 1.2)] } satisfies ArticleVideo;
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
