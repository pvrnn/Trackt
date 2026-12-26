import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { readEnvCredentials, waitForRateSlot } from '../http.mjs';

export const IGDB_MCP_URL = 'https://mcp.igdb.com/mcp';

export async function igdbCredentials() {
  const values = await readEnvCredentials(resolve(homedir(), '.config/opencode/igdb.env'), [
    'CLIENT_ID',
    'CLIENT_SECRET',
  ]);
  const clientId = process.env.IGDB_CLIENT_ID ?? process.env.CLIENT_ID ?? values.CLIENT_ID;
  const clientSecret =
    process.env.IGDB_CLIENT_SECRET ?? process.env.CLIENT_SECRET ?? values.CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('IGDB MCP credentials are not configured');
  return { clientId, clientSecret };
}

export class IgdbMcpClient {
  constructor(options) {
    this.cacheDir = options.cacheDir;
    this.intervalMs = options.intervalMs ?? 300;
    this.buffer = '';
    this.nextId = 0;
    this.pending = new Map();
    const uvx =
      process.env.UVX_PATH ??
      (existsSync(resolve(homedir(), '.local/bin/uvx'))
        ? resolve(homedir(), '.local/bin/uvx')
        : 'uvx');
    this.child = spawn(uvx, ['igdb-mcp-client'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...process.env,
        CLIENT_ID: options.clientId,
        CLIENT_SECRET: options.clientSecret,
        MCP_SERVER_URL: 'https://mcp.igdb.com',
      },
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this.onData(chunk));
    this.child.on('error', (error) => this.failAll(error));
    this.child.on('exit', (code) => this.failAll(new Error(`IGDB MCP exited (${code})`)));
  }

  onData(chunk) {
    this.buffer += chunk;
    for (;;) {
      const newline = this.buffer.indexOf('\n');
      if (newline < 0) break;
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const pending = this.pending.get(message.id);
      if (!pending) continue;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(`IGDB MCP: ${message.error.message}`));
      else pending.resolve(message.result ?? {});
    }
  }

  failAll(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  async request(method, params = {}, timeoutMs = 60_000) {
    await waitForRateSlot(this.cacheDir, 'igdb', this.intervalMs);
    const id = ++this.nextId;
    return new Promise((resolveRequest, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`IGDB MCP ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveRequest, reject, timer });
      this.child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`,
        (error) => {
          if (!error) return;
          clearTimeout(timer);
          this.pending.delete(id);
          reject(error);
        },
      );
    });
  }

  async notify(method, params = {}) {
    await waitForRateSlot(this.cacheDir, 'igdb', this.intervalMs);
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  async start() {
    await this.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'trackt-catalog-enrichment', version: '1.0.0' },
    });
    await this.notify('notifications/initialized');
  }

  async listTools() {
    const result = await this.request('tools/list', {});
    return result.tools ?? [];
  }

  async call(name, args = {}) {
    const result = await this.request('tools/call', { name, arguments: args });
    if (result.isError) {
      const text =
        result.content?.find((part) => part.type === 'text')?.text ?? 'unknown tool error';
      throw new Error(`IGDB MCP ${name}: ${text}`);
    }
    if (result.structuredContent !== undefined) return result.structuredContent;
    const text = result.content?.find((part) => part.type === 'text')?.text;
    if (text) return JSON.parse(text);
    return result;
  }

  close() {
    this.failAll(new Error('IGDB MCP client closed'));
    this.child.kill();
  }
}

export async function createIgdbMcpClient(options) {
  const credentials = options.credentials ?? (await igdbCredentials());
  const client = new IgdbMcpClient({ ...options, ...credentials });
  await client.start();
  return client;
}
