/** Ports of the knowledge context (the academy, ADR-0170) that other contexts implement. */
export const KNOWLEDGE_PRODUCT_DIRECTORY = Symbol('KnowledgeProductDirectory');
export const KNOWLEDGE_TOPIC_DIRECTORY = Symbol('KnowledgeTopicDirectory');
export const KNOWLEDGE_AGENT_NAMES = Symbol('KnowledgeAgentNames');

/** Its own store, bound by `KnowledgeStoreModule`. */
export const ARTICLE_MODEL = Symbol('ArticleModel');
export const ARTICLE_VERSION_MODEL = Symbol('ArticleVersionModel');
export const ARTICLE_EDITOR_MODEL = Symbol('ArticleEditorModel');
export const ARTICLE_REPOSITORY = Symbol('ArticleRepository');
export const ARTICLE_VERSION_REPOSITORY = Symbol('ArticleVersionRepository');
export const ARTICLE_EDITING_STORE = Symbol('ArticleEditingStore');
