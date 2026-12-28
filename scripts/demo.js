import http from 'node:http';
import { isValidVerhoeff } from '../src/detectors/aadhaar.js';
import { createApp } from '../src/server.js';

function makeFakeAadhaar(prefix11 = '23456789012') {
  for (let d = 0; d <= 9; d += 1) {
    const candidate = `${prefix11}${d}`;
    if (isValidVerhoeff(candidate)) {
      return `${candidate.slice(0, 4)} ${candidate.slice(4, 8)} ${candidate.slice(8, 12)}`;
    }
  }
  throw new Error('Could not generate fake Verhoeff Aadhaar');
}

/**
 * @param {http.Server} server
 * @returns {Promise<string>}
 */
function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Expected IPv4/IPv6 server address');
      }
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

/**
 * @param {http.Server} server
 * @returns {Promise<void>}
 */
function close(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

async function runDemo() {
  /** @type {Record<string, any> | null} */
  let receivedByUpstream = null;

  const mockUpstream = http.createServer((req, res) => {
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      receivedByUpstream = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-demo',
          object: 'chat.completion',
          created: 1734360000,
          model: receivedByUpstream?.model ?? 'gpt-4o-mini',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content:
                  'Summary: reach out to [EMAIL_1] at [PHONE_1] to verify PAN [PAN_1], Aadhaar [AADHAAR_1], and card [CREDIT_CARD_1].',
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 34, completion_tokens: 24, total_tokens: 58 },
        })
      );
    });
  });

  const mockUpstreamUrl = await listen(mockUpstream);
  const proxyApp = createApp({ upstreamUrl: mockUpstreamUrl });
  const proxyServer = http.createServer(proxyApp);
  const proxyUrl = await listen(proxyServer);

  try {
    const fakeAadhaar = makeFakeAadhaar();
    const originalPrompt =
      `Verify account for alice.fake@example.com, phone +91 98765 43210, ` +
      `PAN ABCDE1234F, Aadhaar ${fakeAadhaar}, card 4111-1111-1111-1111.`;

    const response = await fetch(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: originalPrompt }],
      }),
    });

    const restoredBody = await response.json();

    console.log('1) Original prompt (client -> PII Shield):');
    console.log(`   ${originalPrompt}\n`);

    const upstreamPayload = /** @type {Record<string, any> | null} */ (receivedByUpstream);
    console.log('2) Payload received by mock model (PII Shield -> upstream):');
    console.log(`   ${upstreamPayload?.messages?.at(-1)?.content ?? ''}\n`);

    console.log('3) Restored reply (PII Shield -> client):');
    console.log(`   ${restoredBody.choices[0].message.content}`);
  } finally {
    await close(proxyServer);
    await close(mockUpstream);
  }
}

runDemo().catch((err) => {
  console.error('Demo failed:', err.message);
  process.exitCode = 1;
});
