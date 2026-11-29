/**
 * Roman Urdu ⇄ Devanagari / Urdu script, for the voice pipeline.
 *
 * Why this exists: Whisper writes spoken Hindustani in Devanagari ("hi") or
 * Urdu script ("ur"), while Auto Mate users read and type Roman Urdu (Urdu/
 * Hindi in English letters). Speech is therefore recognised with the Hindi
 * model path (Whisper's Hindi accuracy is higher than its Urdu accuracy for the
 * same spoken language) and romanised here. For speaking replies, Roman Urdu is
 * turned back into Devanagari so a Hindi text-to-speech voice pronounces it
 * natively; English words are left in Latin letters, which that voice reads as
 * English.
 *
 * Approach: a lexicon of high-frequency words in the spelling Roman Urdu
 * writers actually use ("hai", "nahi", "mein", "bohat"), and phonetic rules with
 * schwa deletion for every other word. Transliteration between these scripts
 * is inherently lossy; the lexicon covers the words that matter most.
 */

import { URDU_WORDS } from './urduLexicon';

/** Devanagari ⇄ Roman Urdu for common words (first Roman spelling is canonical). */
const LEXICON: ReadonlyArray<readonly [string, string, ...string[]]> = [
  ['है', 'hai', 'hy'],
  ['हैं', 'hain', 'hen'],
  ['में', 'mein', 'main_in'],
  ['मैं', 'main'],
  ['नहीं', 'nahi', 'nahin', 'nai'],
  ['क्या', 'kya', 'kia'],
  ['हूँ', 'hoon', 'hun', 'hu'],
  ['हूं', 'hoon'],
  ['हो', 'ho'],
  ['था', 'tha'],
  ['थी', 'thi'],
  ['थे', 'the_was'],
  ['और', 'aur', 'or_and'],
  ['भी', 'bhi'],
  ['यह', 'ye', 'yeh', 'yah'],
  ['ये', 'ye'],
  ['वह', 'wo', 'woh', 'vo'],
  ['वो', 'wo'],
  ['कि', 'ke_that', 'keh'],
  ['की', 'ki'],
  ['का', 'ka'],
  ['के', 'ke'],
  ['को', 'ko'],
  ['से', 'se'],
  ['पर', 'par', 'pe'],
  ['पे', 'pe'],
  ['तो', 'to', 'tou'],
  ['ही', 'hi_only'],
  ['क्यों', 'kyun', 'kyon', 'kyu'],
  ['क्योंकि', 'kyunke', 'kyunki', 'kyonki'],
  ['कैसे', 'kaise', 'kese', 'kaisay'],
  ['कैसा', 'kaisa', 'kesa'],
  ['कैसी', 'kaisi', 'kesi'],
  ['कहाँ', 'kahan', 'kahaan'],
  ['कब', 'kab'],
  ['कौन', 'kaun', 'kon'],
  ['कितना', 'kitna'],
  ['कितनी', 'kitni'],
  ['कितने', 'kitne'],
  ['आप', 'aap', 'ap'],
  ['तुम', 'tum'],
  ['तू', 'tu'],
  ['हम', 'hum', 'ham'],
  ['मुझे', 'mujhe', 'mujhay'],
  ['मुझ', 'mujh'],
  ['तुम्हें', 'tumhein', 'tumhe'],
  ['उन्हें', 'unhein', 'unhe'],
  ['मेरा', 'mera'],
  ['मेरी', 'meri'],
  ['मेरे', 'mere'],
  ['तेरा', 'tera'],
  ['आपका', 'aapka'],
  ['आपकी', 'aapki'],
  ['आपके', 'aapke'],
  ['हमारा', 'hamara'],
  ['कुछ', 'kuch', 'kuchh'],
  ['बहुत', 'bohat', 'bahut', 'bohot'],
  ['अच्छा', 'acha', 'achha', 'accha'],
  ['अच्छी', 'achi', 'achhi'],
  ['अच्छे', 'ache', 'achhe'],
  ['ठीक', 'theek', 'thik'],
  ['हाँ', 'haan', 'han'],
  ['हां', 'haan'],
  ['जी', 'ji', 'jee'],
  ['शुक्रिया', 'shukriya'],
  ['धन्यवाद', 'dhanyawad'],
  ['लेकिन', 'lekin'],
  ['अगर', 'agar'],
  ['मगर', 'magar'],
  ['बताओ', 'batao'],
  ['बताइए', 'bataiye', 'bataein'],
  ['बताएं', 'bataein'],
  ['करना', 'karna'],
  ['करो', 'karo'],
  ['करें', 'karein', 'karen'],
  ['करता', 'karta'],
  ['करती', 'karti'],
  ['करते', 'karte'],
  ['सकता', 'sakta'],
  ['सकती', 'sakti'],
  ['सकते', 'sakte'],
  ['चाहिए', 'chahiye', 'chahiye'],
  ['चाहता', 'chahta'],
  ['रहा', 'raha'],
  ['रही', 'rahi'],
  ['रहे', 'rahe'],
  ['गया', 'gaya'],
  ['गई', 'gayi', 'gai'],
  ['गए', 'gaye'],
  ['होगा', 'hoga'],
  ['होगी', 'hogi'],
  ['होंगे', 'honge'],
  ['दिन', 'din'],
  ['आज', 'aaj', 'aj'],
  ['कल', 'kal'],
  ['अब', 'ab'],
  ['साथ', 'saath', 'sath'],
  ['बात', 'baat', 'bat_talk'],
  ['लिए', 'liye', 'liay'],
  ['लिये', 'liye'],
  ['वाला', 'wala'],
  ['वाली', 'wali'],
  ['वाले', 'wale'],
  ['ज़रूर', 'zaroor', 'zarur'],
  ['जरूर', 'zaroor'],
  ['ज़्यादा', 'zyada', 'ziada'],
  ['ज्यादा', 'zyada'],
  ['कम', 'kam'],
  ['सब', 'sab'],
  ['एक', 'ek'],
  ['दो', 'do_two'],
  ['तीन', 'teen'],
  ['चार', 'chaar', 'char'],
  ['पाँच', 'paanch', 'panch'],
  ['सलाम', 'salam', 'salaam'],
  ['मौसम', 'mausam', 'mosam'],
  ['पानी', 'pani', 'paani'],
  ['खाना', 'khana'],
  ['घर', 'ghar'],
  ['काम', 'kaam', 'kam_work'],
  ['इसका', 'iska'],
  ['उसका', 'uska'],
  ['इसे', 'ise', 'isay'],
  ['उसे', 'use_him', 'usay'],
  ['इस', 'is_this'],
  ['उस', 'us_that'],
  ['जो', 'jo'],
  ['जब', 'jab'],
  ['तब', 'tab'],
  ['यहाँ', 'yahan', 'yahaan'],
  ['वहाँ', 'wahan', 'wahaan'],
  ['कोई', 'koi'],
  ['किसी', 'kisi'],
  ['चलो', 'chalo'],
  ['देखो', 'dekho'],
  ['सुनो', 'suno'],
  ['बोलो', 'bolo'],
  ['समझ', 'samajh', 'samaj'],
  ['मतलब', 'matlab'],
  ['सवाल', 'sawal', 'sawaal'],
  ['जवाब', 'jawab', 'jawaab'],
  ['ज़िंदगी', 'zindagi'],
  ['दोस्त', 'dost'],
  ['भाई', 'bhai'],
  ['बहन', 'behen', 'bahan'],
  ['प्लीज़', 'please'],
  ['हेलो', 'hello'],
  ['ओके', 'ok', 'okay'],
  ['पता', 'pata'],
  ['सही', 'sahi'],
  ['गलत', 'galat', 'ghalat'],
  ['ग़लत', 'ghalat'],
  ['मदद', 'madad'],
  ['चीज़', 'cheez', 'chiz'],
  ['बारे', 'baare', 'bare'],
  ['तरह', 'tarah', 'tarha'],
  ['वक़्त', 'waqt'],
  ['वक्त', 'waqt'],
  ['समय', 'samay'],
  ['पहले', 'pehle', 'pehlay'],
  ['बाद', 'baad', 'bad_after'],
  ['अभी', 'abhi'],
  ['कभी', 'kabhi'],
  ['सभी', 'sabhi'],
  ['यानी', 'yani', 'yaani'],
  ['बिल्कुल', 'bilkul'],
  ['फोन', 'phone'],
  ['मोबाइल', 'mobile'],
  ['इंटरनेट', 'internet'],
  ['मैसेज', 'message'],
  ['वीडियो', 'video'],
  ['कॉल', 'call'],
  ['ऐप', 'app'],
];

