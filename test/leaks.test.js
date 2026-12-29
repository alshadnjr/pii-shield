import { describe, expect, it } from 'vitest';
import { detectPii } from '../src/detectors/index.js';
import { maskRequestPayload } from '../src/mask.js';
import { createApp } from '../src/server.js';
import { chat, closeServers, listen, readJson } from './helpers.js';

/** @param {string} text */
const found = (text) => detectPii(text).map(({ type, value }) => [type, value]);

/** @param {string} content */
function maskUserText(content) {
  const result = maskRequestPayload({ model: 'm', messages: [{ role: 'user', content }] });
  return { ...result, text: result.maskedBody.messages[0].content };
}

// All data below is fake. Every row was once sent to the model unmasked.
describe('values that used to leak', () => {
  it.each([
    // Card next to other digits, or grouped in an unusual way
    ['Card 4111 1111 1111 1111 12/27', 'CREDIT_CARD', '4111 1111 1111 1111'],
    ['4111111111111111 123', 'CREDIT_CARD', '4111111111111111'],
    ['Amex 3782 822463 10005 1234', 'CREDIT_CARD', '3782 822463 10005'],
    ['2 4111 1111 1111 1111', 'CREDIT_CARD', '4111 1111 1111 1111'],
    ['4111 1111\n1111 1111', 'CREDIT_CARD', '4111 1111\n1111 1111'],
    ['4111.1111.1111.1111', 'CREDIT_CARD', '4111.1111.1111.1111'],
    ['4111  1111  1111  1111', 'CREDIT_CARD', '4111  1111  1111  1111'],
    // PAN
    ['pan abcde1234f', 'PAN', 'abcde1234f'],
    ['PAN ABCDE 1234 F', 'PAN', 'ABCDE 1234 F'],
    // Characters that come with text copied from PDF, Word, or web pages
    ['Call 98765\u00a043210', 'PHONE', '98765\u00a043210'],
    ['Call 98765\u201343210', 'PHONE', '98765\u201343210'],
    ['Call 98765\u201143210', 'PHONE', '98765\u201143210'],
    ['Call 98765\u200b43210', 'PHONE', '98765\u200b43210'],
    ['फोन ९८७६५४३२१०', 'PHONE', '९८७६५४३२१०'],
    ['4111\u00a01111\u00a01111\u00a01111', 'CREDIT_CARD', '4111\u00a01111\u00a01111\u00a01111'],
    ['2345\u20136789\u20130124', 'AADHAAR', '2345\u20136789\u20130124'],
    ['Aadhaar-234567890124', 'AADHAAR', '234567890124'],
    // Phones
    ['Phone:-9876543210', 'PHONE', '9876543210'],
    ['Ph.9876543210', 'PHONE', '9876543210'],
    ['Phone9876543210', 'PHONE', '9876543210'],
    ['user_9876543210', 'PHONE', '9876543210'],
    ['9876 543 210', 'PHONE', '9876 543 210'],
    ['98 7654 3210', 'PHONE', '98 7654 3210'],
    ['080-2345 6789', 'PHONE', '080-2345 6789'],
    ['0091 98765 43210', 'PHONE', '0091 98765 43210'],
    ['1-415-555-0199', 'PHONE', '1-415-555-0199'],
    ['{"note":"hi\\n9876543210"}', 'PHONE', '9876543210'],
    // Emails and payment ids
    ['_alice.fake@example.com_', 'EMAIL', 'alice.fake@example.com'],
    ['alice.fake@example.com_', 'EMAIL', 'alice.fake@example.com'],
    ['.alice@example.com', 'EMAIL', 'alice@example.com'],
    ['alice@example.com-bob', 'EMAIL', 'alice@example.com'],
    ['?to=alice.fake%40example.com', 'EMAIL', 'alice.fake%40example.com'],
    ['josé.fake@example.com', 'EMAIL', 'josé.fake@example.com'],
    ["sean.o'brien@example.com", 'EMAIL', "sean.o'brien@example.com"],
    ['9876543210@ybl', 'UPI_ID', '9876543210@ybl'],
    ['pay alice@okaxis.', 'UPI_ID', 'alice@okaxis'],
    // Types that did not exist before
    ['GST 22ABCDE1234F1Z5', 'GSTIN', '22ABCDE1234F1Z5'],
    ['IFSC HDFC0001234', 'IFSC', 'HDFC0001234'],
    ['a/c no 123456789012', 'BANK_ACCOUNT', '123456789012'],
    ['passport A1234567', 'PASSPORT', 'A1234567'],
    ['voter id ABC1234567', 'VOTER_ID', 'ABC1234567'],
    ['DL KA01 2019 1234567', 'DRIVING_LICENCE', 'KA01 2019 1234567'],
    ['DOB: 12/05/1990', 'DATE_OF_BIRTH', '12/05/1990'],
    ['born on 5 May 1990', 'DATE_OF_BIRTH', '5 May 1990'],
    ['ABHA 91-1234-5678-9012', 'ABHA_NUMBER', '91-1234-5678-9012'],
    ['health id 91123456789012', 'ABHA_NUMBER', '91123456789012'],
    ['riya.k@abdm', 'ABHA_ADDRESS', 'riya.k@abdm'],
    ['SSN 123-45-6789', 'SSN', '123-45-6789'],
    ['from 203.0.113.9', 'IP_ADDRESS', '203.0.113.9'],
    ['key sk-test-abc12345', 'SECRET', 'sk-test-abc12345'],
    ['password: hunter22', 'SECRET', 'hunter22'],
    ['cvv 123', 'SECRET', '123'],
  ])('%j', (text, type, value) => {
    expect(found(text)).toEqual([[type, value]]);
  });

  it('finds neighbours one by one', () => {
    expect(found('+91 98765 43210 4111 1111 1111 1111 9876543211')).toEqual([
      ['PHONE', '+91 98765 43210'],
      ['CREDIT_CARD', '4111 1111 1111 1111'],
      ['PHONE', '9876543211'],
    ]);
  });
});

