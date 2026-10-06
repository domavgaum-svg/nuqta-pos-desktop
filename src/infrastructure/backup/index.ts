import { DatabaseConnection } from '../database/connection.js';

export class BackupService {
  private readonly dbConnection: DatabaseConnection;

  constructor(dbConnection: DatabaseConnection) {
    this.dbConnection = dbConnection;
  }

  public async createBackup(destinationPath: string): Promise<void> {
    await this.dbConnection.backup(destinationPath);
  }
}
