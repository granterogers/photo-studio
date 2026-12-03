// Images made on a website with your own account (ChatGPT, Gemini, Copilot...). Photo Studio never drives
// the website: the job waits, you make the image there, and hand it back (paste, drop, or the download
// from Photo Studio's website window). Nothing is charged here, so these jobs are never "status unknown".
import { WEBSITES } from '../../shared/websites';
import type { EngineCapabilities, ImageEngine } from './types';
import { EngineError, validateReferences } from './types';

const caps: EngineCapabilities = {
  maxReferenceImages: 6,
  maxPersonReferences: 6,
  // Photos are copied to the clipboard one by one at their own size; there's no request to fit.
  maxRequestBytes: 200 * 1024 * 1024,
  maxImageBytes: 50 * 1024 * 1024,
  formats: ['image/jpeg', 'image/png', 'image/webp'],
  sizes: ['portrait', 'landscape', 'square'],
  qualities: ['standard'],
  supportsMask: false,
  pixelPreservingMask: false,
  costModel: 'per-image',
};

export const websiteEngines: ImageEngine[] = WEBSITES.map((w) => ({
  id: `web-${w.id}`,
  label: w.id === 'other' ? 'Another website (you make it there)' : `${w.name} website (you make it there)`,
  provider: 'website',
  defaults: { model_id: 'website', draft_model_id: null, default_aspect: 'portrait', default_quality: 'standard', pricing: {}, max_concurrency: 6 },
  models: () => [{ id: 'website', label: w.name, role: 'default' }],
  capabilities: () => caps,
  validate: (req) => validateReferences(w.name, caps, req),
  estimateCost: () => ({ usd: 0, basis: w.id === 'chatgpt' ? 'Made on the website with your ChatGPT plan: no charge here.' : 'Made on the website with your account: no charge here.' }),
  async generate() {
    // Never called: these jobs wait for the image to be handed back (see processJob).
    throw new EngineError('BAD_REQUEST', 'This image is made on the website.');
  },
}));
