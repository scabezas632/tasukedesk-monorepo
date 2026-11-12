import { finished } from 'node:stream/promises';
import { mongo } from 'mongoose';
import type { Connection } from 'mongoose';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import { WIDGET_LOGO_CONTENT_TYPE } from '../../application/ports/widget-logos.js';
import type { WidgetLogoImage, WidgetLogoStore } from '../../application/ports/widget-logos.js';
import { isStoredWidgetLogoRef, newWidgetLogoRef } from './widget-logo-ref.js';

/** The GridFS bucket of the widget logos (ADR-0107 §21): `widget_logos.files` and `widget_logos.chunks` in each organization's database. */
export const WIDGET_LOGOS_BUCKET = 'widget_logos';

type Bucket = InstanceType<typeof mongo.GridFSBucket>;

/**
 * The widget logos in GridFS (ADR-0107 §21), in the database where the organization lives, in a bucket of their own (never the attachments' one, nor their
 * retention). One file per logo, named by its reference (a hash and an id, never the uploaded name), with the organization and the type in its metadata; every read
 * and delete filters on the organization too, as the tenant chokepoint does for the collections (GridFS needs the raw database: a listed exception).
 */
export class GridFsWidgetLogoStore implements WidgetLogoStore {
  constructor(private readonly models: TenantModels) {}

  async put(tenantId: TenantId, logo: WidgetLogoImage): Promise<WidgetLogoRef> {
    const ref = newWidgetLogoRef(logo.bytes);
    const bucket = await this.bucketOf(tenantId);
    const upload = bucket.openUploadStream(ref, { metadata: { tenantId: toBinary(tenantId), contentType: logo.contentType } });
    try {
      upload.end(Buffer.from(logo.bytes));
      await finished(upload);
    } catch (error) {
      await upload.abort().catch(() => undefined);
      throw error;
    }
    return ref;
  }

  async open(tenantId: TenantId, ref: WidgetLogoRef): Promise<Option<WidgetLogoImage>> {
    if (!isStoredWidgetLogoRef(ref)) return None;
    const bucket = await this.bucketOf(tenantId);
    const file = await bucket.find(filterOf(tenantId, ref)).limit(1).next();
    if (file === null) return None;
    if ((file.metadata as { contentType?: unknown } | undefined)?.contentType !== WIDGET_LOGO_CONTENT_TYPE) throw new Error('A widget logo has an unexpected type');
    const parts: Buffer[] = [];
    for await (const part of bucket.openDownloadStream(file._id)) parts.push(part as Buffer);
    return Some({ bytes: new Uint8Array(Buffer.concat(parts)), contentType: WIDGET_LOGO_CONTENT_TYPE });
  }

  async delete(tenantId: TenantId, ref: WidgetLogoRef): Promise<void> {
    if (!isStoredWidgetLogoRef(ref)) return;
    const bucket = await this.bucketOf(tenantId);
    for (const file of await bucket.find(filterOf(tenantId, ref)).toArray()) {
      try {
        await bucket.delete(file._id);
      } catch (error) {
        // A file deleted meanwhile is what was asked.
        if (!(error instanceof mongo.MongoRuntimeError && /FileNotFound|File not found/i.test(error.message))) throw error;
      }
    }
  }

  private async bucketOf(tenantId: TenantId): Promise<Bucket> {
    return bucketIn(await this.models.connectionAt(await this.models.locationOf(tenantId)));
  }
}

const filterOf = (tenantId: TenantId, ref: WidgetLogoRef): Record<string, unknown> => ({ filename: ref, 'metadata.tenantId': toBinary(tenantId) });

function bucketIn(connection: Connection): Bucket {
  const db = connection.db;
  if (db === undefined) throw new Error('MongoDB is not connected');
  return new mongo.GridFSBucket(db, { bucketName: WIDGET_LOGOS_BUCKET });
}