describe('text that must stay as it is', () => {
  it.each([
    'Order 9876543210',
    'tracking no: 234567890124',
    'on 2026-12-16 at 10:30, port 4100',
    '2026-12-28T10:20:30Z',
    'version 1.2.3.4',
    'total 9876543210.5',
    'sha a9876543210f',
    'zip codes 65432\n12345',
    'Hello 1234 a',
    'password: string',
    'password is incorrect',
    'npm i react@latest',
    'http://127.0.0.1:3000',
  ])('%j', (text) => {
    expect(found(text)).toEqual([]);
  });
});

it('scans a full 1 MB request of digit groups without freezing', () => {
  const started = performance.now();
  detectPii('1 '.repeat(500_000));
  expect(performance.now() - started).toBeLessThan(5000);
});

it('sends no ABHA value to the model server and restores both in the reply', async () => {
  /** @type {string[]} */
  const received = [];
  const upstreamUrl = await listen(async (req, res) => {
    received.push(JSON.stringify(await readJson(req)));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({ choices: [{ message: { content: '[ABHA_NUMBER_1] and [ABHA ADDRESS 1]' } }] })
    );
  });
  try {
    const res = await chat(await listen(createApp({ upstreamUrl })), {
      messages: [{ role: 'user', content: 'ABHA 91-1234-5678-9012, riya.k@abdm, 91123456789012 ABHA' }],
    });
    expect(received[0]).toContain('ABHA [ABHA_NUMBER_1], [ABHA_ADDRESS_1]');
    expect(received[0]).not.toMatch(/1234-5678|riya/);
    expect((await res.json()).choices[0].message.content).toBe('91-1234-5678-9012 and riya.k@abdm');
  } finally {
    await closeServers();
  }
});

