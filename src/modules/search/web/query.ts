/**
 * Search-query shaping for keyword search engines (Wikipedia's CirrusSearch
 * ranks natural-language questions poorly: "Who is the current prime minister
 * of Pakistan?" ranked "Prime Minister of Azad Kashmir" first on device).
 */

const QUESTION_WORDS = new Set(
  (
    'who whom whose what which when where why how is are was were be been am do does did can could ' +
    'would should will shall may might the a an of in on at for to from by with about into than ' +
    'current currently latest today now recent recently new news please tell me us give show find ' +
    'search web explain define meaning know want need i you my your our its it this that these those ' +
    'and or but if then there here some any much many more most very really just also kya hai hain ' +
    'kaun kon kab kahan kaise kitna kitni batao bataen mujhe ka ki ke ko se mein ye yeh wo woh aaj'
  ).split(' '),
);

function words(text: string): string[] {
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
}

/** Keeps the content words of a question, in order ("prime minister Pakistan"). */
export function keywordQuery(text: string): string {
  const kept = words(text).filter(w => !QUESTION_WORDS.has(w.toLowerCase()));
  const q = kept.join(' ').trim();
  return q.length >= 2 ? q.slice(0, 200) : text.trim().slice(0, 200);
}

function termSet(text: string): Set<string> {
  return new Set(words(text.toLowerCase()).filter(w => w.length > 1 && !QUESTION_WORDS.has(w)));
}

/**
 * Relevance of a source to the query: share of query terms found in the title
 * (weighted double) and in the excerpt. Used to put the best page first,
 * because small models lean heavily on source [1].
 */
export function relevanceScore(query: string, title: string, excerpt: string): number {
  const q = termSet(query);
  if (q.size === 0) {
    return 0;
  }
  const t = termSet(title);
  const e = termSet(excerpt);
  let inTitle = 0;
  let inText = 0;
  q.forEach(w => {
    if (t.has(w)) {
      inTitle++;
    }
    if (e.has(w)) {
      inText++;
    }
  });
  // Titles with many extra words ("… of Azad Kashmir") are less specific.
  const extra = [...t].filter(w => !q.has(w)).length;
  return (2 * inTitle + inText) / (3 * q.size) - 0.05 * extra;
}
