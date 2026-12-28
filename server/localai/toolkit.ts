// The free on-this-PC image AI is AI Toolkit (github.com/ostris/ai-toolkit, MIT licence): it learns a
// personal model (a LoRA) from approved photos and makes images with it, on this PC's NVIDIA card.
// This file only builds its job files and parses its output; nothing here runs anything.
import { join } from 'node:path';

/** AI Toolkit is pinned to a reviewed commit, downloaded as a source ZIP (no Git needed). */
export const TOOLKIT_COMMIT = 'e811eda3e4ab1684542eafc63ad3648d8dc532d9';
export const TOOLKIT_ZIP_URL = `https://codeload.github.com/ostris/ai-toolkit/zip/${TOOLKIT_COMMIT}`;
/** uv provides a private Python for AI Toolkit's own setup; nothing is installed system-wide. */
export const UV_ZIP_URL = 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip';
export const PYTHON_VERSION = '3.12';

/** The image model: Z-Image Turbo (Apache 2.0, photographic, fits a 16 GB card). */
export const BASE_MODEL = 'Tongyi-MAI/Z-Image-Turbo';
/** Lets a LoRA be learned on the fast "turbo" model without spoiling it (from AI Toolkit's author). */
export const TRAINING_ADAPTER_REPO = 'ostris/zimage_turbo_training_adapter';
export const TRAINING_ADAPTER_FILE = 'zimage_turbo_training_adapter_v2.safetensors';
/** Reads photos to describe a person and caption training photos. */
export const VISION_MODEL = 'Qwen/Qwen3-VL-4B-Instruct';

/**
 * Files AI Toolkit fetches the first time it learns, if they aren't there: it prefers this single-file
 * version of the image model (toolkit/models/v2/diffusion_models/z_image.py at TOOLKIT_COMMIT; with
 * qtype qfloat8 it picks the bf16 file), looked for under its MODELS_PATH in ComfyUI's layout
 * (toolkit/models/v2/resolver.py). Photo Studio downloads them beforehand, resumably and checked, so
 * learning itself never needs the internet. Pinned to a commit, with the file's size and SHA-256.
 */
export const LEARNING_FILES = [
  {
    label: 'the image model for learning',
    url: 'https://huggingface.co/Comfy-Org/Z-Image-Turbo/resolve/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files/diffusion_models/z_image_turbo_bf16.safetensors',
    /** Under AI Toolkit's models folder (MODELS_PATH). */
    path: ['diffusion_models', 'z_image_turbo_bf16.safetensors'],
    size: 12_309_866_400,
    sha256: '2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6',
  },
] as const;
/** Learning refuses to start without it (it never downloads while learning). */
export const NEEDS_DOWNLOAD =
  'Learning needs a download first (about 12.3 GB). Press Download while the internet is good; once it is done, learning runs without the internet.';
export const LEARNING_DOWNLOAD_BYTES = LEARNING_FILES.reduce((n, f) => n + f.size, 0);

/** Learning runs without the internet: everything it needs is downloaded first. */
export function offlineEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', HF_DATASETS_OFFLINE: '1' };
}

const OFFLINE_KEYS = ['HF_HUB_OFFLINE', 'TRANSFORMERS_OFFLINE', 'HF_DATASETS_OFFLINE'];

/**
 * Arguments for Python that run AI Toolkit's run.py on a job with offline mode switched on inside Python
 * itself, before anything is imported, so learning can never start a download, whatever the environment
 * it was started with. (A learning run once tried to fetch the 12.3 GB model again and failed on the
 * connection.) Run from AI Toolkit's folder, like run.py.
 *
 * With `stopFile`, learning can be stopped without losing anything: after each step it looks for that
 * file and, once it's there, saves the model and its optimizer state at that step and stops (run.py
 * treats the interrupt as "Job stopped"). The next run carries on from that exact step. Photo Studio
 * writes the file when it closes, updates or is told to stop learning.
 */
