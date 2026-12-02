import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, patch } from './api';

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
  candidates: Candidate[];
  jobs: Job[];
  status: 'approved' | 'pending' | 'generating' | 'failed' | 'unknown' | 'missing';
}

export interface Gallery {
  id: string;
  name: string;
  slug: string;
  prompt: string;
  created_at: string;
  shot_count?: number;
  finished_count?: number;
  pending_count?: number;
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
}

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
    refetchInterval: (q) => (q.state.data?.shots.some((s) => s.status === 'generating') ? 2000 : false),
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
