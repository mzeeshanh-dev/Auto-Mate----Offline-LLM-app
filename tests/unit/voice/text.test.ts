import {
  devanagariToRoman,
  hasIndicScript,
  romanToDevanagari,
  toRomanUrdu,
  urduToRoman,
} from '../../../src/modules/voice/text/romanUrdu';
import { SentenceChunker, toSpeakable } from '../../../src/modules/voice/text/speechText';
import { cleanTranscript, collapseRepeats } from '../../../src/modules/voice/text/transcriptFilter';

describe('Roman Urdu transliteration (Whisper output → what users read)', () => {
  it.each([
    ['आप कैसे हैं?', 'aap kaise hain?'],
    ['मुझे बताओ कि मौसम कैसा है', 'mujhe batao ke mausam kaisa hai'],
    ['मैं ठीक हूँ, शुक्रिया', 'main theek hoon, shukriya'],
    ['क्या तुम मेरी मदद कर सकते हो', 'kya tum meri madad kar sakte ho'],
    ['समझना बहुत ज़रूरी है', 'samajhna bohat zaroori hai'],
    ['आज कल बहुत गर्मी है।', 'aaj kal bohat garmi hai.'],
    ['मोबाइल फोन', 'mobile phone'],
  ])('%s → %s', (dev, roman) => {
    expect(devanagariToRoman(dev)).toBe(roman);
  });

  it('applies schwa deletion to words outside the lexicon', () => {
    expect(devanagariToRoman('कमरा')).toBe('kamra');
    expect(devanagariToRoman('चलना')).toBe('chalna');
    expect(devanagariToRoman('सुनना')).toBe('sunna');
  });

  it('handles nukta consonants written as two code points', () => {
    expect(devanagariToRoman('ज़िंदगी')).toBe('zindagi');
    expect(devanagariToRoman('ज़मीन')).toBe('zameen');
  });

  it('converts Devanagari digits', () => {
    expect(devanagariToRoman('२०२६')).toBe('2026');
  });

  it('romanises Urdu script with the lexicon and keeps punctuation', () => {
    expect(urduToRoman('آپ کیسے ہیں؟')).toBe('aap kaise hain?');
    expect(urduToRoman('مجھے بتاؤ')).toBe('mujhe batao');
  });

  it('leaves Latin text untouched and normalises spacing', () => {
    expect(toRomanUrdu('hello  यह   test है')).toBe('hello ye test hai');
    expect(hasIndicScript('kya haal hai')).toBe(false);
    expect(hasIndicScript('क्या')).toBe(true);
  });
});

describe('Roman Urdu → Devanagari (for a Hindi TTS voice)', () => {
  it('uses the lexicon for common words', () => {
    expect(romanToDevanagari('aap kaise hain?')).toBe('आप कैसे हैं?');
    expect(romanToDevanagari('mujhe batao')).toBe('मुझे बताओ');
  });

  it('keeps English words and names in Latin letters', () => {
    expect(romanToDevanagari('mera phone charge nahi ho raha')).toBe('मेरा फोन charge नहीं हो रहा');
    expect(romanToDevanagari('Pakistan ka capital kya hai')).toBe('Pakistan का capital क्या है');
  });

  it('transliterates other Roman Urdu words phonetically', () => {
    expect(romanToDevanagari('khana')).toBe('खाना');
    expect(romanToDevanagari('dost')).toBe('दोस्त');
  });
});

describe('speakable text', () => {
  it('drops markdown, code, links, citations and emoji', () => {
    const md =
      '## Title\n**Bold** and _it_ [link](https://x.com) see https://y.com [1]\n```js\ncode()\n```\n- item 😀';
    const out = toSpeakable(md);
    expect(out).toContain('Title');
    expect(out).toContain('Bold and it link see');
    expect(out).not.toMatch(/https?:|\[1\]|code\(\)|```|\*\*|😀|^-/m);
  });

  it('releases complete sentences as text streams in, then the rest on flush', () => {
    const c = new SentenceChunker(10);
    expect(c.update('Hello there, how')).toEqual([]);
    expect(c.update('Hello there, how are you today? I am')).toEqual([
      'Hello there, how are you today?',
    ]);
    expect(c.update('Hello there, how are you today? I am fine.')).toEqual([]);
    expect(c.flush()).toEqual(['I am fine.']);
    expect(c.flush()).toEqual([]);
  });

  it('merges very short fragments into the next sentence', () => {
    const c = new SentenceChunker(20);
    expect(c.update('Ok. Sure. This is a longer sentence. ')).toEqual([
      'Ok. Sure. This is a longer sentence.',
    ]);
  });
});

describe('transcript filter (Whisper hallucinations)', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['[Music]', 'non_speech'],
    ['(applause) ♪♪', 'non_speech'],
    ['...', 'non_speech'],
    ['Thank you for watching!', 'boilerplate'],
    ['Thank you.', 'boilerplate'],
    ['Subtitles by the Amara.org community', 'boilerplate'],
    ['you', 'boilerplate'],
    ['धन्यवाद।', 'boilerplate'],
  ])('rejects %j as %s', (raw, reason) => {
    expect(cleanTranscript(raw).rejected).toBe(reason);
  });

  it('keeps real speech and strips annotations inside it', () => {
    expect(cleanTranscript('[Music] What is the weather today?')).toEqual({
      text: 'What is the weather today?',
      rejected: null,
    });
    expect(cleanTranscript('Thank you, can you set an alarm?').rejected).toBeNull();
  });

  it('collapses greedy-decoding loops but keeps natural doubles', () => {
    expect(collapseRepeats('hello hello hello hello how are you')).toBe('hello how are you');
    expect(collapseRepeats('very very good')).toBe('very very good');
    expect(collapseRepeats('I am here I am here I am here I am here')).toBe('I am here');
  });
});