export function offlineRunArgs(jobFile: string, stopFile?: string): string[] {
  return [
    '-c',
    [
      'import os, runpy, sys',
      `for k in ${JSON.stringify(OFFLINE_KEYS)}: os.environ[k] = "1"`,
      `sys.argv = ["run.py", ${JSON.stringify(jobFile)}]`,
      ...(stopFile
        ? [
            `STOP = ${JSON.stringify(stopFile)}`,
            'sys.path.insert(0, os.getcwd())',
            'import toolkit.job as _tj',
            '_get_job = _tj.get_job',
            'def _save_and_stop(p, hook):',
            '    def end_step_hook():',
            '        hook()',
            '        if os.path.exists(STOP):',
            '            bar = getattr(p, "progress_bar", None)',
            '            if bar is not None: bar.pause()',
            '            print("\\nSaving at step %d before stopping" % p.step_num, flush=True)',
            '            opt = getattr(p, "optimizer", None)',
            '            if opt is not None: opt.zero_grad()',
            '            p.save(p.step_num)',
            '            print("Saved at step %d; stopping" % p.step_num, flush=True)',
            '            raise KeyboardInterrupt',
            '    return end_step_hook',
            'def _job(*a, **k):',
            '    job = _get_job(*a, **k)',
            '    for p in getattr(job, "process", []):',
            '        if hasattr(p, "end_step_hook"): p.end_step_hook = _save_and_stop(p, p.end_step_hook)',
            '    return job',
            '_tj.get_job = _job',
          ]
        : []),
      'runpy.run_path("run.py", run_name="__main__")',
    ].join('\n'),
  ];
}

/** How long learning gets to finish its step and save before it is stopped anyway. */
export const SAVE_AND_STOP_MS = 90_000;

/** Output that means AI Toolkit tried the internet while learning (it should never need to). */
export const TRIED_INTERNET = /xethub|CAS Client Error|OfflineModeIsEnabled|LocalEntryNotFoundError|Downloading \S+ from \S+ into/;
export const TRIED_INTERNET_MESSAGE =
  "Learning tried to fetch the image model from the internet instead of using the one Photo Studio downloaded. Close Photo Studio fully (right-click the tray icon, Quit), open it again and press Learn. If it happens again, press Download again to check the model file.";

export const MIN_VRAM_MB = 15_000; // a "16 GB" card reports about 16,300 MB
export const DOWNLOAD_GB = 50;

export const DEFAULT_STEPS = 2500;
export const MIN_TRAINING_PHOTOS = 8;
export const RECOMMENDED_TRAINING_PHOTOS = 15;
export const MAX_TRAINING_PHOTOS = 40;

export const SIZES = { square: [1024, 1024], portrait: [832, 1216], landscape: [1216, 832] } as const;

export function dirs(root: string) {
  return {
    root,
    toolkit: join(root, 'ai-toolkit'),
    uv: join(root, 'ai-toolkit', '.uv'),
    pythonInstall: join(root, 'ai-toolkit', '.uv', 'python'),
    hf: join(root, 'hf-cache'),
    downloads: join(root, 'downloads'),
    training: join(root, 'training'),
    models: join(root, 'models'),
    engine: join(root, 'engine'),
    describe: join(root, 'describe'),
    installedMarker: join(root, 'installed.json'),
  };
}

