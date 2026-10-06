import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export class LoopbackAuthenticator {
  private readonly loopbackSecret: string;

  constructor(loopbackSecret: string) {
    this.loopbackSecret = loopbackSecret;
  }

  public validateSecret(providedSecret?: string): boolean {
    if (!providedSecret) {
      throw new AppError(
        'Missing loopback authorization secret',
        ErrorCodes.INVALID_LOOPBACK_SECRET,
        401
      );
    }

    if (providedSecret !== this.loopbackSecret) {
      throw new AppError(
        'Invalid loopback authorization secret',
        ErrorCodes.INVALID_LOOPBACK_SECRET,
        403
      );
    }

    return true;
  }
}
