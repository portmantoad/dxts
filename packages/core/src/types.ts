
export type Mod = -3 | -2 | -1 | 0 | 1 | 2 | 3;
export type Region = 'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right'
                   | 'bottom-left' | 'bottom' | 'bottom-right';

export interface Report {          // never sent to the model
  name: string;
  bio: string;
  basis: string;
}

export interface Archetype {
  id: string;
  report: Report;
  context: string;                  // 1-2 behavioural sentences; no age, disability or demographics
  domainKnowledge: Mod;
  knowledge: {
    familiar: string[];
    unfamiliar: string[];
    habits: Habit[];
    software?: string[];            // kinds of software whose icon conventions they know: 'image editor'
  };
  timePressure: number;             // divides the profile's secondsPerPatience: 1 default, 2 in a hurry
  setup?: { storageState?: string; fixture?: string };
  profile?: Record<string, string>;
  goals: string[];
  source: 'code' | 'description' | 'manual';
  unconfirmed?: true;
}

export interface AbilityProfile {
  id: string;
  report: Report;
  voice: string;                    // 1-2 behavioural sentences; no age, disability or demographics
  stats: {
    perception: Mod;
    patience: number;               // hit points, usually 6-20
    techFluency: Mod;
  };
  readingMode: 'skim' | 'normal' | 'thorough';
  readingWpm?: number;              // normal reading speed (MNREAD-like); the modes scale from it
  attention: {
    fixationsPerGlance: number;
    secondsPerPatience: number;
    satisficeAt?: number;
    fovea?: boolean;                // false: everything in view is legible (the baseline). Default true
  };
  senses: {
    vision: 'typical' | 'blurredVision' | 'reducedContrast' | 'protanopia'
          | 'deuteranopia' | 'tritanopia' | 'achromatopsia' | 'screenReader'
          | 'snapshot';
    acuity: number;
    viewingDistanceCm: number;
    zoom: number;
    viewport: { width: number; height: number; touch: boolean };
    input: 'mouse' | 'keyboard' | 'touch';
    device?: { kind: 'phone'; scale: number; cssPxMm: number };   // device pixels per CSS px, and a CSS px's size
                                    // on its screen in mm (a desktop's is 0.265)
    speechWpm?: number;             // 300 default, up to 450 for an expert
  };
  agent?: {                         // its budget is tokens and turns, not time
    snapshotTokens: number;         // tokens; a snapshot is cut there, as agent harnesses cut them
    tokenBudget: number;            // snapshot tokens over the whole run
  };
  habits?: Habit[];
  temperament: {
    errorMultiplier: number;
    waitMultiplier: number;
  };
}

export interface Habit {
  text: string;
  lookFirst?: Region;
}

export type Necessity = 'must' | 'want' | 'browse';
export const NECESSITY: Record<Necessity, number> = { must: 1.5, want: 1, browse: 0.6 };

export interface Task {
  id: string;
  prompt: string;
  scentGoal?: string;               // 100-200 words, in user language
  startUrl: string;
  setup?: {
    storageState?: string;
    fixture?: string;
    paths?: string[];               // the only folders the app may open or write (the path fence)
    block?: string[];               // request paths refused: endpoints with effects outside the browser
    localStorage?: Record<string, string>;
    sessionStorage?: Record<string, string>;
    window?: { width: number; height: number };   // the browser window in screen px, over the profile's: a side panel's
    microphone?: boolean;           // a fake microphone, granted (the browser's own prompt is
                                    // not something a persona can see)
    loginUrl?: string;              // opened in their own tab before the start page, off the clock
    appPath?: string;
  };
  success?: SuccessCheck;           // run by the harness, never judged by a model
  checkpoints?: Checkpoint[];
  sideEffects?: SuccessCheck[];     // must stay false
  keyElements?: string[];
  necessity?: Necessity;           // 'want' if unset
  expectedWaitSec?: number;         // a wait this long is expected: only longer is frustrating
  seesPictures?: true;              // a look also shows the model a crop of the persona view,
                                    // for goals judged by eye
  maxActions: number;               // a target; a persona's run stops only at 4 times it (BACKSTOP)
  timeBudgetSec?: number;
  source?: 'code' | 'description' | 'manual';
  unconfirmed?: true;
  unsupported?: true;               // init found no way to check it: a finding, never run
  openEnded?: true;                 // a creative app has no "done" moment: a run that reaches its
                                    // check succeeded, whether or not the persona then stopped
  endAtSuccess?: true;              // success when its check passes: what follows is out of the test's
                                    // scope
}

// Any reasonable way of doing the step should pass it, not only the builder's.
export interface Checkpoint { id: string; label: string; check: SuccessCheck }

// `url.matches` is a regular expression tested against the page's full URL.
export type SuccessCheck =
  | { kind: 'url'; matches: string }
  | { kind: 'dom'; selector: string; text?: string }
  // URL matches `request`, body every `body` pattern (case-insensitive), answered below 400 or with `status`. For
  // outcomes the page only sends somewhere.
  | { kind: 'api'; request: string; method?: string; body?: string | string[]; status?: number }
  | { kind: 'state'; expression: string }   // a JavaScript expression run in the page, true for success
  | { kind: 'screen'; id?: string; label?: string; text?: string }   // an element in the accessibility tree with this identifier, label or text
  | { kind: 'all' | 'any'; checks: SuccessCheck[] };

// Experimental, off by default. `turn` is the default rule for expectation damage.
export interface PatienceOptions {
  recovery?: boolean;
  expectationDamage?: 'turn' | 'page' | 'clicks';
  persist?: boolean;                // persistence mode: never gives up, friction ranked
  persistCap?: number;              // 30 by default
}

export interface Suite {
  baseUrl: string;
  jargon: string[];
  archetypes: string[];
  abilities: string[];              // the baseline is added automatically
  behaviour?: { archetype: string; abilities: string[] }[];   // default: all
  patience?: PatienceOptions;
  models: string[];
  seeds: number;
  regression?: { maxSeeds: number; unstable: string[] };
  design?: {                        // palette and spacing default to :root custom properties
    maxFontSizes?: number;
    typeScale?: number[];
    palette?: string[];
    spaceScale?: number[];
  };
}

export interface Importance { feature: string; importance: number; use: number; byArchetype: Record<string, { matters: number; use: number }> }