/** Environment for every AI Toolkit process: everything stays inside the local AI folder. */
export function toolkitEnv(root: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const d = dirs(root);
  const env: NodeJS.ProcessEnv = { ...base };
  for (const k of ['PYTHONPATH', 'PYTHONHOME', 'PYTHONSTARTUP', 'PYTHONUSERBASE', 'PIP_CONFIG_FILE', 'VIRTUAL_ENV', 'CONDA_PREFIX', 'CONDA_DEFAULT_ENV']) delete env[k];
  // Electron's "run as Node" switch must not leak into Python's child processes.
  delete env.ELECTRON_RUN_AS_NODE;
  // Secrets of this app are never handed to AI Toolkit.
  delete env.MASTER_KEY;
  delete env.DATABASE_URL;
  delete env.BLOB_URL_SECRET;
  return {
    ...env,
    PATH: `${d.uv}${process.platform === 'win32' ? ';' : ':'}${env.PATH ?? env.Path ?? ''}`,
    UV_PYTHON_INSTALL_DIR: d.pythonInstall,
    HF_HOME: d.hf,
    // AI Toolkit looks for some model files in its models folder (downloaded there beforehand).
    MODELS_PATH: join(d.toolkit, 'models'),
    // Everything the AI's tools would otherwise keep in the user's folders stays in its own folder
    // (Settings → Storage & backup lists anything older versions left outside).
    UV_CACHE_DIR: join(root, 'cache', 'uv'),
    UV_PYTHON_INSTALL_BIN: '0',
    UV_PYTHON_INSTALL_REGISTRY: '0',
    UV_PYTHON_BIN_DIR: join(root, 'cache', 'python-bin'),
    UV_TOOL_DIR: join(root, 'cache', 'uv-tools'),
    UV_TOOL_BIN_DIR: join(root, 'cache', 'uv-tools', 'bin'),
    PIP_CACHE_DIR: join(root, 'cache', 'pip'),
    PYTHONNOUSERSITE: '1',
    XDG_CACHE_HOME: join(root, 'cache'),
    TORCH_HOME: join(root, 'cache', 'torch'),
    TRITON_HOME: join(root, 'cache'),
    TRITON_CACHE_DIR: join(root, 'cache', 'triton'),
    CUDA_CACHE_PATH: join(root, 'cache', 'cuda'),
    MPLCONFIGDIR: join(root, 'cache', 'matplotlib'),
    TMP: join(root, 'tmp'),
    TEMP: join(root, 'tmp'),
    TMPDIR: join(root, 'tmp'),
    // Git (AI Toolkit's own copy) handles paths past 259 characters.
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.longpaths',
    GIT_CONFIG_VALUE_0: 'true',
    HF_HUB_DISABLE_TELEMETRY: '1',
    DO_NOT_TRACK: '1',
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
  };
}

/** Python one-liner that downloads every model once, during setup (so nothing downloads later). */
export function downloadModelsScript(): string {
  return [
    'from huggingface_hub import snapshot_download, hf_hub_download',
    `print("Downloading ${BASE_MODEL}", flush=True)`,
    `snapshot_download("${BASE_MODEL}", allow_patterns=["model_index.json","scheduler/*","text_encoder/*","tokenizer/*","transformer/*","vae/*"])`,
    `print("Downloading the training adapter", flush=True)`,
    `hf_hub_download("${TRAINING_ADAPTER_REPO}", "${TRAINING_ADAPTER_FILE}")`,
    `print("Downloading ${VISION_MODEL}", flush=True)`,
    `snapshot_download("${VISION_MODEL}")`,
    'print("MODELS READY", flush=True)',
  ].join('\n');
}

/**
 * Planning photos with the photo-reading model (Qwen3-VL, already downloaded for tagging), as a plain
 * text chat: no image, no internet. Run with the venv's Python in isolated mode on a job file
 * ({model, system, user, max_new_tokens, out}); writes the answer to `out`. On a card with too little
 * memory for the whole model (8.9 GB in bf16), accelerate keeps part of it in the PC's memory (slower, still works).
 */
export const PLAN_SCRIPT = `import json, os, sys
for k in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_DATASETS_OFFLINE"):
    os.environ[k] = "1"
job = json.load(open(sys.argv[1], encoding="utf-8"))
import torch
from transformers import AutoModelForImageTextToText, AutoProcessor
cuda = torch.cuda.is_available()
print("PLANNER LOADING", flush=True)
model = AutoModelForImageTextToText.from_pretrained(job["model"], dtype=torch.bfloat16, device_map="auto" if cuda else None)
proc = AutoProcessor.from_pretrained(job["model"])
msgs = [
    {"role": "system", "content": [{"type": "text", "text": job["system"]}]},
    {"role": "user", "content": [{"type": "text", "text": job["user"]}]},
]
inputs = proc.apply_chat_template(msgs, tokenize=True, add_generation_prompt=True, return_dict=True, return_tensors="pt").to(model.device)
print("PLANNER WRITING", flush=True)
with torch.inference_mode():
    out = model.generate(**inputs, max_new_tokens=int(job["max_new_tokens"]), do_sample=True, temperature=0.7, top_p=0.8, top_k=20)
text = proc.batch_decode(out[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0]
with open(job["out"], "w", encoding="utf-8") as f:
    f.write(text)
print("PLANNER DONE", flush=True)
`;

