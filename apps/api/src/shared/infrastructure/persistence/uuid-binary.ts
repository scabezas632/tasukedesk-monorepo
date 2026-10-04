import { mongo } from 'mongoose';

/**
 * Ids are UUIDv7 and are stored as BSON UUID (binary subtype 4), never as strings (ADR-0018). The domain,
 * the API and events use canonical lowercase text; only persistence converts. `lean()` skips Mongoose
 * getters and returns the raw driver value, so the conversion is explicit in the mappers.
 *
 * The driver types come through Mongoose so the app never depends on a second copy of the driver.
 */
export type Binary = InstanceType<typeof mongo.Binary>;

export const toBinary = (id: string): Binary => new mongo.UUID(id); // UUID extends Binary (subtype 4); throws on bad text
export const fromBinary = <T extends string = string>(value: Binary): T => value.toUUID().toHexString(true) as T;
