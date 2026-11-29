/**
 * Follow-up suggestions shown under the latest reply.
 *
 * Built from the conversation itself (topic words, language, whether the web
 * was used) instead of asking the model again: an extra generation would
 * double the wait on small models, and template suggestions never invent facts.
 */

const ROMAN_URDU_MARKERS = new Set(
  (
    'hai hain kya kaise kaisa kaisi mujhe mera meri aap tum hum nahi nahin kyun kab kahan kon kaun ' +
    'karo karna batao bataen samjhao acha theek bohat bahut aur bhi ye yeh wo woh ke ki ka ko se mein ' +
    'baare bare liye wala wali wale chahiye sakta sakte raha rahi hota hoti'
  ).split(' '),
);

const STOP_WORDS = new Set(
  (
    'the a an and or of to in on for with about what which who whom whose when where why how is are was ' +
    'were be been do does did can could would should will shall may might must i you he she it we they me ' +
    'my your our their this that these those please tell explain give show find search web latest today ' +
    'current news now new recent some any more most best'
  ).split(' '),
);

export function isRomanUrdu(text: string): boolean {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0) {
    return false;
  }
  const hits = words.filter(w => ROMAN_URDU_MARKERS.has(w)).length;
  return hits >= 2 || hits / words.length >= 0.25;
}

/** Short topic phrase from the user's question (2–4 content words). */
export function topicOf(text: string): string {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    w => w.length > 2 && !STOP_WORDS.has(w) && !ROMAN_URDU_MARKERS.has(w),
  );
  return words.slice(0, 4).join(' ');
}

export function followUpSuggestions(input: {
  userText: string;
  usedWeb: boolean;
  answerLength: number;
}): string[] {
  const topic = topicOf(input.userText);
  const roman = isRomanUrdu(input.userText);
  const out: string[] = [];
  if (roman) {
    if (topic) {
      out.push(`${topic} ke baare mein aur batao`);
    }
    out.push('Asaan alfaaz mein samjhao');
    out.push(
      input.usedWeb ? 'Is ka khulasa 3 points mein do' : 'Is ki taaza maloomat web se dhoondo',
    );
  } else {
    if (topic) {
      out.push(`Tell me more about ${topic}`);
    }
    out.push(
      input.answerLength > 400 ? 'Summarise that in 3 points' : 'Explain it with an example',
    );
    out.push(
      input.usedWeb ? 'What do the sources disagree on?' : 'Search the web for the latest on this',
    );
  }
  return out.slice(0, 3);
}