export interface TrainingSpec {
  name: string;
  datasetDir: string;
  outputDir: string;
  triggerWord: string;
  steps: number;
  /** A card with less than 16 GB: see OFFLOAD. */
  lowMemory?: boolean;
  /**
   * The image model's folder in the local download cache (hfSnapshot), for its tokenizer, text encoder
   * and VAE. Named by its repo id, transformers 5.5.3 can't load the tokenizer offline: it asks for a
   * tokenizer/config.json the repo doesn't have and, offline, treats that as an error.
   */
  basePath?: string;
  /** The training adapter's file in the local download cache. */
  adapterPath?: string;
}

/** A repo's downloaded folder in the Hugging Face cache under `hfHome` (as setup left it), or null. */
export function hfSnapshot(hfHome: string, repo: string, read: (f: string) => string | null): string | null {
  const dir = join(hfHome, 'hub', `models--${repo.replace('/', '--')}`);
  const ref = read(join(dir, 'refs', 'main'))?.trim();
  return ref && /^[0-9a-f]{40}$/.test(ref) ? join(dir, 'snapshots', ref) : null;
}

/**
 * Low-memory mode, for cards under 16 GB: AI Toolkit keeps the model's layers in the PC's normal memory and
 * moves each one to the graphics card only while it's used (layer offloading). Much slower, and learning
 * may still run out of memory, but it lets an 8 GB card try.
 */
const OFFLOAD = { layer_offloading: true, layer_offloading_transformer_percent: 1.0, layer_offloading_text_encoder_percent: 1.0 };

/** The AI Toolkit job that learns a personal model on a 16 GB card (quantised, low-VRAM mode). */
export function trainingJob(s: TrainingSpec) {
  return {
    job: 'extension',
    config: {
      name: s.name,
      process: [
        {
          type: 'diffusion_trainer',
          training_folder: s.outputDir,
          device: 'cuda',
          trigger_word: s.triggerWord,
          performance_log_every: 50,
          network: { type: 'lora', linear: 32, linear_alpha: 32 },
          save: { dtype: 'bf16', save_every: 100, max_step_saves_to_keep: 2, save_format: 'diffusers', push_to_hub: false },
          datasets: [
            {
              folder_path: s.datasetDir,
              default_caption: 'a photo of [trigger]',
              caption_ext: 'txt',
              caption_dropout_rate: 0.05,
              cache_latents_to_disk: true,
              resolution: s.lowMemory ? [512, 768] : [768, 1024],
              num_repeats: 1,
              flip_x: false,
            },
          ],
          train: {
            batch_size: 1,
            steps: s.steps,
            gradient_accumulation: 1,
            train_unet: true,
            train_text_encoder: false,
            gradient_checkpointing: true,
            noise_scheduler: 'flowmatch',
            optimizer: 'adamw8bit',
            timestep_type: 'weighted',
            content_or_style: 'balanced',
            optimizer_params: { weight_decay: 0.0001 },
            unload_text_encoder: false,
            cache_text_embeddings: false,
            lr: 0.0001,
            ema_config: { use_ema: false, ema_decay: 0.99 },
            dtype: 'bf16',
            skip_first_sample: true,
            disable_sampling: true,
          },
          model: {
            name_or_path: BASE_MODEL,
            ...(s.basePath ? { extras_name_or_path: s.basePath } : {}),
            arch: 'zimage:turbo',
            assistant_lora_path: s.adapterPath ?? `${TRAINING_ADAPTER_REPO}/${TRAINING_ADAPTER_FILE}`,
            quantize: true,
            qtype: 'qfloat8',
            quantize_te: true,
            qtype_te: 'qfloat8',
            low_vram: true,
            ...(s.lowMemory ? OFFLOAD : {}),
          },
          sample: {
            sampler: 'flowmatch',
            sample_every: 1_000_000,
            width: 1024,
            height: 1024,
            samples: [],
            neg: '',
            seed: 42,
            walk_seed: true,
            guidance_scale: 1,
            sample_steps: 8,
          },
        },
      ],
    },
    meta: { name: s.name, version: '1.0' },
  };
}

