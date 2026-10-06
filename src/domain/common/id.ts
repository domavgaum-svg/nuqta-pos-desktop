import crypto from 'node:crypto';

export type EntityId = string;

export function generateId(): EntityId {
  return crypto.randomUUID();
}

export const generateUuid = generateId;
