import { describe, it, expect } from 'vitest';
import { AppError } from '../../src/core/errors/app-error.js';
import { ErrorCodes } from '../../src/core/errors/codes.js';

describe('Core: Error Codes and AppError', () => {
  it('formats AppError to standard JSON contract', () => {
    const error = new AppError('Database disk full', ErrorCodes.DATABASE_INITIALIZATION_FAILED, 500, { disk: 'C:' });
    const json = error.toJSON();

    expect(json).toEqual({
      error: {
        code: ErrorCodes.DATABASE_INITIALIZATION_FAILED,
        message: 'Database disk full',
        details: { disk: 'C:' }
      }
    });
    expect(error.statusCode).toBe(500);
  });
});