/** A Roman spelling with a suffix like "_two" is only a disambiguation key, never matched or produced. */
function cleanRoman(r: string): string | null {
  return r.includes('_') ? null : r;
}

const DEV_TO_ROMAN = new Map<string, string>();
const ROMAN_TO_DEV = new Map<string, string>();
for (const [dev, canonical, ...variants] of LEXICON) {
  const c = cleanRoman(canonical) ?? canonical.split('_')[0]!;
  // NFC: nukta letters (क\u093C, ज\u093C …) are composition-excluded and always decompose.
  const key = dev.normalize('NFC');
  if (!DEV_TO_ROMAN.has(key)) {
    DEV_TO_ROMAN.set(key, c);
  }
  for (const r of [canonical, ...variants]) {
    const clean = cleanRoman(r);
    if (clean && !ROMAN_TO_DEV.has(clean)) {
      ROMAN_TO_DEV.set(clean, dev);
    }
  }
}

// ---------------------------------------------------------------------------
// Devanagari → Roman Urdu

const CONSONANTS: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'n',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'n',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  व: 'w',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
};
/** Consonant + nukta (U+093C) as separate code points. */
const NUKTA = '\u093C';
const NUKTA_FORMS: Record<string, string> = {
  क: 'q',
  ख: 'kh',
  ग: 'gh',
  ज: 'z',
  फ: 'f',
  ड: 'r',
  ढ: 'rh',
  य: 'y',
};
const INDEPENDENT_VOWELS: Record<string, string> = {
  अ: 'a',
  आ: 'aa',
  इ: 'i',
  ई: 'ee',
  उ: 'u',
  ऊ: 'oo',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
  ऋ: 'ri',
  ऑ: 'o',
  ऍ: 'e',
};
/** Dependent vowel signs (matras), keyed by code point. */
const MATRAS: Record<string, string> = {
  '\u093E': 'aa', // \u093E
  '\u093F': 'i', // \u093F
  '\u0940': 'ee', // \u0940
  '\u0941': 'u', // \u0941
  '\u0942': 'oo', // \u0942
  '\u0943': 'ri', // \u0943
  '\u0945': 'e', // \u0945
  '\u0947': 'e', // \u0947
  '\u0948': 'ai', // \u0948
  '\u0949': 'o', // \u0949
  '\u094B': 'o', // \u094B
  '\u094C': 'au', // \u094C
};
const VIRAMA = '\u094D';
const ANUSVARA = '\u0902';
const CHANDRABINDU = '\u0901';
const VISARGA = '\u0903';
const DEVANAGARI_DIGITS = '०१२३४५६७८९';

