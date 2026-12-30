export { createClient } from './client.js';
export type { AttachmentsOpenParams, StreamingCalls, TasukeClient, WidgetAppearanceLoadParams, WidgetAppearanceLoadResult, ZendeskImportReportOpenParams } from './client.js';
export {
  AUTOMATION_CUSTOM_FIELD_PLACEHOLDER_PREFIX,
  AUTOMATION_NOTICE_CREATION_EVENT,
  AUTOMATION_NOTICE_CREATION_PLACEHOLDERS,
  AUTOMATION_MISSING_FIELDS_LINK_PLACEHOLDER,
  AUTOMATION_MISSING_FIELDS_PLACEHOLDER,
  AUTOMATION_NOTICE_PLACEHOLDERS,
  automationCustomFieldPlaceholderOf,
  automationNoticePlaceholdersFor,
} from './automation-notice-placeholders.js';
export type { AutomationNoticePlaceholder } from './automation-notice-placeholders.js';
export {
  MARKDOWN_REJECTIONS,
  MAX_MARKDOWN_MESSAGE_BODY,
  MESSAGE_BODY_FORMATS,
  attachmentReferencesOf,
  escapeMarkdownText,
  isAllowedHref,
  mapAttachmentReferences,
  parseMessageMarkdown,
  textWithoutPanelRedirects,
  toMessageMarkdown,
  toPlainText,
  withoutPanelRedirects,
} from './message-markdown.js';
export type {
  MarkdownBlock,
  MarkdownDocument,
  MarkdownInline,
  MarkdownList,
  MarkdownListItem,
  MarkdownMark,
  MarkdownParseResult,
  MarkdownRejection,
  PlainTextOptions,
} from './message-markdown.js';
export {
  ARTICLE_CALLOUT_KINDS,
  ARTICLE_MARKDOWN_REJECTIONS,
  MAX_ARTICLE_TABLE_COLUMNS,
  articleImagesOf,
  parseArticleMarkdown,
  toArticleMarkdown,
} from './article-markdown.js';
export type { ArticleBlock, ArticleCallout, ArticleCalloutKind, ArticleDocument, ArticleMarkdownRejection, ArticleParseResult, ArticleTable, ArticleTableCell } from './article-markdown.js';
export { ARTICLE_LANGUAGES, articleLanguageOf } from './article-languages.js';
export type { ArticleLanguage, ArticleLanguageLook, FlagShape } from './article-languages.js';
export { parseCaptions, toWebVtt } from './captions.js';
export { VideoCaptions } from './video-captions.js';
export type { CaptionedElement, CaptionTrack, VideoCaptionsOptions, VideoScript } from './video-captions.js';
export { isAnimatedWebp } from './animated-image.js';
export { COURSE_DRAWINGS, COURSE_DRAWING_VARIANTS, COURSE_GALLERY, COURSE_PICTURE_SIZE, automaticDrawing, drawingOfCourse, pictureOfCourse, pictureOfDrawing } from './course-drawings.js';
export type { CourseDrawingCategory, CoursePicture, DrawnShape } from './course-drawings.js';
export { VIDEO_SPEEDS, VideoControls } from './video-controls.js';
export type { ControlledElement, ControlledPlayer, VideoFrame, VideoKeyPlace, VideoMenu } from './video-controls.js';
export { ArticleVideoPlayer, articleVideoLabel } from './article-video.js';
export type { ArticleVideoChoice, ArticleVideoLanguages, ArticleVideoPlayerOptions, ConnectionHint, VideoChoice, VideoElement, VideoOption } from './article-video.js';
export { MAX_CUSTOM_FIELD_TEXT, checkCustomFieldValue, formTopicsOf, resolveCustomFieldForm } from './custom-field-form.js';
export type {
  CheckedCustomFieldValue,
  CustomFieldRule,
  CustomFieldRuleSource,
  CustomFieldValueProblem,
  FormField,
  FormTopic,
  HostOption,
  HostOptions,
  ResolveCustomFieldFormInput,
  ResolvedCustomField,
} from './custom-field-form.js';
export { customFieldErrorsOf, TasukeApiError, TasukeNetworkError, toApiError } from './errors.js';
export { CUSTOMER_ATTACHMENT_RULES, customerAttachmentExtensionOf } from './customer-attachments.js';
export type { FieldProblem, TasukeApiErrorInit } from './errors.js';
export { GROUP_KEY_HEADER, PRODUCT_KEY_HEADER } from './http/client-context.js';
export type { TasukeAuth, TasukeClientOptions } from './http/client-context.js';
export { CourseDrawing, CourseDrawingVariant, TagColor, TasuCategory } from './generated/models.js';
export type * from './generated/models.js';
export { BRAND_COLOR_ROLES, DEFAULT_WIDGET_APPEARANCE, MAX_WIDGET_RADIUS, MIN_WIDGET_RADIUS, WIDGET_COLOR_ROLES, WIDGET_PALETTES, firstHighlight, resolveWidgetAppearance } from './widget-appearance.js';
export type { BrandColorRole, WidgetAppearanceLevels, WidgetColorRole, WidgetPalette } from './widget-appearance.js';
export { DEFAULT_PUBLIC_PAGES, MAX_PUBLIC_PAGE_TEXT, MAX_PUBLIC_PAGE_TITLE, PUBLIC_PAGE_TEXT_LIMITS, resolvePublicPages } from './public-pages.js';
export type { PublicPageLevels, PublicPageText } from './public-pages.js';
