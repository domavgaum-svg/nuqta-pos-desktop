import { describe, it, expect } from 'vitest';
import {
  WeightedBarcodeParser,
  WeightedBarcodeFormat
} from '../../src/domain/grocery/weighted-barcode-parser.js';

describe('WeightedBarcodeParser (Unit Tests)', () => {
  const defaultFormats: WeightedBarcodeFormat[] = [
    {
      id: 'fmt_weight_21',
      prefix: '21',
      barcodeLength: 13,
      itemCodeStart: 2,
      itemCodeLength: 5,
      valueStart: 7,
      valueLength: 5,
      valueType: 'WEIGHT',
      valueScale: 3
    },
    {
      id: 'fmt_price_22',
      prefix: '22',
      barcodeLength: 13,
      itemCodeStart: 2,
      itemCodeLength: 5,
      valueStart: 7,
      valueLength: 5,
      valueType: 'PRICE',
      valueScale: 2
    },
    {
      id: 'fmt_weight_23',
      prefix: '23',
      barcodeLength: 13,
      itemCodeStart: 2,
      itemCodeLength: 5,
      valueStart: 7,
      valueLength: 5,
      valueType: 'WEIGHT',
      valueScale: 3
    }
  ];

  const parser = new WeightedBarcodeParser(defaultFormats);

  it('correctly parses an EAN-13 weight-embedded barcode (prefix 21)', () => {
    // 21 + 12345 (item) + 00250 (250 grams) + 3 (checksum) = 13 digits
    const barcode = '2112345002503';
    const result = parser.parse(barcode);

    expect(result.isWeighted).toBe(true);
    if (result.isWeighted) {
      expect(result.format.id).toBe('fmt_weight_21');
      expect(result.itemCode).toBe('12345');
      expect(result.rawValue).toBe(250);
      expect(result.weightGrams).toBe(250);
      expect(result.priceMinor).toBeUndefined();
    }
  });

  it('correctly parses an EAN-13 price-embedded barcode (prefix 22)', () => {
    // 22 + 99881 (item) + 04500 (45.00 EGP = 4500 piastres) + 9 (checksum) = 13 digits
    const barcode = '2299881045009';
    const result = parser.parse(barcode);

    expect(result.isWeighted).toBe(true);
    if (result.isWeighted) {
      expect(result.format.id).toBe('fmt_price_22');
      expect(result.itemCode).toBe('99881');
      expect(result.rawValue).toBe(4500);
      expect(result.priceMinor).toBe(4500);
      expect(result.weightGrams).toBeUndefined();
    }
  });

  it('correctly parses alternative weight prefix (prefix 23)', () => {
    // 23 + 00102 + 01500 (1500 grams / 1.5 kg) + 4
    const barcode = '2300102015004';
    const result = parser.parse(barcode);

    expect(result.isWeighted).toBe(true);
    if (result.isWeighted) {
      expect(result.format.id).toBe('fmt_weight_23');
      expect(result.itemCode).toBe('00102');
      expect(result.rawValue).toBe(1500);
      expect(result.weightGrams).toBe(1500);
    }
  });

  it('returns isWeighted: false for standard consumer barcodes (non-weighted prefixes)', () => {
    // Standard Egyptian EAN-13 starting with 622
    const barcode = '6223000123456';
    const result = parser.parse(barcode);

    expect(result.isWeighted).toBe(false);
  });

  it('returns isWeighted: false when length does not match barcodeLength', () => {
    // Prefix matches 21, but length is 12 instead of 13
    const resultShort = parser.parse('211234500250');
    expect(resultShort.isWeighted).toBe(false);

    // 14 digits
    const resultLong = parser.parse('21123450025039');
    expect(resultLong.isWeighted).toBe(false);
  });

  it('returns isWeighted: false for barcodes with non-numeric value characters', () => {
    const result = parser.parse('211234500A503');
    expect(result.isWeighted).toBe(false);
  });

  it('handles custom formats with different lengths and offsets', () => {
    const customParser = new WeightedBarcodeParser([
      {
        id: 'fmt_custom_short',
        prefix: '99',
        barcodeLength: 10,
        itemCodeStart: 2,
        itemCodeLength: 4,
        valueStart: 6,
        valueLength: 4,
        valueType: 'WEIGHT',
        valueScale: 2
      }
    ]);

    // 99 + 5555 + 0850 = 10 chars
    const result = customParser.parse('9955550850');
    expect(result.isWeighted).toBe(true);
    if (result.isWeighted) {
      expect(result.itemCode).toBe('5555');
      expect(result.rawValue).toBe(850);
      expect(result.weightGrams).toBe(850);
    }
  });

  it('returns isWeighted: false when parser is empty or given whitespace', () => {
    const emptyParser = new WeightedBarcodeParser([]);
    expect(emptyParser.parse('2112345002503').isWeighted).toBe(false);
    expect(parser.parse('').isWeighted).toBe(false);
    expect(parser.parse('   ').isWeighted).toBe(false);
  });
});
