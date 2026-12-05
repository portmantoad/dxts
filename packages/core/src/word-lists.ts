// Word lists for the words report: what to call things on screens.
// Sources:
// - GOV.UK's "Words to avoid" and its A to Z style guide's interface entries. Crown copyright, Open Government Licence
//   v3.0; reproduced with attribution.
// - A list on the principles of ASD-STE100 Simplified Technical English. ASD-STE100 is ASD's copyright; its dictionary
//   is not reproduced here.
// - Groups of words for one idea: a screen should use one throughout.

export interface Avoid { word: string; use: string; unless?: string; source: 'GOV.UK' | 'homunculus' }

export const GOVUK_AVOID: Avoid[] = ([
  ['agenda', 'plan', 'for a meeting'], ['advance', 'improve, or something more specific'], ['collaborate', 'work with'],
  ['combat', 'solve, fix', 'military'], ['commit', 'plan to, followed by a specific verb'], ['pledge', 'plan to, followed by a specific verb'],
  ['counter', 'prevent'], ['deliver', 'make, create, provide', 'post, pizzas or services'], ['deploy', 'use, build, create', 'military or software'],
  ['dialogue', 'spoke to, discussion'], ['disincentivise', 'discourage, deter'], ['empower', 'allow, give permission'],
  ['facilitate', 'say how you help: run, for a workshop'], ['focus', 'work on, concentrate on'], ['foster', 'encourage, help', 'children'],
  ['impact', 'have an effect on, influence', 'a collision'], ['incentivise', 'encourage, motivate'], ['initiate', 'start, begin'],
  ['key', 'important, or nothing', 'it unlocks something'], ['land', 'get, achieve', 'aircraft'], ['leverage', 'influence, use', 'finance'],
  ['liaise', 'work with'], ['overarching', 'usually not needed'], ['progress', 'work on, develop'], ['promote', 'recommend, support', 'adverts or careers'],
  ['robust', 'well thought out, comprehensive', 'a sturdy object'], ['streamline', 'simplify'], ['tackle', 'stop, solve, deal with', 'sport or fishing'],
  ['transform', 'say what is changing'], ['utilise', 'use'], ['drive', 'create, cause, encourage'], ['hub', 'website, service'],
  ['portal', 'website, service', 'part of a name'], ['click', 'select'], ['login', 'sign in'], ['log in', 'sign in'], ['screen', 'page'],
] as [string, string, string?][]).map(([word, use, unless]) => ({ word, use, ...(unless ? { unless } : {}), source: 'GOV.UK' as const }));

export const PLAIN_UI: Avoid[] = ([
  ['tap', 'select'], ['press', 'select'], ['commence', 'start'], ['begin', 'start'], ['submit', 'send'], ['dispatch', 'send'],
  ['purchase', 'buy'], ['remit', 'pay'], ['remittance', 'payment'], ['obtain', 'get'], ['acquire', 'get'], ['assistance', 'help'],
  ['utilize', 'use'], ['approximately', 'about'], ['regarding', 'about'], ['prior', 'before'], ['terminate', 'end, stop'],
  ['modify', 'change'], ['amend', 'change'], ['deliverables', 'files'], ['assets', 'files'], ['retrieve', 'get, find'],
  ['proceed', 'continue'], ['additional', 'more, other'], ['request', 'ask for'], ['indicate', 'say, show'], ['sufficient', 'enough'],
  ['revision', 'change'], ['mockup', 'design'], ['handover', 'files, delivery'], ['scope', 'what you get, the work'],
] as [string, string][]).map(([word, use]) => ({ word, use, source: 'homunculus' as const }));

export const SYNONYM_GROUPS: string[][] = [
  ['agreement', 'contract', 'terms'], ['files', 'downloads', 'deliverables', 'assets'], ['invoice', 'bill'],
  ['approve', 'okay', 'sign off'], ['comment', 'note', 'feedback'], ['round', 'revision', 'version'],
  ['sign in', 'log in', 'login'], ['delete', 'remove'], ['send', 'submit'], ['start', 'begin'], ['customer', 'client'],
  ['project', 'job'], ['design', 'mockup', 'draft', 'proof'],
];
