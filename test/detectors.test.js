import { describe, expect, it } from 'vitest';
import {
  detectAadhaars,
  detectAbhaAddresses,
  detectAbhaNumbers,
  detectCreditCards,
  detectEmails,
  detectPans,
  detectPhones,
  detectPii,
} from '../src/detectors/index.js';

// Helper for generating valid synthetic 12-digit Verhoeff Aadhaar test strings
const D_TABLE = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P_TABLE = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/**
 * @param {string} first11
 * @returns {string}
 */
function makeVerhoeffAadhaar(first11) {
  let c = 0;
  for (let i = 0; i < first11.length; i += 1) {
    const digit = Number(first11[first11.length - 1 - i]);
    c = D_TABLE[c][P_TABLE[(i + 1) % 8][digit]];
  }
  return `${first11}${INV[c]}`;
}

describe('Email detector', () => {
  it('detects standard and plus-tagged emails while ignoring sentence punctuation', () => {
    const text = 'Contact alice.tester+billing@sub.example.co.in or bob99@example.com.';
    const res = detectEmails(text);
    expect(res.map((m) => m.value)).toEqual([
      'alice.tester+billing@sub.example.co.in',
      'bob99@example.com',
    ]);
  });

  it('does not match malformed emails or mentions', () => {
    expect(detectEmails('hello @alice or missing@domain or user@.com')).toEqual([]);
  });
});

describe('Phone detector (India and international)', () => {
  it('detects plain, spaced, and hyphenated India numbers', () => {
    const text = 'India: 9876543210, 98765 43210, 98765-43210, +91 98765 43210, +91-9876543210, 09876543210';
    const res = detectPhones(text);
    expect(res.map((m) => m.value)).toEqual([
      '9876543210',
      '98765 43210',
      '98765-43210',
      '+91 98765 43210',
      '+91-9876543210',
      '09876543210',
    ]);
  });

  it('detects international formatted phone numbers', () => {
    const text = 'Call +1 (415) 555-0199, +44 20 7946 0958, or (212) 555-0144.';
    const res = detectPhones(text);
    expect(res.map((m) => m.value)).toEqual([
      '+1 (415) 555-0199',
      '+44 20 7946 0958',
      '(212) 555-0144',
    ]);
  });

  it('ignores ISO dates, ports, and short numbers', () => {
    const text = 'Date 2026-12-16, port 4100, order 1234567, version 1.2.3456.';
    expect(detectPhones(text)).toEqual([]);
  });
});

describe('Aadhaar detector (Verhoeff checksum)', () => {
  const valid12 = makeVerhoeffAadhaar('23456789012');
  const spaced = `${valid12.slice(0, 4)} ${valid12.slice(4, 8)} ${valid12.slice(8, 12)}`;
  const hyphenated = `${valid12.slice(0, 4)}-${valid12.slice(4, 8)}-${valid12.slice(8, 12)}`;
  const lastDigit = Number(valid12[11]);
  const badCheck = `${valid12.slice(0, 11)}${(lastDigit + 1) % 10}`;

  it('detects plain, spaced, and hyphenated Aadhaar numbers passing Verhoeff check', () => {
    const text = `IDs: ${valid12}, ${spaced}, and ${hyphenated}.`;
    const res = detectAadhaars(text);
    expect(res.map((m) => m.value)).toEqual([valid12, spaced, hyphenated]);
  });

  it('rejects 12-digit numbers failing Verhoeff or starting with 0/1', () => {
    const startsWithOne = makeVerhoeffAadhaar('12345678901');
    const text = `Bad: ${badCheck}, prefixOne: ${startsWithOne}, zeros: 0000 0000 0000`;
    expect(detectAadhaars(text)).toEqual([]);
  });
});