describe('masking and restoring', () => {
  it('gives one value one placeholder, however it is written', () => {
    const { text } = maskUserText(
      '+91 98765 43210, 9876543210, 098765-43210; Alice@Example.com, alice@example.com'
    );
    expect(text).toBe('[PHONE_1], [PHONE_1], [PHONE_1]; [EMAIL_1], [EMAIL_1]');
  });

  it('restores placeholders that the model changed a little', () => {
    const { restoreText } = maskUserText('alice@example.com 4111 1111 1111 1111');
    for (const form of ['[EMAIL_1]', 'EMAIL_1', '[email_1]', '[EMAIL 1]', '[EMAIL-1]', '\\[EMAIL\\_1\\]', 'EMAIL\\_1']) {
      expect(restoreText(`| ${form} |`)).toBe('| alice@example.com |');
    }
    expect(restoreText('[Credit Card 1]')).toBe('4111 1111 1111 1111');
    expect(restoreText('email_1, MY_EMAIL_1, EMAIL_10, [EMAIL_2]')).toBe(
      'email_1, MY_EMAIL_1, EMAIL_10, [EMAIL_2]'
    );
  });

  it('never reuses a placeholder form that the user typed', () => {
    const { text, restoreText } = maskUserText('Column EMAIL_1 holds alice@example.com');
    expect(text).toBe('Column EMAIL_1 holds [EMAIL_2]');
    expect(restoreText('EMAIL_1 is [EMAIL_2]')).toBe('EMAIL_1 is alice@example.com');
  });

  it('keeps a JSON reply valid when the value holds a line break', () => {
    const { restoreText } = maskUserText('4111 1111\n1111 1111');
    expect(JSON.parse(restoreText('{"card":"[CREDIT_CARD_1]"}'))).toEqual({
      card: '4111 1111\n1111 1111',
    });
  });

  it('finds a value split over two text parts', () => {
    /** @param {string[]} texts */
    const maskTexts = (texts) =>
      maskRequestPayload({
        model: 'm',
        messages: [{ role: 'user', content: texts.map((text) => ({ type: 'text', text })) }],
      }).maskedBody.messages[0].content.map((/** @type {{ text: string }} */ part) => part.text);

    expect(maskTexts(['Call 98765', '43210 now'])).toEqual(['Call [PHONE_1]', ' now']);
    expect(maskTexts(['Call +91 98765', ' 43210 now'])).toEqual(['Call [PHONE_1]', ' now']);
    expect(maskTexts(['4111 1111 ', '1111', ' 1111 ok'])).toEqual(['[CREDIT_CARD_1]', ' ok']);
    expect(maskTexts(['alice@example.com', 'Thanks'])).toEqual(['[EMAIL_1]', 'Thanks']);
  });

  it('explains placeholders to the model only when something was masked', () => {
    /** @param {Array<Record<string, any>>} messages */
    const send = (messages) =>
      maskRequestPayload({ model: 'm', messages }, { explainPlaceholders: true }).maskedBody.messages;

    expect(send([{ role: 'user', content: 'hello' }])).toHaveLength(1);
    expect(send([{ role: 'user', content: 'alice@example.com' }])[0]).toEqual({
      role: 'system',
      content: expect.stringContaining('[EMAIL_1]'),
    });
    const merged = send([
      { role: 'system', content: 'Be short.' },
      { role: 'user', content: 'alice@example.com' },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].content).toMatch(/^Be short\.\n\n.*\[EMAIL_1\]/);
  });

  it('forwards JSON settings with masked text and names the fields it dropped', () => {
    const { maskedBody, droppedFields } = maskRequestPayload({
      model: 'm',
      messages: [
        { role: 'assistant', content: null },
        { role: 'user', content: 'hi' },
      ],
      reasoning_effort: 'low',
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'x', schema: { type: 'object', description: 'for bob@example.com' } },
      },
      logprobs: true,
      'alice@example.com': 1,
    });
    expect(maskedBody.messages[0].content).toBeNull();
    expect(maskedBody.reasoning_effort).toBe('low');
    expect(maskedBody.response_format.json_schema.schema.description).toBe('for [EMAIL_1]');
    expect(droppedFields).toEqual(['logprobs', 'other']);
  });

  it('refuses private data in the model field', () => {
    expect(() =>
      maskRequestPayload({ model: 'alice@example.com', messages: [{ role: 'user', content: 'hi' }] })
    ).toThrow('Invalid "model" field');
  });
});
