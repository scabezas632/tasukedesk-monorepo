/** Ports of the knowledge context (the academy, ADR-0170) that other contexts implement. */
export const KNOWLEDGE_PRODUCT_DIRECTORY = Symbol('KnowledgeProductDirectory');
export const KNOWLEDGE_TOPIC_DIRECTORY = Symbol('KnowledgeTopicDirectory');
export const KNOWLEDGE_AGENT_NAMES = Symbol('KnowledgeAgentNames');
export const KNOWLEDGE_AUTHOR_DIRECTORY = Symbol('KnowledgeAuthorDirectory');
export const KNOWLEDGE_CUSTOMER_SOURCE = Symbol('KnowledgeCustomerSource');
export const KNOWLEDGE_READER_DIRECTORY = Symbol('KnowledgeReaderDirectory');
export const KNOWLEDGE_READER_NAMES = Symbol('KnowledgeReaderNames');
export const COMPANY_PEOPLE_DIRECTORY = Symbol('CompanyPeopleDirectory');
export const KNOWLEDGE_APPEARANCE_DIRECTORY = Symbol('KnowledgeAppearanceDirectory');
/** Another `KnowledgeAppearanceDirectory`: with the logos where the public pages are, the only place they load them from. */
export const KNOWLEDGE_PUBLIC_PAGE_APPEARANCE_DIRECTORY = Symbol('KnowledgePublicPageAppearanceDirectory');
export const KNOWLEDGE_CALENDAR = Symbol('KnowledgeCalendar');
/** `AcademyPortalOwners` (ADR-0176 §1). */
export const ACADEMY_PORTAL_OWNERS = Symbol('AcademyPortalOwners');
export const ACADEMY_PORTAL_LOOKS = Symbol('AcademyPortalLooks');

/** Its own store, bound by `KnowledgeStoreModule`. */
export const ARTICLE_MODEL = Symbol('ArticleModel');
export const ARTICLE_VERSION_MODEL = Symbol('ArticleVersionModel');
export const ARTICLE_EDITOR_MODEL = Symbol('ArticleEditorModel');
export const ARTICLE_REPOSITORY = Symbol('ArticleRepository');
/** `ArticleSearch`: what finds the articles that say what a customer looks for (ADR-0170 §11), today in the memory of the API. */
export const ARTICLE_SEARCH = Symbol('ArticleSearch');
export const ARTICLE_VERSION_REPOSITORY = Symbol('ArticleVersionRepository');
export const ARTICLE_EDITING_STORE = Symbol('ArticleEditingStore');
export const KNOWLEDGE_SETTINGS_MODEL = Symbol('KnowledgeSettingsModel');
export const KNOWLEDGE_SETTINGS_REPOSITORY = Symbol('KnowledgeSettingsRepository');
/** The domains the installation has for the portals (ADR-0176 §2). */
export const ACADEMY_PORTAL_DOMAINS = Symbol('AcademyPortalDomains');
export const ACADEMY_PORTAL_MODEL = Symbol('AcademyPortalModel');
export const ACADEMY_PORTAL_PAGE_HEADERS = Symbol('AcademyPortalPageHeaders');
/** `RateLimiter`: how often one address may ask for the sign-in of a portal. */
export const ACADEMY_PORTAL_RATE_LIMITER = Symbol('AcademyPortalRateLimiter');
export const ACADEMY_PORTAL_REPOSITORY = Symbol('AcademyPortalRepository');
export const ARTICLE_READING_MODEL = Symbol('ArticleReadingModel');
export const ARTICLE_READING_STORE = Symbol('ArticleReadingStore');
export const ARTICLE_SHOWING_MODEL = Symbol('ArticleShowingModel');
export const ARTICLE_SHOWING_STORE = Symbol('ArticleShowingStore');
export const COURSE_MODEL = Symbol('CourseModel');
export const COURSE_REPOSITORY = Symbol('CourseRepository');
export const LEARNING_PATH_MODEL = Symbol('LearningPathModel');
export const LEARNING_PATH_REPOSITORY = Symbol('LearningPathRepository');
export const LEARNING_PROGRESS_MODEL = Symbol('LearningProgressModel');
export const LEARNING_PROGRESS_STORE = Symbol('LearningProgressStore');
export const EXAM_MODEL = Symbol('ExamModel');
export const EXAM_REPOSITORY = Symbol('ExamRepository');
export const EXAM_ATTEMPT_MODEL = Symbol('ExamAttemptModel');
export const EXAM_ATTEMPT_STORE = Symbol('ExamAttemptStore');
export const CERTIFICATE_MODEL = Symbol('CertificateModel');
export const CERTIFICATE_REPOSITORY = Symbol('CertificateRepository');
/** `CertificateLinks`: the public address of each certificate (ADR-0170 §7, §8). */
export const CERTIFICATE_LINKS = Symbol('CertificateLinks');
export const CERTIFICATE_PAGE_RATE_LIMITER = Symbol('CertificatePageRateLimiter');
export const ARTICLE_IMAGE_MODEL = Symbol('ArticleImageModel');
export const ARTICLE_IMAGE_REPOSITORY = Symbol('ArticleImageRepository');
/** `ArticleImageStore`: the bytes of the images, where the installation keeps its files. */
export const ARTICLE_IMAGE_STORE = Symbol('ArticleImageStore');
export const ARTICLE_IMAGE_NORMALIZER = Symbol('ArticleImageNormalizer');
export const ARTICLE_CAPTIONS_MODEL = Symbol('ArticleCaptionsModel');
export const ARTICLE_CAPTIONS_REPOSITORY = Symbol('ArticleCaptionsRepository');
/** `Option<CaptionGenerator>` (ADR-0179 §7). */
export const CAPTION_GENERATOR = Symbol('CaptionGenerator');
export const CAPTION_GENERATION_REPOSITORY = Symbol('CaptionGenerationRepository');
export const ARTICLE_VIDEO_MODEL = Symbol('ArticleVideoModel');
export const ARTICLE_VIDEO_REPOSITORY = Symbol('ArticleVideoRepository');
/** `Option<ArticleVideoStore>`: the files of the videos, configured apart. `None` in an installation that keeps no videos. */
export const ARTICLE_VIDEO_STORE = Symbol('ArticleVideoStore');
/** The sweeps of the files no article names, one per kind. */
export const ARTICLE_FILE_SWEEPS = Symbol('ArticleFileSweeps');
