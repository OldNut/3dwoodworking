import { describe, expect, it } from 'vitest';
import { isLocalOrigin } from '../src/mcp/protocol.js';

describe('live link', () => {
  it('lets only pages from this computer connect', () => {
    for (const o of ['http://localhost:5173', 'http://127.0.0.1:4173', 'http://[::1]:5173', 'https://localhost', undefined]) expect(isLocalOrigin(o)).toBe(true);
    for (const o of ['https://example.com', 'http://localhost.example.com', 'http://192.168.1.5:5173', 'null']) expect(isLocalOrigin(o)).toBe(false);
  });
});
