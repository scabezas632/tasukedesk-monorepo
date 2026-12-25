import { S3ServiceException } from '@aws-sdk/client-s3';

export const isForbidden = (error: unknown): error is S3ServiceException => error instanceof S3ServiceException && error.$metadata.httpStatusCode === 403;

/** A missing object: 404, or 403 for a role without `s3:ListBucket` (SP-10), as for the attachments and the logos. */
export const isMissingOrHidden = (error: unknown): boolean =>
  error instanceof S3ServiceException && (error.name === 'NoSuchKey' || error.name === 'NotFound' || error.$metadata.httpStatusCode === 404 || isForbidden(error));