interface Unit {
  cons: string; // '' for an independent vowel
  vowel: string; // matra / independent vowel; 'a' = inherent; '' = virama
  inherent: boolean;
  nasal: boolean;
}

function parseWord(word: string): Unit[] {
  const units: Unit[] = [];
  const chars = Array.from(word.normalize('NFC'));
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (CONSONANTS[ch] !== undefined) {
      let cons = CONSONANTS[ch]!;
      if (chars[i + 1] === NUKTA) {
        cons = NUKTA_FORMS[ch] ?? cons;
        i++;
      }
      units.push({ cons, vowel: 'a', inherent: true, nasal: false });
    } else if (INDEPENDENT_VOWELS[ch] !== undefined) {
      units.push({ cons: '', vowel: INDEPENDENT_VOWELS[ch]!, inherent: false, nasal: false });
    } else if (MATRAS[ch] !== undefined) {
      const last = units[units.length - 1];
      if (last && last.cons) {
        last.vowel = MATRAS[ch]!;
        last.inherent = false;
      }
    } else if (ch === VIRAMA) {
      const last = units[units.length - 1];
      if (last) {
        last.vowel = '';
        last.inherent = false;
      }
    } else if (ch === ANUSVARA || ch === CHANDRABINDU) {
      const last = units[units.length - 1];
      if (last) {
        last.nasal = true;
      }
    } else if (ch === VISARGA) {
      units.push({ cons: 'h', vowel: '', inherent: false, nasal: false });
    }
  }
  return units;
}