/** Where AI Toolkit writes the finished LoRA for a training job. */
export const trainedFile = (s: Pick<TrainingSpec, 'name' | 'outputDir'>) => join(s.outputDir, s.name, `${s.name}.safetensors`);

/** The resident image server (AI Toolkit's inference engine), bound to 127.0.0.1 with a token. */
export function engineJob(jobFolder: string, token: string) {
  return {
    job: 'extension',
    config: {
      name: 'photo_studio_engine',
      process: [{ type: 'InferenceEngine', device: 'cuda', engine: { job_folder: jobFolder, token, host: '127.0.0.1', port: 0 } }],
    },
  };
}

/** One image request to the inference engine. Turbo: 9 steps, no guidance. */
export function generateBody(p: { prompt: string; width: number; height: number; seed: number; loraFile: string | null; lowMemory?: boolean }) {
  return {
    wait: true,
    model: {
      arch: 'zimage',
      name_or_path: BASE_MODEL,
      quantize: true,
      qtype: 'qfloat8',
      quantize_te: true,
      qtype_te: 'qfloat8',
      low_vram: true,
      ...(p.lowMemory ? OFFLOAD : {}),
      loras: p.loraFile ? [{ path: p.loraFile, strength: 1.0 }] : [],
    },
    sample: { prompt: p.prompt, width: p.width, height: p.height, num_inference_steps: 9, guidance_scale: 1.0, seed: p.seed, output_ext: 'png' },
  };
}

export const CAPTION_PROMPT =
  'Describe the clothing, pose, framing, setting and lighting in this photo in one short sentence. ' +
  "Do not describe the person's face, hair, skin, body shape, age or identity.";

/** For tagging photos automatically: what's shown of the person, which way they face, expression, light. */
export const TAG_PROMPT =
  'Look at the main person in this photo. Answer with exactly these four lines, each with one choice from its list:\n' +
  'framing: close-up | waist-up | full-body\nangle: front | three-quarter | profile\nexpression: smiling | neutral\nlight: indoor | outdoor\n' +
  'close-up: the head and shoulders fill most of the photo. waist-up: the body shows down to about the waist or hips. ' +
  'full-body: most of the body shows, including the legs. front: facing the camera. profile: seen from the side.';

/** The tag groups: a photo has at most one tag from each. */
export const TAG_GROUPS = {
  framing: ['close-up', 'half-body', 'full-body'],
  angle: ['front', 'three-quarter', 'profile'],
  expression: ['natural-smile', 'neutral'],
  light: ['indoor-light', 'outdoor-light'],
} as const;

/** Reads the vision model's answer to TAG_PROMPT as photo tags (anything unclear is left out). */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  // Usually one answer per line; split before each label too, in case the lines were joined.
  const parts = text.toLowerCase().split(/\r?\n|(?=\b(?:framing|angle|expression|light)\s*[:=])/);
  for (const part of parts) {
    const m = part.match(/^\W*(framing|angle|expression|light)\W*[:=-]\s*(.+)$/);
    if (!m) continue;
    const key = m[1];
    const v = m[2].trim();
    // A model that repeats the choices ("close-up | waist-up") hasn't chosen.
    if (v.includes('|')) continue;
    const pick =
      key === 'framing'
        ? /full/.test(v) ? 'full-body' : /waist|half|mid|hip|torso/.test(v) ? 'half-body' : /close|head|shoulder|portrait/.test(v) ? 'close-up' : null
        : key === 'angle'
          ? /three|3\/4|quarter|angled/.test(v) ? 'three-quarter' : /profile|side/.test(v) ? 'profile' : /front|straight|camera/.test(v) ? 'front' : null
          : key === 'expression'
            ? /smil|laugh|grin/.test(v) ? 'natural-smile' : /neutral|serious|relaxed/.test(v) ? 'neutral' : null
            : /out/.test(v) ? 'outdoor-light' : /in/.test(v) ? 'indoor-light' : null;
    if (pick && !out.includes(pick)) out.push(pick);
  }
  return out;
}

