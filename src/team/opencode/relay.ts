/**
 * The relay in an isolation that has a network of its own (ADR 0021, section 5, item 6): the only thing that leads out of
 * it, by socket files. It runs before the program, with node alone, as a script given on the command line, so nothing
 * of it has to be found inside. It decides nothing: where a connection may go is the proxy's to say, outside.
 */

/** A port of the isolation's own `127.0.0.1`, or a socket file. */
export type End = { port: number; socket?: undefined } | { socket: string; port?: undefined };

export interface Forward {
  from: End;
  to: End;
  /** The `host:port` that is asked of the proxy at `to` first, for a program that uses no proxy. */
  connect?: string;
}

/** Says `ready` once every `from` of its forwards listens, and ends when one cannot. */
export const RELAY = `
const net = require('node:net');
const forwards = JSON.parse(process.argv[1]);
const at = (end) => (end.socket ? { path: end.socket } : { host: '127.0.0.1', port: end.port });
const join = (a, b) => {
  a.on('error', () => b.destroy());
  b.on('error', () => a.destroy());
  a.pipe(b);
  b.pipe(a);
};
const tunnel = (client, proxy, to) => {
  client.on('error', () => proxy.destroy());
  proxy.on('error', () => client.destroy());
  proxy.write('CONNECT ' + to + ' HTTP/1.1\\r\\nHost: ' + to + '\\r\\n\\r\\n');
  let head = Buffer.alloc(0);
  const read = (chunk) => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf('\\r\\n\\r\\n');
    if (end < 0) return head.length > 8192 ? void client.destroy() : undefined;
    proxy.off('data', read);
    if (!/^HTTP\\/1\\.1 200 /.test(head.toString('latin1'))) return void (client.destroy(), proxy.destroy());
    client.write(head.subarray(end + 4));
    join(client, proxy);
  };
  proxy.on('data', read);
  proxy.on('end', () => head.indexOf('\\r\\n\\r\\n') < 0 && client.destroy());
};
let waited = forwards.length;
for (const { from, to, connect } of forwards) {
  const server = net.createServer({ allowHalfOpen: true }, (client) => {
    const out = net.connect({ ...at(to), allowHalfOpen: true });
    if (connect) tunnel(client, out, connect);
    else join(client, out);
  });
  server.on('error', () => process.exit(1));
  // The server of the member may start again in the same network: the file of the last relay is still there.
  if (from.socket) require('node:fs').rmSync(from.socket, { force: true });
  server.listen(at(from), () => {
    if (--waited === 0) process.stdout.write('ready\\n');
  });
}
`;
