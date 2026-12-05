// Direct in-process runner for persona, first-click, and canary runs.
import { TurnSchema } from '@dxts/core/brief.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { RunStore } from './runs.ts';

export async function drivePersona(store: RunStore, runId: string, complete: Complete, maxTurns?: number): Promise<string[]> {
  const models: string[] = [];
  let shown = store.begin(runId), images: string[] = [];
  maxTurns ??= store.turnLimit(runId);
  for (let i = 0; i < maxTurns; i++) {
    const user = i === 0 ? shown : `${store.memoryFor(runId)}\n\n${shown}`;
    const { value, model } = await complete({ system: store.systemFor(runId), user, ...(images.length ? { images } : {}), schema: TurnSchema, run: runId });
    models.push(model);
    store.get(runId).models = [...models];
    shown = await store.act(runId, value);
    images = store.imagesFor(runId);
    if (store.get(runId).status === 'done') break;
  }
  return models;
}
