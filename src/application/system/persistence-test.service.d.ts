import { DatabaseConnection } from '../../infrastructure/database/connection.js';
export interface PersistenceRecord {
    id: string;
    test_value: string;
    created_at: string;
}
export declare class PersistenceTestService {
    private readonly dbConnection;
    constructor(dbConnection: DatabaseConnection);
    recordTestValue(value: string): PersistenceRecord;
    getAllTestValues(): PersistenceRecord[];
}
//# sourceMappingURL=persistence-test.service.d.ts.map