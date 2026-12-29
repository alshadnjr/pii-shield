import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from '../src/server.js';
import { CLINIC_LETTER } from '../web/src/data/samplePrompts.js';

/** @param {http.RequestListener} listener */
async function listen(listener) {
  const server = http.createServer(listener);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return { server, url: `http://127.0.0.1:${port}` };
}

/**
 * Starts PII Shield with the evidence log in a temporary folder and a pretend model behind it.
 * The pretend model knows only what PII Shield sends: it writes a fixed letter around those words.
 */
export async function startClinicDemo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pii-shield-clinic-'));
  /** @type {string[]} */
  const received = [];
  /** @type {string[]} */
  const answered = [];

  const model = await listen(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const text = JSON.parse(body).messages.at(-1).content;
    const patient = /patient ([^,]+)/.exec(text)?.[1] ?? 'the patient';
    const content =
      `Discharge summary: ${patient}, ABHA [ABHA_NUMBER_1], was discharged in good health. ` +
      'Fees were received from [UPI_ID_1]. We will call [PHONE_1] about the follow-up visit.';
    received.push(text);
    answered.push(content);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
  });
  const proxy = await listen(
    createApp({
      upstreamUrl: model.url,
      evidenceLog: 'on',
      evidenceDir: dir,
      orgName: 'Asha Clinic (made-up)',
    })
  );

  return {
    url: proxy.url,
    dir,
    received,
    answered,
    /**
     * @param {string} desk
     * @param {string} [content]
     * @param {Record<string, unknown>} [extra]
     */
    async send(desk, content = CLINIC_LETTER, extra = {}) {
      const res = await fetch(`${proxy.url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PII-Shield-Desk': desk },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content }], ...extra }),
      });
      return res.json();
    },
    stop() {
      for (const { server } of [proxy, model]) {
        server.closeAllConnections();
        server.close();
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function main() {
  const demo = await startClinicDemo();
  try {
    const reply = await demo.send('front-desk');
    if (!reply.choices) throw new Error(reply.error?.message ?? 'No answer.');
    const [file] = fs.readdirSync(demo.dir);
    const blocks = [
      ['1) What the staff wrote (made-up data)', CLINIC_LETTER],
      ['2) What the AI saw', demo.received[0]],
      ['3) What the AI replied (a pretend model, no network)', demo.answered[0]],
      ['4) What the staff got back', reply.choices[0].message.content],
      ['Evidence row: counts and types only', fs.readFileSync(path.join(demo.dir, file), 'utf8').trim()],
    ];
    for (const [title, text] of blocks) console.log(`${title}:\n   ${text}\n`);
    if (demo.received[0].includes('Riya Kapoor')) {
      console.log('The name stayed visible because NAME_MODEL is off. See "Names and Addresses" in the README.');
    }
  } finally {
    demo.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Demo failed:', err.message);
    process.exitCode = 1;
  });
}
