import { PROVIDERS, type ProviderId } from './constants';

/** Parse a key from a pasted value or an uploaded file (plain text, .env or JSON). Never logged. */
export function parseKeyText(provider: ProviderId, content: string): string {
  const envName = PROVIDERS.find((p) => p.id === provider)!.envName;
  const alt = provider === 'gemini' ? ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] : provider === 'fal' ? ['FAL_KEY', 'FAL_API_KEY'] : [envName];
  const names = [...new Set([envName, ...alt])];
  const text = content.replace(/^﻿/, '').trim();
  if (!text) throw new Error('This file is empty. Choose the file that contains your key.');
  if (text.startsWith('{')) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(text);
    } catch {
      throw new Error("This JSON file couldn't be read. Check it is valid JSON.");
    }
    for (const n of names) if (typeof obj[n] === 'string' && obj[n]) return String(obj[n]).trim();
    throw new Error(`No ${names.join(' or ')} entry was found in this file.`);
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const envLine = lines.find((l) => /^(export\s+)?[A-Z0-9_]+\s*=/.test(l));
  if (envLine) {
    for (const l of lines) {
      const m = l.match(/^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (m && names.includes(m[1])) return m[2].trim().replace(/^['"]|['"]$/g, '');
    }
    throw new Error(`No ${names.join(' or ')} entry was found in this file.`);
  }
  if (lines.length === 1 && !/\s/.test(lines[0])) return lines[0];
  throw new Error(`This file doesn't look like a key. Use a file with one key, or a ${envName}= line.`);
}