/** Adds automatic tags to a photo's tags, never replacing one you chose: a group you've tagged stays yours. */
export function mergeTags(current: string[], detected: string[]): string[] {
  const out = [...current];
  for (const group of Object.values(TAG_GROUPS) as readonly (readonly string[])[]) {
    if (current.some((t) => group.includes(t))) continue;
    const found = detected.find((t) => group.includes(t));
    if (found) out.push(found);
  }
  return out;
}

export const DESCRIBE_PROMPT =
  'Describe only the physical appearance of the main person in this photo, for a photographer who must recognise them. ' +
  'Answer with exactly these lines, each "label: value", and write "unknown" when the photo does not show it:\n' +
  'gender: \nage: (approximate, e.g. late 40s)\nheight: (impression, e.g. tall, average)\nbuild: \nface: (shape, jaw, cheekbones)\n' +
  'eyes: (colour, shape, brows)\nhair: (colour, length, style, hairline)\nfacial hair: \nskin: (tone, texture, freckles, lines)\n' +
  'posture: \nfeatures: (glasses, tattoos, scars, other distinguishing details)';

/** AI Toolkit's Qwen3-VL captioner, run over a folder; it writes one .txt next to each photo. */
export function captionJob(folder: string, prompt: string, maxTokens: number, lowMemory = false) {
  return {
    job: 'extension',
    config: {
      name: 'photo_studio_caption',
      process: [
        {
          type: 'Qwen3VLCaptioner',
          device: 'cuda',
          caption: {
            model_name_or_path: VISION_MODEL,
            extensions: ['jpg', 'jpeg', 'png', 'webp'],
            path_to_caption: folder,
            caption_extension: 'txt',
            recaption: true,
            quantize: true,
            qtype: 'qfloat8',
            low_vram: lowMemory,
            max_res: lowMemory ? 640 : 768,
            max_new_tokens: maxTokens,
            caption_prompt: prompt,
          },
        },
      ],
    },
  };
}

const DESCRIBE_KEYS: Record<string, string> = {
  gender: 'gender',
  age: 'age',
  height: 'height',
  build: 'build',
  face: 'face',
  eyes: 'eyes',
  hair: 'hair',
  'facial hair': 'facialHair',
  skin: 'skin',
  posture: 'posture',
  features: 'features',
};

/** Parse one photo's "label: value" description. Unknowns and empty values are dropped. */
export function parseDescription(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*[-*]?\s*([a-z ]+?)\s*:\s*(.+)$/i.exec(line);
    if (!m) continue;
    const key = DESCRIBE_KEYS[m[1].toLowerCase().trim()];
    const value = m[2].replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
    if (!key || !value || /^(unknown|n\/a|none visible|not visible|not shown|unclear)\.?$/i.test(value)) continue;
    out[key] = value.slice(0, 200);
  }
  return out;
}

/**
 * Merge per-photo descriptions into one draft profile. Face details come from close-ups first, body
 * details from full-body photos first; otherwise the most common answer wins.
 */
