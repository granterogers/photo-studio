import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, patch } from './api';
import type { JobProgress } from '../../../shared/progress';

export interface Photo {
  id: string;
  sha256: string;
  original_filename: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  source: string;
  status: 'uploaded' | 'approved' | 'rejected';
  active: boolean;
  tags: string[];
  low_resolution: boolean;
  person_id: string;
  created_at: string;
  thumb_url: string;
  preview_url: string;
}

export interface Candidate {
  id: string;
  shot_id: string;
  version: number;
  engine_id: string;
  model_id: string;
  status: 'pending' | 'approved' | 'rejected';
  url: string;
  width: number;
  height: number;
  cost_usd: number;
  comparison_group_id: string | null;
  created_at: string;
  reject_reasons: string[];
  protected_verified: boolean | null;
  /** What's wrong with it, as told in the photo viewer or zoom view. */
  feedback?: { id: string; reasons: string[]; note: string }[];
}

export interface Job {
  id: string;
  shot_id: string;
  engine_id: string;
  model_id: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  estimated_cost_usd: number;
  comparison_group_id: string | null;
  created_at: string;
  /** Made on a website: what to give it (set while the job is 'waiting' for the image). */
  handoff?: { site: string; url: string; prompt: string; photoIds: string[] } | null;
  /** While being made: how far along it is and about how long until it's ready. */
  progress?: JobProgress | null;
}

export interface Shot {
  id: string;
  gallery_id: string;
  position: number;
  name: string;
  prompt: string;
  kind: 'portrait' | 'no_person';
  mode: 'new_scene' | 'edit_photo';
  aspect: 'square' | 'portrait' | 'landscape';
  quality: string;
  engine_id: string;
  primary_photo_id: string | null;
  supporting_photo_ids: string[];
  edit_source_photo_id: string | null;
  protect_regions: { x: number; y: number; w: number; h: number }[];
  person_id: string;
  framing: 'auto' | 'close-up' | 'half-body' | 'full-body';
  /** Its own light, camera, colour, expression and clothes, so a gallery's images differ. */
  look?: { light: string; camera: string; colour: string; expression?: string; clothes?: string } | null;
  candidates: Candidate[];
  jobs: Job[];
  status: 'approved' | 'pending' | 'generating' | 'waiting' | 'failed' | 'unknown' | 'missing';
}

export interface Gallery {
  id: string;
  name: string;
  slug: string;
  prompt: string;
  /** The prompt the gallery was made from, as typed (empty for galleries made shot by shot, or made before it was kept). */
  source_prompt?: string;
  /** A language model is planning each photo (decision 102): its images wait until it's done. */
  plan_status?: 'waiting' | 'running' | null;
  plan_engine?: 'local' | 'gemini' | null;
  /** What planned the photos: 'local', 'gemini', or 'rules' when the planner couldn't (plan_error says why). */
  planned_by?: 'local' | 'gemini' | 'rules' | null;
  plan_error?: string | null;
  created_at: string;
  shot_count?: number;
  finished_count?: number;
  pending_count?: number;
  /** Shots with an image made. */
  made_count?: number;
}

export interface EngineInfo {
  id: string;
  label: string;
  provider: string;
  config: {
    engine_id: string;
    enabled: boolean;
    model_id: string;
    draft_model_id: string | null;
    default_aspect: string;
    default_quality: string;
    prompt_adapter: string;
    max_concurrency: number;
    pricing: Record<string, number>;
    extra?: Record<string, unknown>;
  };
  models: { id: string; label: string; role: string }[];
  capabilities: { maxReferenceImages: number; maxPersonReferences: number; sizes: string[]; qualities: string[]; costModel: string; supportsMask: boolean };
  keyConfigured: boolean;
}

export interface Bootstrap {
  version: string;
  settings: { default_engine: string; monthly_cap_usd: number | null; guidance_dismissed: boolean };
  uiState: Record<string, any>;
  photos: { approved: number; active: number; awaiting: number; maxActive: number };
  pendingCandidates: number;
  finishedCount: number;
  monthSpend: number;
  unread: number;
  people: { id: string; name: string }[];
  setup: { keys: number; local_ai: string; galleries: number; photos: number };
}