/** Hindi schwa deletion (word-final and the common medial VC_CV case). */
function deleteSchwas(units: Unit[]): void {
  const n = units.length;
  if (n > 1) {
    const last = units[n - 1]!;
    if (last.inherent && !last.nasal) {
      last.vowel = '';
    }
  }
  // Right to left, so a deletion is decided with the already-final syllable after it.
  for (let i = n - 2; i >= 1; i--) {
    const u = units[i]!;
    const prev = units[i - 1]!;
    const next = units[i + 1]!;
    if (
      u.inherent &&
      u.vowel === 'a' &&
      !u.nasal &&
      prev.vowel !== '' &&
      next.cons !== '' &&
      next.vowel !== ''
    ) {
      u.vowel = '';
    }
  }
}

function renderUnits(units: Unit[]): string {
  let out = '';
  units.forEach((u, i) => {
    const isLast = i === units.length - 1;
    let v = u.vowel;
    if (isLast) {
      // Roman Urdu writes final long vowels short: "nahi", "tha", "tu".
      if (v === 'ee') v = 'i';
      else if (v === 'aa' && u.cons) v = 'a';
      else if (v === 'oo') v = 'u';
    }
    out += u.cons + v;
    if (u.nasal) {
      out += 'n';
    }
  });
  return out;
}

function devanagariWordToRoman(word: string): string {
  const known = DEV_TO_ROMAN.get(word.normalize('NFC'));
  if (known) {
    return known;
  }
  const units = parseWord(word);
  deleteSchwas(units);
  return renderUnits(units);
}

/** Devanagari letters and signs, excluding danda (U+0964/5) and digits (U+0966-096F). */
const DEVANAGARI_WORD = /[\u0900-\u0963\u0970-\u097F]+/g;

export function devanagariToRoman(text: string): string {
  return text
    .replace(DEVANAGARI_WORD, w => devanagariWordToRoman(w))
    .replace(/[\u0966-\u096F]/g, d => String(DEVANAGARI_DIGITS.indexOf(d)))
    .replace(/\u0964|\u0965/g, '.'); // danda
}

// ---------------------------------------------------------------------------
// Urdu (Perso-Arabic) script → Roman Urdu (fallback; vowels are not written in Urdu)

