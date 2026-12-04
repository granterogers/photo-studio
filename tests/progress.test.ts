import { describe, expect, it } from 'vitest';
import { waitingFor } from '../server/library/people';
import { describeBar } from '../server/localai/toolkit';

describe('learning progress in plain words', () => {
  it('turns progress bars into sizes, speeds and time left', () => {
    expect(describeBar('split_files/diffusion_models/z.safetensors:  37%|███▋      | 3.70G/9.95G [01:23<02:20, 44.5MB/s]')).toBe(
      'Downloading diffusion_models: 3.7 of 9.95 GB (37%) · 44.5 MB/s · about 2 min left',
    );
    expect(describeBar('ps_abcdef:  12%|█▏        | 360/3000 [10:00<1:13:00,  1.66s/it, lr: 1.0e-04 loss: 3.2e-01]')).toBe('Step 360 of 3000 (12%) · about 1 h 13 min left');
    expect(describeBar('Caching latents to disk: 50%|█████     | 5/10 [00:05<00:05,  1.00it/s]')).toBe('Caching latents to disk 5 of 10 (50%) · less than a minute left');
    expect(describeBar('Loading checkpoint shards')).toBeNull();
  });

  it('says what a waiting model is waiting for', () => {
    const fresh = { seen_ago: 3 };
    expect(waitingFor({}, null)).toMatch(/background helper isn't running/);
    expect(waitingFor({}, { seen_ago: 300 })).toMatch(/background helper isn't running/);
    expect(waitingFor({}, { ...fresh, worker_activity: 'install', stage: 'Downloading the models' })).toBe('Waiting for the free AI setup to finish first (Downloading the models).');
    expect(waitingFor({}, { ...fresh, worker_activity: 'describe' })).toMatch(/describing/);
    expect(waitingFor({}, { ...fresh, learn_ready: false })).toMatch(/press Download/);
    expect(waitingFor({}, { ...fresh, learn_ready: false, learn_files_status: 'downloading' })).toMatch(/download for learning to finish/);
    expect(waitingFor({ attempts: 1, stage: "Something went wrong, so it's trying again in a minute (try 1 of 3)" }, fresh)).toMatch(/try 1 of 3/);
    expect(waitingFor({}, fresh)).toBe('Starting…');
  });
});
