// The academy of the in-memory fake (ADR-0170 §8). DEVELOPMENT AND TESTS ONLY, as `fake-api.ts`. It answers with the shapes and the rules a customer can see of the real one
// (`apps/api/src/knowledge/application/customer-academy.ts`): sections by first-level topic, or by alias for a group, only with something to read, and what no topic leads to.
import type { Academy, AcademySection, AcademyTopic, CustomerAlias, CustomerArticle, CustomerTopic, OfferedArticle, OfferedArticleList } from '@tasuke/sdk';
import type { DemoArticle } from './demo-articles.ts';

interface Section {
  readonly id: string;
  readonly label: string | null;
  readonly topics: readonly CustomerTopic[];
}

/** How many articles of a section the home shows (`ARTICLES_SHOWN_IN_SECTION`). */
const SHOWN = 5;
const offer = ({ id, title, summary, language }: DemoArticle): OfferedArticle => ({ id, title, summary, language });
const plain = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export class FakeAcademy {
  /** The one image of every article, an SVG. */
  readonly picture: string;
  private readonly name: string;
  private readonly articles: readonly DemoArticle[];

  constructor(name: string, articles: readonly DemoArticle[], picture: string) {
    this.name = name;
    this.picture = picture;
    this.articles = [...articles].sort((a, b) => a.title.localeCompare(b.title, 'es'));
  }

  /** `aliases` for a group: its academy has no name, and what no alias leads to is only found by searching. */
  home(topics: readonly CustomerTopic[], aliases?: readonly CustomerAlias[]): Academy {
    return {
      name: aliases === undefined ? this.name : null,
      sections: this.sections(topics, aliases).map((section) => {
        const articles = this.under(section);
        return { id: section.id, label: section.label, articleCount: articles.length, articles: articles.slice(0, SHOWN).map(offer) };
      }),
    } satisfies Academy;
  }

  section(id: string, topics: readonly CustomerTopic[], aliases?: readonly CustomerAlias[]): AcademySection | undefined {
    const section = this.sections(topics, aliases).find((candidate) => candidate.id === id);
    if (section === undefined) return undefined;
    const [root] = section.topics;
    const inside = root === undefined ? [] : this.branch(section.topics, root.id, 1);
    return { id, label: section.label, articles: (root === undefined ? this.loose : this.directlyIn(root)).map(offer), topics: inside } satisfies AcademySection;
  }

  search(q: string): OfferedArticleList {
    const words = plain(q).split(/\s+/).filter((word) => word.length > 1);
    return { items: this.articles.filter(({ title, summary, text }) => words.every((word) => plain(`${title} ${summary} ${text}`).includes(word))).slice(0, 20).map(offer) } satisfies OfferedArticleList;
  }

  read(id: string): CustomerArticle | undefined {
    const article = this.articles.find((candidate) => candidate.id === id);
    return article === undefined ? undefined : ({ ...offer(article), text: article.text } satisfies CustomerArticle);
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

  private branch(topics: readonly CustomerTopic[], parentId: string, depth: number): AcademyTopic[] {
    return topics
      .filter(({ parentTopicId }) => parentTopicId === parentId)
      .flatMap((topic) => {
        const inside = this.branch(topics, topic.id, depth + 1);
        const articles = this.directlyIn(topic).map(offer);
        return articles.length + inside.length === 0 ? [] : [{ id: topic.id, name: topic.name, depth, articles }, ...inside];
      });
  }
}