export interface PersonalModel {
  id: string;
  person_id: string;
  status: 'queued' | 'training' | 'ready' | 'failed' | 'cancelled' | 'interrupted';
  stage: string | null;
  /** What exactly is happening now (a download's size and speed, a step count). */
  detail: string | null;
  /** Why it hasn't started yet, while queued. */
  waiting: string | null;
  /** The last lines of output, for "Show details". */
  log_tail: string;
  updated_at: string;
  error_message: string | null;
  steps: number;
  progress_step: number;
  photo_ids: string[];
  in_use: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface Person {
  id: string;
  name: string;
  is_self: boolean;
  trigger_word: string;
  profile: Record<string, string>;
  /** Man or woman as read from their photos (decision 105); profile.gender, if set, comes first. */
  detected_gender?: 'man' | 'woman' | null;
  gender_check?: 'running' | 'done' | 'failed' | null;
  profile_sentence: string;
  completeness: { filled: number; total: number };
  photo_count: number;
  approved_count: number;
  body_count: number;
  active_count: number;
  models: PersonalModel[];
  /** Filling the profile in from photos: how it went. */
  profile_auto: { status?: 'running' | 'done' | 'failed' | 'skipped'; at?: string; provider?: string; photos?: number; cost?: number; error?: string; filled?: number };
  /** The online engine that can fill profiles in (null: no OpenAI or Google key). */
  auto_profile_provider: string | null;
}

export interface LocalAiStatus {
  available: boolean;
  simulated: boolean;
  reason: string | null;
  gpu: { name: string; memoryMb: number; driver: string | null } | null;
  gpuCheck: { ok: boolean; canTry?: boolean; message: string } | null;
  downloadGb: number;
  status: 'not_installed' | 'queued' | 'installing' | 'ready' | 'failed' | 'cancelled' | 'removing';
  stage: string | null;
  /** What exactly is happening now (a download's size and speed). */
  detail: string | null;
  error_message: string | null;
  log_tail: string;
  installed_version: string | null;
  describe_person_id: string | null;
  describe_status: 'queued' | 'running' | 'done' | 'failed' | null;
  describe_error: string | null;
  describe_result: { personId: string; draft: Record<string, string>; photos: number } | null;
  training: { id: string; person_id: string; person_name: string; status: string; stage: string | null; progress_step: number; steps: number; started_at: string | null } | null;
  /** The download learning needs, done on its own beforehand (learning then needs no internet). */
  learnFiles: {
    ready: boolean;
    done: number;
    total: number;
    status: null | 'queued' | 'downloading' | 'paused' | 'done' | 'failed';
    detail: string | null;
    error: string | null;
  };
}

export const usePeople = () =>
  useQuery({
    queryKey: ['people'],
    queryFn: async () => (await get<{ people: Person[] }>('/api/people')).people,
    refetchInterval: (q) =>
      q.state.data?.some((p) => p.profile_auto?.status === 'running' || p.models.some((m) => m.status === 'queued' || m.status === 'training')) ? 3000 : false,
  });

export interface UpdateState {
  current: string;
  latest: string | null;
  available: boolean;
  status: 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'preparing' | 'ready' | 'failed' | 'installing';
  downloadedBytes: number;
  totalBytes: number;
  notes: string | null;
  url: string | null;
  publishedAt: string | null;
  checkedAt: string | null;
  error: string | null;
  canInstall: boolean;
  /** Ready, and waiting to install itself until this is done (images being made, say). */
  waitingFor?: string | null;
}

/** Is there a newer Photo Studio? Checked by the server hourly; this only reads what it found. */
export const useUpdates = () =>
  useQuery({
    queryKey: ['updates'],
    queryFn: () => get<UpdateState>('/api/updates'),
    refetchInterval: (q) => (['checking', 'downloading'].includes(q.state.data?.status ?? '') ? 1000 : 60_000),
  });

export const useLocalAi = () =>
  useQuery({
    queryKey: ['local-ai'],
    queryFn: () => get<LocalAiStatus>('/api/local-ai'),
    refetchInterval: (q) => {
      const d = q.state.data;
      return d &&
        (['queued', 'installing', 'removing'].includes(d.status) || ['queued', 'running'].includes(d.describe_status ?? '') || d.training || ['queued', 'downloading'].includes(d.learnFiles?.status ?? ''))
        ? 2500
        : 30_000;
    },
  });

export const useBootstrap = () => useQuery({ queryKey: ['bootstrap'], queryFn: () => get<Bootstrap>('/api/bootstrap'), refetchInterval: 15_000 });
export const usePhotos = () => useQuery({ queryKey: ['photos'], queryFn: async () => (await get<{ photos: Photo[] }>('/api/photos')).photos, staleTime: 60_000 });
export const useGalleries = () => useQuery({ queryKey: ['galleries'], queryFn: async () => (await get<{ galleries: Gallery[] }>('/api/galleries')).galleries });
export interface PendingItem { id: string; shot_id: string; gallery_id: string; engine_id: string; version: number; gallery_name: string; shot_name: string }
/** Candidates waiting for a decision, in gallery and shot order. */
export const usePending = () =>
  useQuery({ queryKey: ['pending'], queryFn: async () => (await get<{ candidates: PendingItem[] }>('/api/candidates/pending')).candidates, refetchInterval: 15_000 });
export const useEngines = () => useQuery({ queryKey: ['engines'], queryFn: async () => (await get<{ engines: EngineInfo[] }>('/api/engines')).engines, staleTime: 60_000 });

export const useGallery = (id: string | undefined) =>
  useQuery({
    queryKey: ['gallery', id],
    enabled: !!id,
    queryFn: () => get<{ gallery: Gallery; shots: Shot[] }>(`/api/galleries/${id}`),
    // While an image is being made, or waits to be brought back from a website (the website window can hand it back).
    refetchInterval: (q) =>
      q.state.data?.gallery.plan_status || q.state.data?.shots.some((s) => s.status === 'generating' || s.status === 'waiting') ? 2000 : false,
  });

/** UI collapse state etc. is stored server-side so it follows you across devices. */
export function useUiState() {
  const qc = useQueryClient();
  const boot = useBootstrap();
  const m = useMutation({
    mutationFn: (p: Record<string, unknown>) => patch('/api/ui-state', p),
    onMutate: (p) => {
      qc.setQueryData<Bootstrap>(['bootstrap'], (b) => (b ? { ...b, uiState: { ...b.uiState, ...p } } : b));
    },
  });
  return [boot.data?.uiState ?? {}, (p: Record<string, unknown>) => m.mutate(p)] as const;
}

export function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: string[][]) => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: k })));
}
