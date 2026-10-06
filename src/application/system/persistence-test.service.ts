import { DatabaseConnection } from '../../infrastructure/database/connection.js';
import crypto from 'node:crypto';

export interface PersistenceRecord {
  id: string;
  test_value: string;
  created_at: string;
}

export class PersistenceTestService {
  private readonly dbConnection: DatabaseConnection;

  constructor(dbConnection: DatabaseConnection) {
    this.dbConnection = dbConnection;
  }

  public recordTestValue(value: string): PersistenceRecord {
    const db = this.dbConnection.rawDb;
    const record: PersistenceRecord = {
      id: crypto.randomUUID(),
      test_value: value,
      created_at: new Date().toISOString()
    };

    db.prepare(
      'INSERT INTO persistence_test (id, test_value, created_at) VALUES (?, ?, ?)'
    ).run(record.id, record.test_value, record.created_at);

    return record;
  }

  public getAllTestValues(): PersistenceRecord[] {
    const db = this.dbConnection.rawDb;
    return db.prepare(
      'SELECT id, test_value, created_at FROM persistence_test ORDER BY created_at DESC'
    ).all() as PersistenceRecord[];
  }
}
