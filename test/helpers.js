import http from 'node:http';

/** @type {http.Server[]} */
let servers = [];

/**
 * Starts a server on a free local port. closeServers() stops all of them.
 * @param {http.RequestListener} listener
 * @returns {Promise<string>}
 */
export async function listen(listener) {
  const server = http.createServer(listener);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  return `http://127.0.0.1:${address.port}`;
}

export async function closeServers() {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  servers = [];
}

/**
 * @param {http.IncomingMessage} req
 * @returns {Promise<any>}
 */
export async function readJson(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  return JSON.parse(text);
}

/**
 * @param {string} proxyUrl
 * @param {Record<string, unknown>} body
 */
export const chat = (proxyUrl, body) =>
  fetch(`${proxyUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'm', ...body }),
  });