const URDU_LEXICON: Record<string, string> = {
  ہے: 'hai',
  ہیں: 'hain',
  میں: 'mein',
  نہیں: 'nahi',
  کیا: 'kya',
  ہوں: 'hoon',
  ہو: 'ho',
  تھا: 'tha',
  تھی: 'thi',
  تھے: 'the',
  اور: 'aur',
  بھی: 'bhi',
  یہ: 'ye',
  وہ: 'wo',
  کہ: 'ke',
  کی: 'ki',
  کا: 'ka',
  کے: 'ke',
  کو: 'ko',
  سے: 'se',
  پر: 'par',
  تو: 'to',
  ہی: 'hi',
  کیوں: 'kyun',
  کیسے: 'kaise',
  کہاں: 'kahan',
  کب: 'kab',
  کون: 'kaun',
  آپ: 'aap',
  تم: 'tum',
  ہم: 'hum',
  مجھے: 'mujhe',
  میرا: 'mera',
  میری: 'meri',
  میرے: 'mere',
  کچھ: 'kuch',
  بہت: 'bohat',
  اچھا: 'acha',
  ٹھیک: 'theek',
  ہاں: 'haan',
  جی: 'ji',
  شکریہ: 'shukriya',
  لیکن: 'lekin',
  اگر: 'agar',
  بتاؤ: 'batao',
  کرنا: 'karna',
  کرو: 'karo',
  کریں: 'karein',
  سکتا: 'sakta',
  سکتے: 'sakte',
  چاہیے: 'chahiye',
  رہا: 'raha',
  گیا: 'gaya',
  آج: 'aaj',
  کل: 'kal',
  اب: 'ab',
  ساتھ: 'saath',
  بات: 'baat',
  لیے: 'liye',
  والا: 'wala',
  ضرور: 'zaroor',
  زیادہ: 'zyada',
  سب: 'sab',
  ایک: 'ek',
  پانی: 'pani',
  گھر: 'ghar',
  کام: 'kaam',
  جو: 'jo',
  جب: 'jab',
  یہاں: 'yahan',
  وہاں: 'wahan',
  کوئی: 'koi',
  سلام: 'salam',
  مدد: 'madad',
  پتا: 'pata',
  صحیح: 'sahi',
  غلط: 'ghalat',
  وقت: 'waqt',
  پہلے: 'pehle',
  بعد: 'baad',
  ابھی: 'abhi',
  بالکل: 'bilkul',
  دوست: 'dost',
  بھائی: 'bhai',
};
/** Single-word entries of the shared lexicon, Urdu script → canonical Roman spelling. */
const URDU_TO_ROMAN = new Map<string, string>();
for (const [urdu, roman] of URDU_WORDS) {
  if (!urdu.includes(' ') && !URDU_TO_ROMAN.has(urdu)) {
    URDU_TO_ROMAN.set(urdu, roman);
  }
}
for (const [urdu, roman] of Object.entries(URDU_LEXICON)) {
  URDU_TO_ROMAN.set(urdu, roman);
}

const URDU_LETTERS: Record<string, string> = {
  ا: 'a',
  آ: 'aa',
  ب: 'b',
  پ: 'p',
  ت: 't',
  ٹ: 't',
  ث: 's',
  ج: 'j',
  چ: 'ch',
  ح: 'h',
  خ: 'kh',
  د: 'd',
  ڈ: 'd',
  ذ: 'z',
  ر: 'r',
  ڑ: 'r',
  ز: 'z',
  ژ: 'zh',
  س: 's',
  ش: 'sh',
  ص: 's',
  ض: 'z',
  ط: 't',
  ظ: 'z',
  ع: '',
  غ: 'gh',
  ف: 'f',
  ق: 'q',
  ک: 'k',
  گ: 'g',
  ل: 'l',
  م: 'm',
  ن: 'n',
  ں: 'n',
  ہ: 'h',
  ھ: 'h',
  ء: '',
  ۂ: 'h',
  ة: 'h',
  ك: 'k',
  ي: 'i',
  ئ: 'i',
};

/** Letters that are vowels (or carry one) inside an Urdu word. */
const URDU_VOWEL_UNITS = new Set(['a', 'o', 'ee', 'i', 'e']);

/**
 * Urdu script does not write short vowels. For words outside the lexicon, a
 * short "a" is inserted between consonants that would otherwise be
 * unpronounceable in Roman letters (نمک → namak, تک → tak), which is the most
 * common pattern; frequent exceptions (garm, dard) are in the lexicon.
 */
function urduWordToRoman(raw: string): string {
  const word = raw.replace(HARAKAT, '');
  const known = URDU_TO_ROMAN.get(word);
  if (known) {
    return known;
  }
  const chars = Array.from(word);
  const units: string[] = [];
  chars.forEach((ch, i) => {
    const isLast = i === chars.length - 1;
    const isFirst = i === 0;
    if (ch === 'ھ' && units.length > 0) {
      // Aspiration joins the previous consonant (پھ → ph, کھ → kh).
      units[units.length - 1] += 'h';
    } else if (ch === 'و') {
      units.push(isFirst ? 'w' : 'o');
    } else if (ch === 'ی' || ch === 'ي') {
      units.push(isFirst ? 'y' : isLast ? 'i' : 'ee');
    } else if (ch === 'ے' || ch === 'ۓ') {
      units.push('e');
    } else if (ch === 'ہ' && isLast && i > 0) {
      units.push('a');
    } else if (ch === 'ا') {
      units.push('a');
    } else {
      const letter = URDU_LETTERS[ch] ?? '';
      if (letter) {
        units.push(letter);
      }
    }
  });
  const isVowel = (u: string) => URDU_VOWEL_UNITS.has(u) || /^[aeiou]+$/.test(u);
  let out = '';
  units.forEach((u, i) => {
    out += u;
    const next = units[i + 1];
    if (!isVowel(u) && next !== undefined && !isVowel(next)) {
      out += 'a';
    }
  });
  return out;
}

