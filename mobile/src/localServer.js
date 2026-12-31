// Local server mode: the phone itself serves the downloader API on your
// Wi-Fi network, so other devices (PC, another phone) can use it too.
//   GET  /              simple page
//   GET  /api/health
//   POST /api/info      {"url": "..."}
//   GET  /api/download?url=...&quality=720
// Extraction happens on the phone; only formats that need merging are
// redirected to the cloud server.
// Needs a development/EAS build (react-native-tcp-socket is a native module);
// in Expo Go this module reports unavailable and the app still works locally.

import { extractLocal } from './extractor';

let TcpSocket = null;
try {
  // eslint-disable-next-line global-require
  TcpSocket = require('react-native-tcp-socket');
} catch {
  TcpSocket = null;
}

export const localServerAvailable = !!TcpSocket;

let server = null;

function respond(socket, status, contentType, body, extraHeaders = '') {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  socket.write(
    `HTTP/1.1 ${status}\r\nContent-Type: ${contentType}\r\n` +
      `Content-Length: ${payload.length}\r\nAccess-Control-Allow-Origin: *\r\n` +
      `Connection: close\r\n${extraHeaders}\r\n${payload}`,
  );
  socket.end();
}

export function startLocalServer({ port = 8765, cloudBase, onLog } = {}) {
  if (!TcpSocket) throw new Error('Local server needs the EAS/dev build (not Expo Go).');
  if (server) return server;
  server = TcpSocket.createServer((socket) => {
    let buffer = '';
    socket.on('data', async (data) => {
      buffer += data.toString('utf8');
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const [requestLine, ...headerLines] = buffer.slice(0, headerEnd).split('\r\n');
      const [method, rawPath] = requestLine.split(' ');
      const contentLength = Number(
        (headerLines.find((h) => h.toLowerCase().startsWith('content-length:')) || '')
          .split(':')[1] || 0,
      );
      const body = buffer.slice(headerEnd + 4);
      if (body.length < contentLength) return; // wait for the rest
      buffer = '';
      const [path, queryString = ''] = (rawPath || '/').split('?');
      const params = new URLSearchParams(queryString);
      onLog?.(`${method} ${path}`);
      try {
        if (path === '/api/health') {
          return respond(socket, '200 OK', 'application/json', {
            ok: true, service: 'video-downloader-local', device: 'phone',
          });
        }
        if (path === '/api/info' && method === 'POST') {
          const { url } = JSON.parse(body || '{}');
          const info = await extractLocal(url);
          return respond(socket, '200 OK', 'application/json', {
            ...info,
            qualities: info.formats.map((f) => ({ height: f.height, label: f.label })),
          });
        }
        if (path === '/api/download') {
          const url = params.get('url');
          const quality = params.get('quality') || '720';
          const info = await extractLocal(url);
          const format =
            quality === 'audio'
              ? info.audioUrl && { url: info.audioUrl }
              : info.formats.filter((f) => f.height <= Number(quality)).pop() ||
                info.formats[0];
          if (!format?.url) {
            // Needs merging / not available locally -> cloud server.
            const cloud = `${cloudBase}/api/download?url=${encodeURIComponent(url)}&quality=${quality}`;
            return respond(socket, '302 Found', 'text/plain', '', `Location: ${cloud}\r\n`);
          }
          return respond(socket, '302 Found', 'text/plain', '', `Location: ${format.url}\r\n`);
        }
        return respond(
          socket, '200 OK', 'text/html; charset=utf-8',
          '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<title>Video Downloader (phone server)</title>' +
            '<h2>🎬 Video Downloader — phone local server</h2>' +
            '<p>POST /api/info {"url":"..."}<br>GET /api/download?url=...&quality=720</p>',
        );
      } catch (e) {
        return respond(socket, '422 Unprocessable Entity', 'application/json', {
          detail: e.message,
        });
      }
    });
    socket.on('error', () => {});
  });
  server.listen({ port, host: '0.0.0.0' });
  return server;
}

export function stopLocalServer() {
  if (server) {
    server.close();
    server = null;
  }
}
