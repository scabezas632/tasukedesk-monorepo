import type { Attachment, CustomField, CustomFieldFile } from '@tasuke/sdk';
import { isDownloadable, isExpired } from './attachments';

/**
 * ADR-0143 §2, §4, §8: the files of a `FILE` custom field on a ticket. The agent view names them (`files` of the value, the files of the messages and `fieldAttachments`); the panel
 * only offers, as a hint, the customer's files that fit the field: the API decides again on save.
 */
export type FileCategory = 'IMAGE' | 'PDF' | 'DOCUMENT' | 'SPREADSHEET' | 'PRESENTATION' | 'VIDEO' | 'OTHER';

const CATEGORY_OF: Readonly<Record<string, FileCategory>> = {
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCUMENT',
  'application/vnd.oasis.opendocument.text': 'DOCUMENT',
  'text/plain': 'DOCUMENT',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'SPREADSHEET',
  'application/vnd.ms-excel': 'SPREADSHEET',
  'application/vnd.oasis.opendocument.spreadsheet': 'SPREADSHEET',
  'text/csv': 'SPREADSHEET',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PRESENTATION',
  'application/vnd.oasis.opendocument.presentation': 'PRESENTATION',
  'video/webm': 'VIDEO',
  'video/mp4': 'VIDEO',
};

/** The category of a file by its content type, as the API groups the types of ADR-0049 §3 (any image type is an image, whatever is not listed is `OTHER`). */
export const categoryOfContentType = (contentType: string): FileCategory => (contentType.startsWith('image/') ? 'IMAGE' : (CATEGORY_OF[contentType] ?? 'OTHER'));

/** Whether a file fits the categories a field accepts (none: any type). */
export const fitsCategories = (contentType: string, accepts: readonly string[]): boolean => accepts.length === 0 || accepts.includes(categoryOfContentType(contentType));

export const isFileField = (field: Pick<CustomField, 'type'> | undefined): boolean => field?.type === 'FILE';

interface ViewMessage {
  readonly visibility: 'PUBLIC' | 'INTERNAL';
  readonly author: { readonly type: string };
  readonly writtenByAgentId?: string | undefined;
  readonly attachments: readonly Attachment[];
}

/**
 * The files an agent may put in a field (§8): those of the PUBLIC messages the customer wrote, never derived, expired, blocked or still being copied, and in no field.
 * Whether the API accepts each one is its own decision.
 */
export function conversationFiles(messages: readonly ViewMessage[]): Attachment[] {
  return messages
    // A message an agent wrote for the customer (`writtenByAgentId`) is the agent's own upload, never a candidate.
    .filter((message) => message.visibility === 'PUBLIC' && message.author.type === 'CONTACT' && message.writtenByAgentId === undefined)
    .flatMap((message) => message.attachments)
    .filter((file) => file.derived !== true && !isExpired(file) && isDownloadable(file) && file.customFieldId === undefined);
}

/** The candidates that fit the field's categories, without the ones already chosen in a field. */
export const pickableFiles = (candidates: readonly Attachment[], field: Pick<CustomField, 'accepts'>, taken: ReadonlySet<string>): Attachment[] =>
  candidates.filter((file) => !taken.has(file.id) && fitsCategories(file.contentType, field.accepts ?? []));

/** Every file the agent view lists, by id: those of the messages and the ticket's files that are in no message. */
export function knownAttachments(view: { readonly messages: readonly { readonly attachments: readonly Attachment[] }[]; readonly fieldAttachments?: readonly Attachment[] | undefined }): Map<string, Attachment> {
  const known = new Map<string, Attachment>();
  for (const file of [...view.messages.flatMap((message) => message.attachments), ...(view.fieldAttachments ?? [])]) known.set(file.id, file);
  return known;
}

/** The files of a field as the attachment list shows them: the row of the agent view when it has it, else one built from what the field says (an expired file keeps no name). */
export const fieldFilesAsAttachments = (files: readonly CustomFieldFile[], known: ReadonlyMap<string, Attachment>): Attachment[] =>
  files.map(
    (file) =>
      known.get(file.id) ?? {
        id: file.id,
        filename: file.filename,
        contentType: file.contentType,
        size: file.size,
        scanStatus: 'NOT_SCANNED',
        expiredAt: file.expired ? new Date(0).toISOString() : null,
        ...(file.copying === true ? { copying: true as const } : {}),
      },
  );

/** «1 archivo», «N archivos». */
export const fileCountText = (count: number, t: (key: string, params?: Record<string, string>) => string): string =>
  count === 1 ? t('tickets.customFields.filesOne') : t('tickets.customFields.filesMany', { count: String(count) });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a stored value is a non-empty list of attachment ids (all UUIDs): what a FILE value looks like when the catalog cannot say so. */
export const isAttachmentIds = (data: unknown): data is readonly string[] => Array.isArray(data) && data.length > 0 && data.every((item) => typeof item === 'string' && UUID.test(item));