describe('ABHA detectors (Indian health account)', () => {
  /** @param {string} text */
  const types = (text) => detectPii(text).map(({ type, value }) => [type, value]);

  it.each([
    ['ABHA 91123456789012', '91123456789012'],
    ['ABHA number: 91 1234 5678 9012', '91 1234 5678 9012'],
    ['abha_no=91-1234-5678-9012', '91-1234-5678-9012'],
    ['Health ID (ABHA): 91123456789012', '91123456789012'],
    ['health account number is 9112 3456 7890 12', '9112 3456 7890 12'],
    ['Patient 91-1234-5678-9012 came in', '91-1234-5678-9012'],
    ['ABHA 91\u00a01234\u00a05678\u00a09012', '91\u00a01234\u00a05678\u00a09012'],
    ['ABHA 9112\u200b3456789012', '9112\u200b3456789012'],
    ['ABHA \u096f\u0967-\u0967\u0968\u0969\u096a-\u096b\u096c\u096d\u096e-\u096f\u0966\u0967\u0968', '\u096f\u0967-\u0967\u0968\u0969\u096a-\u096b\u096c\u096d\u096e-\u096f\u0966\u0967\u0968'],
  ])('finds the number in %j', (text, value) => {
    expect(types(text)).toEqual([['ABHA_NUMBER', value]]);
  });

  it('wins over the card checksum, which some 14-digit numbers pass', () => {
    expect(detectCreditCards('ABHA 91123456789015')).toHaveLength(1);
    expect(types('ABHA 91123456789015')).toEqual([['ABHA_NUMBER', '91123456789015']]);
  });

  it.each([
    'ref 91123456789012',
    'at 20261230104207',
    'order no 91-1234-5678-9012',
    'tracking: 91 1234 5678 9012',
    'ABHA order 91123456789012',
    'code 91-1234-5678-9012-3456',
  ])('leaves %j to the other detectors', (text) => {
    expect(detectAbhaNumbers(text)).toEqual([]);
  });

  it('finds addresses, also ones that look like a UPI id', () => {
    for (const value of ['riya.k@abdm', '12345678901234@sbx', 'riya_k@ndhm', '9876543210@abdm', 'Riya.K@ABDM']) {
      expect(types(`Send to ${value}.`)).toEqual([['ABHA_ADDRESS', value]]);
      expect(types(`UPI or ABHA: ${value}`)).toEqual([['ABHA_ADDRESS', value]]);
    }
  });

  it('leaves real email and UPI addresses alone', () => {
    expect(detectAbhaAddresses('help@abdm.gov.in riya@okaxis @abdm riya@abdmx')).toEqual([]);
    expect(types('help@abdm.gov.in riya@okaxis')).toEqual([
      ['EMAIL', 'help@abdm.gov.in'],
      ['UPI_ID', 'riya@okaxis'],
    ]);
  });
});

describe('PAN detector', () => {
  it('detects fake PAN numbers in any letter case and ignores random codes', () => {
    const text = 'PAN: ABCDE1234F; fake ref abcd1234ef; lowercase abcde1234f; too long ABCDE12345F.';
    const res = detectPans(text);
    expect(res.map((m) => m.value)).toEqual(['ABCDE1234F', 'abcde1234f']);
  });
});

describe('Credit card detector (Luhn checksum)', () => {
  it('detects plain, spaced, and hyphenated cards passing Luhn check', () => {
    const text = 'Cards: 4111111111111111, 4111 1111 1111 1111, 4532-0151-1283-0366, and Amex 3782 822463 10005.';
    const res = detectCreditCards(text);
    expect(res.map((m) => m.value)).toEqual([
      '4111111111111111',
      '4111 1111 1111 1111',
      '4532-0151-1283-0366',
      '3782 822463 10005',
    ]);
  });

  it('rejects Luhn-invalid numbers and decimal numbers', () => {
    const text = 'Invalid: 4111 1111 1111 1112, zeros: 0000 0000 0000 0000, float: 4111111111111111.5';
    expect(detectCreditCards(text)).toEqual([]);
  });
});

describe('Combined PII overlap resolution (detectPii)', () => {
  it('prioritizes email over contained phone digits so domain is never left behind', () => {
    const text = 'Email 9876543210@example.com for support.';
    const res = detectPii(text);
    expect(res).toEqual([
      {
        type: 'EMAIL',
        value: '9876543210@example.com',
        start: 6,
        end: 28,
      },
    ]);
  });

  it('resolves spaced card and Aadhaar spans ahead of shorter phone overlaps', () => {
    const aadhaarDigits = makeVerhoeffAadhaar('23456789012');
    const spacedAadhaar = `${aadhaarDigits.slice(0, 4)} ${aadhaarDigits.slice(4, 8)} ${aadhaarDigits.slice(8, 12)}`;
    const text = `Card 4111-1111-1111-1111, Aadhaar ${spacedAadhaar}, PAN ABCDE1234F, Phone +91 98765 43210.`;
    const res = detectPii(text);
    expect(res.map((m) => [m.type, m.value])).toEqual([
      ['CREDIT_CARD', '4111-1111-1111-1111'],
      ['AADHAAR', spacedAadhaar],
      ['PAN', 'ABCDE1234F'],
      ['PHONE', '+91 98765 43210'],
    ]);
  });
});
