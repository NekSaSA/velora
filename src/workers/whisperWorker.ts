/// <reference lib="webworker" />

interface TranscribeRequest {
  type: 'transcribe';
  id: number;
  videoId: string;
  startMs: number;
  endMs: number;
  pcm: Float32Array;
  language?: string;
}

interface InitRequest {
  type: 'init';
}

type WorkerInMessage = TranscribeRequest | InitRequest;

type AsrFn = (
  audio: Float32Array,
  opts?: Record<string, unknown>
) => Promise<{ text?: string } | Array<{ text?: string }>>;

let asrPipeline: AsrFn | null = null;
let loadingPromise: Promise<AsrFn> | null = null;
let processing = false;
const queue: TranscribeRequest[] = [];

const HALLUCINATION_PATTERNS: RegExp[] = [
  /^\s*\[?\s*(blank_audio|music|applause|laughter|silence|музыка|аплодисменты|смех|тишина)\s*\]?\s*$/i,
  /^\s*\((music|applause|laughter|музыка|смех)\)\s*$/i,
  /^\s*(thank you for watching|thanks for watching|спасибо за просмотр|субтитры создавал|subtitles by|подписывайтесь на канал)[.!…\s]*$/i,
  /^[.\s,!?♪♫-]+$/,
];

function isHallucination(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 2) return true;
  for (const re of HALLUCINATION_PATTERNS) {
    if (re.test(clean)) return true;
  }
  return false;
}

async function ensurePipeline(): Promise<AsrFn> {
  if (asrPipeline) return asrPipeline;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    (self as DedicatedWorkerGlobalScope).postMessage({
      type: 'progress',
      percent: 0,
      status: 'Загрузка движка AI-субтитров…',
    });

    const cdnUrl = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0';
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const mod = await import(/* @vite-ignore */ cdnUrl);
    const { env, pipeline } = mod as {
      env: { allowLocalModels: boolean; useBrowserCache: boolean };
      pipeline: (
        task: string,
        model: string,
        opts: Record<string, unknown>
      ) => Promise<AsrFn>;
    };

    env.allowLocalModels = false;
    env.useBrowserCache = true;

    const pipe = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny', {
      dtype: 'q8',
      progress_callback: (info: { status?: string; progress?: number; file?: string }) => {
        if (typeof info?.progress === 'number') {
          const pct = Math.max(0, Math.min(100, Math.round(info.progress)));
          (self as DedicatedWorkerGlobalScope).postMessage({
            type: 'progress',
            percent: pct,
            status: `Загрузка AI-модели Whisper ${pct}%…`,
          });
        }
      },
    });

    asrPipeline = pipe;
    (self as DedicatedWorkerGlobalScope).postMessage({ type: 'ready' });
    return pipe;
  })().catch((err) => {
    loadingPromise = null;
    const msg = err instanceof Error ? err.message : String(err);
    (self as DedicatedWorkerGlobalScope).postMessage({ type: 'error', message: msg });
    throw err;
  });

  return loadingPromise;
}

async function drainQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    while (queue.length > 0) {
      const req = queue.shift()!;
      try {
        const pipe = await ensurePipeline();
        const opts: Record<string, unknown> = {
          chunk_length_s: 10,
          return_timestamps: false,
        };
        if (req.language && req.language !== 'auto') {
          opts.language = req.language;
        }
        const raw = await pipe(req.pcm, opts);
        const text = Array.isArray(raw)
          ? raw.map((x) => x?.text || '').join(' ').trim()
          : (raw?.text || '').trim();

        if (text && !isHallucination(text)) {
          (self as DedicatedWorkerGlobalScope).postMessage({
            type: 'result',
            id: req.id,
            videoId: req.videoId,
            startMs: req.startMs,
            endMs: req.endMs,
            text,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (asrPipeline) {
          (self as DedicatedWorkerGlobalScope).postMessage({
            type: 'error',
            message: msg,
          });
        }
      }
    }
  } finally {
    processing = false;
  }
}

self.addEventListener('message', (ev: MessageEvent<WorkerInMessage>) => {
  const data = ev.data;
  if (!data) return;
  if (data.type === 'init') {
    void ensurePipeline().catch(() => {});
    return;
  }
  if (data.type === 'transcribe') {
    // Keep queue bounded to max 2 chunks so live subtitles never lag behind playback
    if (queue.length >= 2) {
      queue.shift();
    }
    queue.push(data);
    void drainQueue();
  }
});
