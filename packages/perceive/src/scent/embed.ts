// Scent: a pinned local embedding model scores how close a label is to a goal in meaning.
// Deterministic: the same input gives the same score. onnxruntime-node runs with its memory arena off: an ONNX arena
// can take 15 GB. Files are fetched once from Hugging Face at a pinned commit into ~/.cache/homunc/models
// (HOMUNCULUS_MODELS moves it) and checked against their SHA-256 before every load.
import { Tokenizer } from '@huggingface/tokenizers';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface EmbeddingModel {
  id: string;
  revision: string;
  licence: string;
  pooling: 'mean' | 'cls';
  maxTokens: number;
  files: Record<string, string>;   // path in the repo → SHA-256
}

export const MODELS: Record<string, EmbeddingModel> = {
  'all-MiniLM-L6-v2': {
    id: 'sentence-transformers/all-MiniLM-L6-v2', revision: '1110a243fdf4706b3f48f1d95db1a4f5529b4d41', licence: 'Apache-2.0',
    pooling: 'mean', maxTokens: 256,
    files: {
      'tokenizer.json': 'be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037',
      'tokenizer_config.json': 'acb92769e8195aabd29b7b2137a9e6d6e25c476a4f15aa4355c233426c61576b',
      'onnx/model.onnx': '6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452',
    },
  },
  'bge-small-en-v1.5': {
    id: 'BAAI/bge-small-en-v1.5', revision: '5c38ec7c405ec4b44b94cc5a9bb96e735b38267a', licence: 'MIT',
    pooling: 'cls', maxTokens: 512,
    files: {
      'tokenizer.json': 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66',
      'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
      'onnx/model.onnx': '828e1496d7fabb79cfa4dcd84fa38625c0d3d21da474a00f08db0f559940cf35',
    },
  },
};

export const SCENT_MODEL = 'all-MiniLM-L6-v2';

export function modelsDir(): string {
  return process.env.DXTS_MODELS ?? process.env.HOMUNCULUS_MODELS ?? (existsSync(join(homedir(), '.cache', 'homunc', 'models')) ? join(homedir(), '.cache', 'homunc', 'models') : join(homedir(), '.cache', 'dxts', 'models'));
}

function modelDir(m: EmbeddingModel): string {
  return join(modelsDir(), `${m.id.replace('/', '--')}@${m.revision.slice(0, 12)}`);
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function modelFile(m: EmbeddingModel, path: string): Promise<Buffer> {
  const local = join(modelDir(m), path);
  let bytes: Buffer;
  try {
    bytes = await readFile(local);
  } catch {
    const url = `https://huggingface.co/${m.id}/resolve/${m.revision}/${path}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`scent model: ${res.status} fetching ${url}`);
    bytes = Buffer.from(await res.arrayBuffer());
    await mkdir(dirname(local), { recursive: true });
    await writeFile(`${local}.part`, bytes);
    await rename(`${local}.part`, local);
  }
  if (sha256(bytes) !== m.files[path]) throw new Error(`scent model: ${local} doesn't match its pinned SHA-256; delete it to fetch it again`);
  return bytes;
}

export interface Embedder {
  model: EmbeddingModel;
  embed(texts: string[]): Promise<Float32Array[]>;   // unit vectors
}

const loaded = new Map<string, Promise<Embedder>>();

export function embedder(name = SCENT_MODEL): Promise<Embedder> {
  let e = loaded.get(name);
  if (!e) { e = load(name); loaded.set(name, e); e.catch(() => loaded.delete(name)); }
  return e;
}

async function load(name: string): Promise<Embedder> {
  const m = MODELS[name];
  if (!m) throw new Error(`scent model: unknown ${name}; known: ${Object.keys(MODELS).join(', ')}`);
  const [tokJson, tokConfig, onnx] = await Promise.all(['tokenizer.json', 'tokenizer_config.json', 'onnx/model.onnx'].map((p) => modelFile(m, p)));
  const tokenizer = new Tokenizer(JSON.parse(tokJson!.toString('utf8')), JSON.parse(tokConfig!.toString('utf8')));
  // onnxruntime's telemetry uploader can abort the process as it exits (onnxruntime#33251): off before the library
  // loads.
  process.env.ORT_DISABLE_TELEMETRY ??= '1';
  const ort = await import('onnxruntime-node');
  const session = await ort.InferenceSession.create(onnx!, { enableCpuMemArena: false, intraOpNumThreads: 2, interOpNumThreads: 1 });
  // Released at exit (release is synchronous): a live session torn down at exit can abort with libc++abi's
  // "recursive_mutex lock failed" on macOS.
  process.once('exit', () => { void session.release().catch(() => undefined); });
  const cache = new Map<string, Float32Array>();

  const one = async (text: string): Promise<Float32Array> => {
    const hit = cache.get(text);
    if (hit) return hit;
    const enc = tokenizer.encode(text);
    let ids = enc.ids;
    if (ids.length > m.maxTokens) ids = [...ids.slice(0, m.maxTokens - 1), ids.at(-1)!];   // keep [SEP]
    const n = ids.length;
    const tensor = (v: number[]) => new ort.Tensor('int64', BigInt64Array.from(v, BigInt), [1, n]);
    const feeds: Record<string, InstanceType<typeof ort.Tensor>> = { input_ids: tensor(ids), attention_mask: tensor(ids.map(() => 1)) };
    if (session.inputNames.includes('token_type_ids')) feeds.token_type_ids = tensor(ids.map(() => 0));
    const out = await session.run(feeds);
    const hidden = (out.last_hidden_state ?? out[session.outputNames[0]!]!) as { data: Float32Array; dims: readonly number[] };
    const dim = hidden.dims[2]!;
    const v = new Float32Array(dim);
    if (m.pooling === 'cls') v.set(hidden.data.subarray(0, dim));
    else for (let t = 0; t < n; t++) for (let j = 0; j < dim; j++) v[j]! += hidden.data[t * dim + j]! / n;
    const norm = Math.hypot(...v) || 1;
    for (let j = 0; j < dim; j++) v[j]! /= norm;
    cache.set(text, v);
    return v;
  };

  return {
    model: m,
    // One at a time: no padding, so a text's vector doesn't depend on what it was batched with.
    async embed(texts) { const out: Float32Array[] = []; for (const t of texts) out.push(await one(t)); return out; },
  };
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

export async function scentScores(goal: string, labels: string[], name = SCENT_MODEL): Promise<number[]> {
  const e = await embedder(name);
  const [g] = await e.embed([goal]);
  const texts = labels.map((l) => l.trim());
  const vs = await e.embed(texts.filter(Boolean));
  let k = 0;
  return texts.map((t) => (t ? Math.round(cosine(g!, vs[k++]!) * 1000) / 1000 : 0));
}