/** Arabic-script letters and harakat, excluding punctuation and digits. */
const URDU_WORD = /[\u0620-\u065F\u066E-\u06D3\u06D5\u06FA-\u06FF]+/g;
const HARAKAT = /[\u064B-\u065F]/g;

/** Multi-word lexicon entries (اسلام آباد → Islamabad), longest first. */
const URDU_PHRASES: ReadonlyArray<readonly [RegExp, string]> = URDU_WORDS.filter(([urdu]) =>
  urdu.includes(' '),
)
  .sort((a, b) => b[0].length - a[0].length)
  .map(([urdu, roman]) => [
    // Whole words only: an Urdu letter may not touch either end of the phrase.
    new RegExp(
      `(^|[^\\u0600-\\u06FF])${urdu.split(' ').join('\\s+')}(?=[^\\u0600-\\u06FF]|$)`,
      'g',
    ),
    roman,
  ]);

export function urduToRoman(text: string): string {
  let out = text;
  for (const [pattern, roman] of URDU_PHRASES) {
    out = out.replace(pattern, (_m, before: string) => before + roman);
  }
  return out
    .replace(URDU_WORD, w => urduWordToRoman(w))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u06D4/g, '.')
    .replace(/\u060C/g, ',')
    .replace(/\u061F/g, '?');
}

/** Converts any Devanagari or Urdu script in a transcript to Roman Urdu. */
export function toRomanUrdu(text: string): string {
  return urduToRoman(devanagariToRoman(text)).replace(/\s+/g, ' ').trim();
}

export function hasIndicScript(text: string): boolean {
  return /[\u0900-\u097F\u0600-\u06FF]/.test(text);
}

// ---------------------------------------------------------------------------
// Roman Urdu → Devanagari (for a Hindi TTS voice)

/** English words commonly mixed into Roman Urdu; kept in Latin so the voice reads them as English. */
const ENGLISH_WORDS = new Set(
  (
    'a an the is are was were be been am i you he she it we they my your his her its our their me him us them ' +
    'this that these those what which who whom whose when where why how all any both each few more most other ' +
    'some such no not only own same so than too very can will just should now also please sorry thanks thank ' +
    'hello hi bye okay ok yes yeah phone mobile app apps internet wifi online offline email message call video ' +
    'photo camera battery charge charger laptop computer website link google youtube whatsapp facebook ' +
    'instagram file files download update settings setting password account login problem issue time date ' +
    'today tomorrow office school college university exam test class job work meeting plan idea project ' +
    'money bank card cash price car bike bus train flight ticket hotel doctor medicine hospital ' +
    'good bad nice great best better fine important simple easy hard fast slow new old big small ' +
    'first second last next number point step question answer help example list name model chat voice ' +
    'and or but if then because about with without from into over under after before'
  ).split(' '),
);

