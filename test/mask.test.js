import { describe, expect, it } from 'vitest';
import { MaskError, maskRequestPayload, restoreText } from '../src/mask.js';

describe('maskRequestPayload & restoreResponse', () => {
  it('reuses placeholders for identical values and restores round-trip responses cleanly', () => {
    const req = {
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: 'Help alice@example.com with PAN ABCDE1234F.' },
        { role: 'user', content: 'Repeat: alice@example.com and +91 98765 43210.' },
      ],
    };

    const { maskedBody, restoreResponse, countsByType, totalMasked } = maskRequestPayload(req);

    expect(maskedBody.messages[0].content).toBe('Help [EMAIL_1] with PAN [PAN_1].');
    expect(maskedBody.messages[1].content).toBe('Repeat: [EMAIL_1] and [PHONE_1].');
    expect(countsByType).toEqual({
      EMAIL: 2,
      PHONE: 1,
      AADHAAR: 0,
      PAN: 1,
      CREDIT_CARD: 0,
    });
    expect(totalMasked).toBe(4);

    const upstreamResp = {
      id: 'chatcmpl-1',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: 'Confirmed [EMAIL_1], PAN [PAN_1], phone [PHONE_1].',
          },
        },
      ],
    };

    const restored = restoreResponse(upstreamResp);
    expect(restored.choices[0].message.content).toBe(
      'Confirmed alice@example.com, PAN ABCDE1234F, phone +91 98765 43210.'
    );
    // Does not mutate upstreamResp either
    expect(upstreamResp.choices[0].message.content).toContain('[EMAIL_1]');
  });

  it('keeps mappings isolated per request with zero shared global state', () => {
    const first = maskRequestPayload({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Email first@example.com' }],
    });
    const second = maskRequestPayload({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Email second@example.com' }],
    });

    expect(first.maskedBody.messages[0].content).toBe('Email [EMAIL_1]');
    expect(second.maskedBody.messages[0].content).toBe('Email [EMAIL_1]');

    expect(first.restoreText('To [EMAIL_1]')).toBe('To first@example.com');
    expect(second.restoreText('To [EMAIL_1]')).toBe('To second@example.com');
  });

  it('masks text parts arrays, message name, and stop strings/arrays while stripping unallowed fields', () => {
    const req = {
      model: 'gpt-4o-mini',
      temperature: 0.2,
      response_format: { type: 'json_object' },
      metadata: { internal_email: 'leak@example.com' },
      stop: ['call +91 98765 43210', 'END'],
      messages: [
        {
          role: 'user',
          name: 'alice@example.com',
          extra_hidden_field: 'secret@example.com',
          content: [
            { type: 'text', text: 'Email bob@example.com' },
            { type: 'text', text: 'Card 4111-1111-1111-1111' },
          ],
        },
      ],
    };

    const { maskedBody } = maskRequestPayload(req);

    expect(maskedBody.response_format).toEqual({ type: 'json_object' });
    expect(maskedBody).not.toHaveProperty('metadata');
    expect(maskedBody.messages[0]).not.toHaveProperty('extra_hidden_field');
    expect(maskedBody.messages[0].name).toBe('[EMAIL_1]');
    expect(maskedBody.messages[0].content).toEqual([
      { type: 'text', text: 'Email [EMAIL_2]' },
      { type: 'text', text: 'Card [CREDIT_CARD_1]' },
    ]);
    expect(maskedBody.stop).toEqual(['call [PHONE_1]', 'END']);
    expect(maskedBody.temperature).toBe(0.2);
  });

  it('handles inputs already containing [EMAIL_1] without placeholder collisions', () => {
    const req = {
      model: 'gpt-4o-mini',
      messages: [
        { role: 'user', content: 'Compare literal [EMAIL_1] and real alice@example.com.' },
      ],
    };

    const { maskedBody, restoreResponse } = maskRequestPayload(req);

    expect(maskedBody.messages[0].content).toBe(
      'Compare literal [EMAIL_1] and real [EMAIL_2].'
    );

    const restored = restoreResponse({
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'Literal [EMAIL_1] stayed literal while real is [EMAIL_2].',
          },
        },
      ],
    });

    expect(restored.choices[0].message.content).toBe(
      'Literal [EMAIL_1] stayed literal while real is alice@example.com.'
    );
  });

  it('restores in a single pass so restored values are never re-processed', () => {
    const placeholderMap = new Map([
      ['[EMAIL_1]', 'first+[EMAIL_2]@example.com'],
      ['[EMAIL_2]', 'second@example.com'],
    ]);

    const output = restoreText('One: [EMAIL_1]; Two: [EMAIL_2]', placeholderMap);
    expect(output).toBe('One: first+[EMAIL_2]@example.com; Two: second@example.com');

    // Also test through maskRequestPayload end-to-end with a value containing [EMAIL_2]
    const firstVal = 'a+[EMAIL_2]@example.com';
    const secondVal = 'b@example.com';
    const req = {
      model: 'gpt-4o-mini',
      messages: [
        { role: 'user', content: `A is ${firstVal} and B is ${secondVal}.` },
      ],
    };
    const { maskedBody, restoreResponse } = maskRequestPayload(req, {
      detector: (txt) => {
        const i1 = txt.indexOf(firstVal);
        const i2 = txt.indexOf(secondVal);
        return [
          { type: 'EMAIL', value: firstVal, start: i1, end: i1 + firstVal.length },
          { type: 'EMAIL', value: secondVal, start: i2, end: i2 + secondVal.length },
        ];
      },
    });
    expect(maskedBody.messages[0].content).toBe('A is [EMAIL_1] and B is [EMAIL_3].');
    const restored = restoreResponse({
      choices: [{ message: { role: 'assistant', content: 'Sent [EMAIL_1] and [EMAIL_3]' } }],
    });
    expect(restored.choices[0].message.content).toBe(
      `Sent ${firstVal} and ${secondVal}`
    );
  });

  it('leaves unknown placeholders in model responses unchanged', () => {
    const req = {
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'Hi alice@example.com' }],
    };
    const { restoreResponse } = maskRequestPayload(req);

    const restored = restoreResponse({
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'Hello [EMAIL_1], ref [EMAIL_99] and [UNKNOWN_TOKEN].',
          },
        },
      ],
    });

    expect(restored.choices[0].message.content).toBe(
      'Hello alice@example.com, ref [EMAIL_99] and [UNKNOWN_TOKEN].'
    );
  });

  it('never modifies the caller original request object', () => {
    const original = {
      model: 'gpt-4o-mini',
      stop: ['9876543210'],
      extra: 'secret@example.com',
      messages: [
        {
          role: 'user',
          name: 'alice@example.com',
          content: [{ type: 'text', text: 'Send to bob@example.com' }],
        },
      ],
    };
    const snapshot = structuredClone(original);

    const { maskedBody } = maskRequestPayload(original);
    expect(maskedBody.messages[0].content[0].text).toBe('Send to [EMAIL_2]');
    expect(original).toEqual(snapshot);
  });

  it('rejects invalid fields with 400 and never leaks raw input values in error messages', () => {
    const secretEmail = 'sensitive-leak-987@example.com';

    const badCases = [
      { model: '', messages: [{ role: 'user', content: secretEmail }] },
      { model: 123, messages: [{ role: 'user', content: secretEmail }] },
      { model: 'gpt-4o-mini', stream: 'yes', messages: [{ role: 'user', content: secretEmail }] },
      { model: 'gpt-4o-mini', tools: [], messages: [{ role: 'user', content: secretEmail }] },
      { model: 'gpt-4o-mini', temperature: 'hot', messages: [{ role: 'user', content: secretEmail }] },
      { model: 'gpt-4o-mini', stop: { bad: secretEmail }, messages: [{ role: 'user', content: 'hi' }] },
      {
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: secretEmail } }] }],
      },
    ];

    for (const bad of badCases) {
      /** @type {unknown} */
      let caught = null;
      try {
        maskRequestPayload(bad);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(MaskError);
      const maskErr = /** @type {MaskError} */ (caught);
      expect(maskErr.statusCode).toBe(400);
      expect(maskErr.message).not.toContain(secretEmail);
      expect(maskErr.message).not.toContain('sensitive-leak');
    }

    // Internal detector failure also fails closed with no raw value in error message
    /** @type {unknown} */
    let internalErr = null;
    try {
      maskRequestPayload(
        { model: 'gpt-4o-mini', messages: [{ role: 'user', content: secretEmail }] },
        {
          detector: (txt) => {
            throw new Error(`boom on ${txt}`);
          },
        }
      );
    } catch (err) {
      internalErr = err;
    }
    expect(internalErr).toBeInstanceOf(MaskError);
    const internalMaskErr = /** @type {MaskError} */ (internalErr);
    expect(internalMaskErr.statusCode).toBe(500);
    expect(internalMaskErr.message).not.toContain(secretEmail);
  });
});