export function mergeDescriptions(items: { framing: string | null; fields: Record<string, string> }[]): Record<string, string> {
  const faceKeys = new Set(['face', 'eyes', 'hair', 'facialHair', 'skin']);
  const bodyKeys = new Set(['height', 'build', 'posture']);
  const keys = new Set(items.flatMap((i) => Object.keys(i.fields)));
  const out: Record<string, string> = {};
  for (const k of keys) {
    const pref = faceKeys.has(k) ? 'close-up' : bodyKeys.has(k) ? 'full-body' : null;
    const preferred = pref ? items.filter((i) => i.framing === pref && i.fields[k]) : [];
    const pool = (preferred.length ? preferred : items.filter((i) => i.fields[k])).map((i) => i.fields[k]);
    const counts = new Map<string, number>();
    for (const v of pool) counts.set(v.toLowerCase(), (counts.get(v.toLowerCase()) ?? 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best) out[k] = pool.find((v) => v.toLowerCase() === best)!;
  }
  return out;
}

/** Training progress from AI Toolkit's progress bar ("…| 350/2500 […"). */
export function parseProgress(chunk: string, total: number): number | null {
  let last: number | null = null;
  for (const m of chunk.matchAll(/(\d+)\/(\d+)\s*\[/g)) {
    if (Number(m[2]) === total) last = Number(m[1]);
  }
  return last;
}

/** Plain-language stage from a line of setup or training output. */
export function stageFromLine(line: string): string | null {
  if (/Downloading .*Z-Image/i.test(line)) return 'Downloading the image model (about 25 GB)';
  if (/Downloading the training adapter/i.test(line)) return 'Downloading the training adapter';
  if (/Downloading .*Qwen/i.test(line)) return 'Downloading the photo-reading model (about 9 GB)';
  if (/Loading (transformer|text encoder|model|Qwen)/i.test(line)) return 'Loading the model onto the graphics card';
  if (/Quantiz/i.test(line)) return 'Preparing the model for a 16 GB card';
  if (/Caching latents/i.test(line)) return 'Reading your photos';
  if (/torch/i.test(line) && /install|download/i.test(line)) return 'Installing PyTorch for your graphics card';
  return null;
}

/** "1:13:05" or "02:20" from a progress bar, as "1 h 13 min" or "3 min". */
function barTime(t: string) {
  const parts = t.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  const sec = parts.reduce((a, n) => a * 60 + n, 0);
  if (sec < 60) return 'less than a minute';
  const min = Math.round(sec / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

const SIZE = /^([\d.]+)\s*([kMGT]?)i?B?$/;
const UNIT: Record<string, string> = { '': 'bytes', k: 'KB', M: 'MB', G: 'GB', T: 'TB' };

/**
 * A progress bar line (tqdm, as AI Toolkit and the model downloads print them) in plain words, e.g.
 * "Downloading diffusion_models: 3.7 of 9.9 GB (37%) · 44.5 MB/s · about 2 min left" or
 * "Step 360 of 3000 (12%) · about 1 h 13 min left". null if the line isn't a progress bar.
 */
export function describeBar(line: string): string | null {
  const m = line.match(/^(.*?):?\s*(\d{1,3})%\|[^|]*\|\s*([\d.]+\s*[kMGT]?i?B?)\/([\d.]+\s*[kMGT]?i?B?)\s*\[([\d:]+)<([\d:?]+)(?:,\s*([^\],]+))?/);
  if (!m) return null;
  const [, rawName, pct, done, total, , left, rate] = m;
  const a = done.match(SIZE);
  const b = total.match(SIZE);
  const remaining = left.includes('?') ? null : barTime(left);
  const tail = remaining ? ` · ${remaining === 'less than a minute' ? remaining : `about ${remaining}`} left` : '';
  if (a && b && (b[2] || /B/.test(total))) {
    const name = rawName.trim().split(/[\\/]/).filter(Boolean).slice(-2, -1)[0] ?? rawName.trim().split(/[\\/]/).pop() ?? '';
    const speed = rate && /B\/s/.test(rate) ? ` · ${rate.trim().replace(/([kMGT])B\/s/, ' $1B/s')}` : '';
    return `Downloading${name ? ` ${name.slice(0, 40)}` : ''}: ${Number(a[1])} of ${Number(b[1])} ${UNIT[b[2]] ?? 'bytes'} (${pct}%)${speed}${tail}`;
  }
  // AI Toolkit's own bar is named after the job (ps_…): those are learning steps.
  const what = !rawName.trim() || /^ps_/.test(rawName.trim()) ? 'Step' : rawName.trim().slice(0, 40);
  return `${what} ${done.trim()} of ${total.trim()} (${pct}%)${tail}`;
}