const DIGRAPHS: ReadonlyArray<readonly [string, string]> = [
  ['chh', 'छ'],
  ['kh', 'ख'],
  ['gh', 'घ'],
  ['ch', 'च'],
  ['jh', 'झ'],
  ['th', 'थ'],
  ['dh', 'ध'],
  ['ph', 'फ'],
  ['bh', 'भ'],
  ['sh', 'श'],
  ['rh', 'ढ\u093C'],
];
const SINGLE: Record<string, string> = {
  k: 'क',
  g: 'ग',
  c: 'क',
  j: 'ज',
  t: 'त',
  d: 'द',
  n: 'न',
  p: 'प',
  f: 'फ\u093C',
  b: 'ब',
  m: 'म',
  y: 'य',
  r: 'र',
  l: 'ल',
  w: 'व',
  v: 'व',
  s: 'स',
  h: 'ह',
  q: 'क\u093C',
  z: 'ज\u093C',
  x: 'क\u094Dस',
};
const VOWEL_PATTERNS: ReadonlyArray<readonly [string, string, string]> = [
  // pattern, independent form, matra
  ['aa', 'आ', '\u093E'],
  ['ai', 'ऐ', '\u0948'],
  ['au', 'औ', '\u094C'],
  ['ee', 'ई', '\u0940'],
  ['ii', 'ई', '\u0940'],
  ['oo', 'ऊ', '\u0942'],
  ['ei', 'ए', '\u0947'],
  ['a', 'अ', ''],
  ['e', 'ए', '\u0947'],
  ['i', 'इ', '\u093F'],
  ['o', 'ओ', '\u094B'],
  ['u', 'उ', '\u0941'],
];

/**
 * Spelling patterns that Roman Urdu does not use but English does ("c" without
 * "h", "tion", "ght" ...), and capitalised words (names, English terms). Such
 * words stay in Latin letters and are read as English by the voice.
 */
const ENGLISH_SPELLING = /tion|sion|ck|ght|ea|ie|wh|qu|x|c(?!h)|ou(?!n)|[^aeiou]e$/;
function looksEnglish(word: string, lower: string): boolean {
  return /^[A-Z]/.test(word) || ENGLISH_SPELLING.test(lower);
}

function romanWordToDevanagari(word: string): string {
  const lower = word.toLowerCase();
  const known = ROMAN_TO_DEV.get(lower);
  if (known) {
    return known;
  }
  if (ENGLISH_WORDS.has(lower) || !/^[a-z]+$/.test(lower) || looksEnglish(word, lower)) {
    return word;
  }
  let out = '';
  let i = 0;
  let afterConsonant = false;
  while (i < lower.length) {
    const vowel = VOWEL_PATTERNS.find(([p]) => lower.startsWith(p, i));
    if (vowel) {
      const [p, independent, matra] = vowel;
      // Final "a" after a consonant is the long vowel in Roman Urdu ("kya", "mera").
      const isFinal = i + p.length === lower.length;
      if (afterConsonant) {
        out += p === 'a' && isFinal ? '\u093E' : p === 'i' && isFinal ? '\u0940' : matra;
      } else {
        out += independent;
      }
      i += p.length;
      afterConsonant = false;
      continue;
    }
    const di = DIGRAPHS.find(([p]) => lower.startsWith(p, i));
    const letter = di ? di[1] : SINGLE[lower[i]!] ?? '';
    const len = di ? di[0].length : 1;
    if (afterConsonant) {
      out += VIRAMA;
    }
    out += letter;
    i += len;
    afterConsonant = letter !== '';
  }
  // A trailing consonant keeps its inherent vowel silent in Hindi, so no virama is needed.
  return out;
}

/** Roman Urdu sentence → Devanagari for a Hindi TTS voice (English words stay Latin). */
export function romanToDevanagari(text: string): string {
  return text.replace(/[A-Za-z]+/g, w => romanWordToDevanagari(w));
}

// ---------------------------------------------------------------------------
// Roman Urdu → Urdu script (for the Urdu, Pakistan text-to-speech voice)

/** Every Roman spelling in the shared lexicon → Urdu word (first entry wins). */
const ROMAN_TO_URDU = new Map<string, string>();
for (const [urdu, ...romans] of URDU_WORDS) {
  for (const roman of romans) {
    const key = roman.toLowerCase();
    if (!ROMAN_TO_URDU.has(key)) {
      ROMAN_TO_URDU.set(key, urdu);
    }
  }
}

