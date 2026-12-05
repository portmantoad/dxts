// A persona's looking on one page: the opening glance, then deliberate looks it asks for. Time runs on the simulated
// clock.
import type { AbilityProfile, Archetype, Region as Region9 } from '@dxts/core/types.ts';
import { glance, saliences, type Fixation, type Point, type Rect } from './attention/glance.ts';
import { Chances, mulberry32, seedFrom } from '@dxts/core/chance.ts';
import type { PageExtract, PerceivedElement } from './perceive/extract.ts';
import { newMarks, region9, sheetObservation, type Marks, type Observation } from './perceive/observe.ts';
import { legibleUnits, perceiveGlance, type PageMemory, type Perceived } from './perceive/perceive.ts';
import { aimPoints, bandOrder, inBand, regionsFrom, regionsPhrase, USEFUL_FIELD_DEG } from './view.ts';
import { KLM } from '@dxts/core/clock.ts';
import { viewingOf } from './attention/visual-field.ts';

export const FIXATION_SEC = KLM.fixation;
export const DECIDE_SEC = KLM.decide;      // the KLM mental operator, once per turn
function regionCentre(region: Region9, v: Rect): Point {
  const col = region.endsWith('left') || region === 'left' ? 0 : region.endsWith('right') || region === 'right' ? 2 : 1;
  const row = region.startsWith('top') ? 0 : region.startsWith('bottom') ? 2 : 1;
  return { x: v.x + (col + 0.5) * v.width / 3, y: v.y + (row + 0.5) * v.height / 3 };
}

export class LookSession {
  readonly viewport: Rect;
  readonly fixations: Fixation[] = [];
  readonly memory: PageMemory = new Map();
  readonly marks: Marks = newMarks();
  seconds = 0;
  private readonly chances: Chances;
  private readonly random: () => number;
  private readonly viewing;
  private last?: { perceived: Perceived[]; fixations: Fixation[]; firstLegibleAt: Map<number, number> };

  constructor(readonly page: PageExtract, readonly ability: AbilityProfile, readonly archetype: Archetype,
    readonly jargon: string[], seed: string) {
    this.viewport = { x: page.scroll.x, y: page.scroll.y, width: page.viewport.width, height: page.viewport.height };
    this.viewing = viewingOf(ability);
    this.chances = new Chances(seedFrom(seed, 'dice'));   // name kept so seeds repeat
    this.random = mulberry32(seedFrom(seed, 'scanpath'));
  }

  private known(): number {
    let n = 0;
    for (const m of this.memory.values()) n += m.legibleWords.size + (m.detected ? 1 : 0);
    return n;
  }

  private perceive(fixations: Fixation[], secondChanceNear?: Point): void {
    const { page, ability, archetype, jargon } = this;
    const perceived = perceiveGlance({ elements: page.elements, fixations, viewport: this.viewport, viewing: this.viewing, ability,
      archetype, jargon, chances: this.chances, memory: this.memory,
      ...(secondChanceNear ? { secondChanceNear: { point: secondChanceNear, radiusDeg: USEFUL_FIELD_DEG } } : {}) });
    const before = new Set(this.last?.perceived.filter((p) => p.zone === 'legible' || p.zone === 'partial').map((p) => p.id) ?? []);
    const inView = page.elements.filter((e) => perceived[e.id]!.zone !== 'offscreen');
    const firstLegibleAt = new Map<number, number>();
    fixations.forEach((f, i) => {
      for (const el of inView) {
        if (!firstLegibleAt.has(el.id) && !before.has(el.id) && legibleUnits(el, inView, [f], this.viewing, ability.senses.acuity).length) firstLegibleAt.set(el.id, i);
      }
    });
    this.last = { perceived, fixations, firstLegibleAt };
  }

  private glanceFrom(newPage: boolean, count: number): Fixation[] {
    const lookFirst = [...this.archetype.knowledge.habits, ...(this.ability.habits ?? [])].find((h) => h.lookFirst)?.lookFirst;
    const read = [...this.memory].flatMap(([id, m]) => (m.legibleWords.size >= Math.max(1, this.page.elements[id]!.words.length) ? [id] : []));
    return glance({ elements: this.page.elements, viewport: this.viewport, viewing: this.viewing, count, newPage,
      previous: this.fixations, read, ...(newPage && lookFirst ? { lookFirst } : {}), random: this.random });
  }

  start(): void {
    const fx = this.glanceFrom(true, this.ability.attention.fixationsPerGlance);
    this.fixations.push(...fx);
    this.seconds += fx.length * FIXATION_SEC;
    this.perceive(fx);
  }

  private aimAt(el: PerceivedElement): Point[] {
    return aimPoints(el, this.memory.get(el.id)?.legibleWords ?? new Set<number>());
  }

  look(target: { elementId?: number; text?: string }): { fruitless: boolean; where: string } | null {
    let points: Point[] | null = null, where = '';
    if (target.elementId !== undefined) {
      points = this.aimAt(this.page.elements[target.elementId]!);
      where = 'it';
    } else if (target.text) {
      const regions = regionsFrom(target.text);
      if (regions.length) {
        where = regionsPhrase(regions);
        // A look at a region lands on its most salient element, at its first unread word. Only an empty region leaves
        // the eye at its centre.
        const sal = saliences(this.page.elements);
        points = regions.map((region) => {
          const inRegion = this.page.elements.filter((e) => {
            const c = { x: e.box.x + e.box.width / 2, y: e.box.y + e.box.height / 2 };
            return c.y >= this.viewport.y && c.y < this.viewport.y + this.viewport.height && inBand(region9(c, this.viewport), region);
          });
          const unreadFirst = (e: PerceivedElement) => (this.memory.get(e.id)?.legibleWords.size ?? 0) < Math.max(1, e.words.length) ? 1 : 0;
          const pick = inRegion.sort((a, b) => unreadFirst(b) - unreadFirst(a) || bandOrder(region, regionCentre(region, this.viewport), a, b, sal))[0];
          return pick ? this.aimAt(pick)[0]! : regionCentre(region, this.viewport);
        });
      }
    }
    if (!points) return null;
    const before = this.known();
    const looks: Fixation[] = points.map((p) => ({ ...p, reason: 'look' }));
    this.fixations.push(...looks);
    const onward = this.glanceFrom(false, this.ability.attention.fixationsPerGlance);
    this.fixations.push(...onward);
    this.seconds += DECIDE_SEC + (looks.length + onward.length) * FIXATION_SEC;
    this.perceive([...looks, ...onward], points[0]);
    return { fruitless: this.known() === before, where };
  }

  observation(): Observation {
    const p = this.ability.stats.patience;
    return sheetObservation({ title: this.page.title, elements: this.page.elements, perceived: this.last!.perceived,
      fixations: this.last!.fixations, firstLegibleAt: this.last!.firstLegibleAt, viewport: this.viewport, marks: this.marks,
      secondsOnPage: this.seconds, feeling: `fine (Patience ${p}/${p})` });
  }
}
