"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PersistenceTestService = void 0;
const node_crypto_1 = __importDefault(require("node:crypto"));
class PersistenceTestService {
    dbConnection;
    constructor(dbConnection) {
        this.dbConnection = dbConnection;
    }
    recordTestValue(value) {
        const db = this.dbConnection.rawDb;
        const record = {
            id: node_crypto_1.default.randomUUID(),
            test_value: value,
            created_at: new Date().toISOString()
        };
        db.prepare('INSERT INTO persistence_test (id, test_value, created_at) VALUES (?, ?, ?)').run(record.id, record.test_value, record.created_at);
        return record;
    }
    getAllTestValues() {
        const db = this.dbConnection.rawDb;
        return db.prepare('SELECT id, test_value, created_at FROM persistence_test ORDER BY created_at DESC').all();
    }
}
exports.PersistenceTestService = PersistenceTestService;
//# sourceMappingURL=persistence-test.service.js.map