const URDU_DIGRAPHS: ReadonlyArray<readonly [string, string]> = [
  ['chh', 'چھ'],
  ['kh', 'خ'],
  ['gh', 'غ'],
  ['ch', 'چ'],
  ['sh', 'ش'],
  ['zh', 'ژ'],
  ['jh', 'جھ'],
  ['th', 'تھ'],
  ['dh', 'دھ'],
  ['ph', 'پھ'],
  ['bh', 'بھ'],
  ['rh', 'ڑھ'],
];
const URDU_SINGLE: Record<string, string> = {
  b: 'ب',
  p: 'پ',
  t: 'ت',
  j: 'ج',
  d: 'د',
  r: 'ر',
  z: 'ز',
  s: 'س',
  f: 'ف',
  q: 'ق',
  k: 'ک',
  c: 'ک',
  g: 'گ',
  l: 'ل',
  m: 'م',
  n: 'ن',
  w: 'و',
  v: 'و',
  h: 'ہ',
  y: 'ی',
  x: 'کس',
};

function romanWordToUrdu(word: string): string {
  const lower = word.toLowerCase();
  const known = ROMAN_TO_URDU.get(lower);
  if (known) {
    return known;
  }
  if (!/^[a-z]+$/.test(lower) || ENGLISH_WORDS.has(lower) || looksEnglish(word, lower)) {
    // English words and names stay in Latin letters; the voice reads them as English.
    return word;
  }
  let out = '';
  let i = 0;
  while (i < lower.length) {
    const atStart = i === 0;
    const rest = lower.slice(i);
    const isEnd = (len: number) => i + len === lower.length;
    // Vowels: Urdu writes long vowels and leaves most short ones out.
    if (rest.startsWith('aa')) {
      out += atStart ? 'آ' : 'ا';
      i += 2;
    } else if (rest.startsWith('ai') || rest.startsWith('ay')) {
      out += atStart ? 'اے' : isEnd(2) ? 'ے' : 'ی';
      i += 2;
    } else if (rest.startsWith('au')) {
      out += atStart ? 'او' : 'و';
      i += 2;
    } else if (rest.startsWith('ee') || rest.startsWith('ii')) {
      out += atStart ? 'ای' : 'ی';
      i += 2;
    } else if (rest.startsWith('oo')) {
      out += atStart ? 'او' : 'و';
      i += 2;
    } else if (rest[0] === 'a') {
      out += atStart ? 'ا' : isEnd(1) ? 'ا' : '';
      i += 1;
    } else if (rest[0] === 'e') {
      out += atStart ? 'ای' : isEnd(1) ? 'ے' : 'ی';
      i += 1;
    } else if (rest[0] === 'i') {
      out += atStart ? 'ا' : isEnd(1) ? 'ی' : '';
      i += 1;
    } else if (rest[0] === 'o') {
      out += atStart ? 'او' : 'و';
      i += 1;
    } else if (rest[0] === 'u') {
      out += atStart ? 'ا' : isEnd(1) ? 'و' : '';
      i += 1;
    } else {
      const di = URDU_DIGRAPHS.find(([p]) => rest.startsWith(p));
      if (di) {
        out += di[1];
        i += di[0].length;
      } else {
        // A word-final "n" after a long vowel is nasal (ں), as in "hain", "kahan".
        const ch = rest[0]!;
        out +=
          ch === 'n' && isEnd(1) && /[aeiou]{2}$|[eo]$/.test(lower.slice(0, i))
            ? 'ں'
            : URDU_SINGLE[ch] ?? '';
        i += 1;
      }
    }
  }
  return out;
}

/**
 * Roman Urdu → Urdu script, so the Urdu (Pakistan) voice speaks with a
 * Pakistani accent. Common words come from the lexicon with their correct
 * spelling; other words are spelled phonetically; English words stay Latin.
 */
export function romanToUrdu(text: string): string {
  return text
    .replace(/[A-Za-z]+/g, w => romanWordToUrdu(w))
    .replace(/\?/g, '؟')
    .replace(/,/g, '،')
    .replace(/\.(\s|$)/g, '۔$1');
}

/** True when the text contains Urdu (Perso-Arabic) letters. */
export function hasUrduScript(text: string): boolean {
  return /[ؠ-يٹ-ۓ]/.test(text);
}
