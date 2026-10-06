import { FiscalAuthorityType } from '../../domain/fiscal/index.js';
import { FiscalAdapter } from './fiscal-adapter.interface.js';
import { MockFiscalAdapter } from './mock-fiscal.adapter.js';
import { EtaReceiptAdapter } from './eta-receipt.adapter.js';
import { ZatcaReceiptAdapter } from './zatca-receipt.adapter.js';

export class FiscalAdapterFactory {
  private static instanceMap: Map<FiscalAuthorityType, FiscalAdapter> = new Map();

  static getAdapter(authorityType: FiscalAuthorityType): FiscalAdapter {
    let adapter = this.instanceMap.get(authorityType);
    if (!adapter) {
      switch (authorityType) {
        case 'ETA':
          adapter = new EtaReceiptAdapter();
          break;
        case 'ZATCA':
          adapter = new ZatcaReceiptAdapter();
          break;
        case 'MOCK':
        default:
          adapter = new MockFiscalAdapter();
          break;
      }
      this.instanceMap.set(authorityType, adapter);
    }
    return adapter;
  }

  static setMockAdapter(mock: MockFiscalAdapter): void {
    this.instanceMap.set('MOCK', mock);
  }

  static clear(): void {
    this.instanceMap.clear();
  }
}

export * from './fiscal-adapter.interface.js';
export * from './mock-fiscal.adapter.js';
export * from './eta-receipt.adapter.js';
export * from './zatca-receipt.adapter.js';
