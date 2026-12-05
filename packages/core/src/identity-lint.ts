// Anything the persona model sees is checked for ages, life stages, diagnoses, disabilities, gender, ethnicity and
// nationality; a match blocks the run. Report fields (name, bio, basis) are never sent, so they are not checked.
// Colour words such as "black" and "white" are left out because interfaces are described with them.

const AGE = [
  /\b\d{1,3}[-\s]?(?:years?|yrs?)[-\s]?old\b/i,
  /\baged?\s+\d{1,3}\b/i,
  /\bin (?:his|her|their) (?:twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\b/i,
  /\b(?:teens|twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\b/i,
];

const TERMS: Record<string, string[]> = {
  'life stage': ['retired', 'retiree', 'pensioner', 'elderly', 'senior citizen', 'old age', 'teenager', 'teen', 'child',
    'kid', 'toddler', 'grandmother', 'grandfather', 'grandma', 'grandpa', 'granny', 'mum', 'mom', 'mother', 'father',
    'dad', 'millennial', 'boomer', 'gen z'],
  'diagnosis or disability': ['blind', 'deaf', 'dyslexic', 'dyslexia', 'autistic', 'autism', 'adhd', 'glaucoma',
    'cataract', 'cataracts', 'macular', 'amd', 'retinopathy', 'diabetic', 'colorblind', 'colourblind', 'color blind',
    'colour blind', 'deuteranopia', 'deuteranope', 'protanopia', 'tritanopia', 'low vision', 'visually impaired',
    'impairment', 'disabled', 'disability', 'wheelchair', 'parkinson', "parkinson's", 'tremor', 'arthritis',
    'dementia', 'alzheimer', "alzheimer's", 'stroke', 'aphasia', 'neurodivergent', 'handicapped'],
  'gender': ['woman', 'women', 'man', 'men', 'female', 'male', 'girl', 'boy', 'lady', 'gentleman', 'she', 'her', 'hers',
    'herself', 'he', 'him', 'his', 'himself'],
  'ethnicity or nationality': ['asian', 'hispanic', 'latino', 'latina', 'latinx', 'african', 'european', 'american',
    'british', 'english', 'french', 'german', 'italian', 'spanish', 'chinese', 'indian', 'japanese', 'korean',
    'mexican', 'brazilian', 'russian', 'arab', 'jewish', 'muslim', 'christian', 'immigrant', 'caucasian'],
};

export interface IdentityHit { field: string; word: string; category: string }

export function identityHits(fields: Record<string, string>): IdentityHit[] {
  const hits: IdentityHit[] = [];
  for (const [field, text] of Object.entries(fields)) {
    for (const re of AGE) {
      const m = text.match(re);
      if (m) hits.push({ field, word: m[0], category: 'age' });
    }
    const lower = text.toLowerCase();
    for (const [category, words] of Object.entries(TERMS)) {
      for (const w of words) {
        const re = new RegExp(`(?<![\\w'])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w'])`, 'i');
        if (re.test(lower)) hits.push({ field, word: w, category });
      }
    }
  }
  return hits;
}

export function modelFacingFields(
  archetype: { context: string; knowledge: { habits: { text: string }[] } },
  ability: { voice: string; habits?: { text: string }[] },
): Record<string, string> {
  const fields: Record<string, string> = { 'archetype.context': archetype.context, 'ability.voice': ability.voice };
  archetype.knowledge.habits.forEach((h, i) => { fields[`archetype.habits[${i}]`] = h.text; });
  (ability.habits ?? []).forEach((h, i) => { fields[`ability.habits[${i}]`] = h.text; });
  return fields;
}
