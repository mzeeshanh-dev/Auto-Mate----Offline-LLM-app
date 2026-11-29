import { migrate } from '../../../src/core/database/migrations';
import {
  SqliteConversationRepository,
  SqliteMessageRepository,
  SqliteSummaryRepository,
} from '../../../src/modules/chat/repositories/ConversationRepository';
import { ChatService } from '../../../src/modules/chat/services/ChatService';
import { LOCAL_SYSTEM_PROMPT, systemPromptFor } from '../../../src/modules/chat/services/prompts';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import {
  MyMemoryTranslator,
  splitForTranslation,
  type TranslationLanguage,
  type TranslatorPort,
} from '../../../src/modules/translation/MyMemoryTranslator';
import { isRomanUrdu } from '../../../src/modules/chat/agent/suggestions';
import { ttsPlanFor } from '../../../src/modules/voice/VoiceService';
import { hasUrduScript, romanToUrdu, urduToRoman } from '../../../src/modules/voice/text/romanUrdu';
import { alignSelfGender } from '../../../src/modules/voice/text/selfGender';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeEngine, FakeModelPort, type FakeEngineScript } from '../../support/fakes';

describe('assistant speaks in the voice gender', () => {
  it('female voice: sakti hoon, kar rahi hoon, karungi', () => {
    expect(alignSelfGender('Main aap ki kya madad kar sakta hoon?', 'female')).toBe(
      'Main aap ki kya madad kar sakti hoon?',
    );
    expect(alignSelfGender('Main check kar raha hun.', 'female')).toBe('Main check kar rahi hun.');
    expect(alignSelfGender('Main bata dunga aur karoonga.', 'female')).toBe(
      'Main bata dungi aur karoongi.',
    );
    expect(alignSelfGender('میں آپ کی مدد کر سکتا ہوں۔', 'female')).toBe(
      'میں آپ کی مدد کر سکتی ہوں۔',
    );
    expect(alignSelfGender('میں کوشش کروں گا۔', 'female')).toBe('میں کوشش کروں گی۔');
  });

  it('male voice: sakta hoon', () => {
    expect(alignSelfGender('Main madad kar sakti hoon.', 'male')).toBe(
      'Main madad kar sakta hoon.',
    );
    expect(alignSelfGender('میں بتا رہی ہوں', 'male')).toBe('میں بتا رہا ہوں');
  });

  it('leaves other people and English alone', () => {
    expect(alignSelfGender('Wo khana bana raha hai.', 'female')).toBe('Wo khana bana raha hai.');
    expect(alignSelfGender('I can help you with that.', 'female')).toBe(
      'I can help you with that.',
    );
  });
});

describe('Urdu script for the Pakistani voice', () => {
  it('writes common Roman Urdu words with their real Urdu spelling', () => {
    expect(romanToUrdu('Main aap ki madad kar sakti hoon.')).toBe('میں آپ کی مدد کر سکتی ہوں۔');
    expect(romanToUrdu('Karachi Pakistan ka sab se bara shehar hai?')).toBe(
      'کراچی پاکستان کا سب سے بڑا شہر ہے؟',
    );
  });

  it('keeps English words in Latin letters', () => {
    expect(romanToUrdu('Apna phone charge karo')).toBe('اپنا فون charge کرو');
  });

  it('spells unknown words phonetically', () => {
    expect(hasUrduScript(romanToUrdu('zabardast'))).toBe(true);
  });

  it('reads Urdu script back as Roman Urdu, including short vowels it does not write', () => {
    expect(urduToRoman('کراچی پاکستان کا سب سے بڑا شہر ہے۔')).toBe(
      'Karachi Pakistan ka sab se bara shehar hai.',
    );
    expect(urduToRoman('ہر روز تیس منٹ تک ورزش کریں۔')).toBe(
      'har roz tees minute tak warzish karein.',
    );
    // Seen on device: loanwords and words with unwritten vowels.
    expect(urduToRoman('اسلام آباد انٹرنیشنل ایئرپورٹ بہترین سہولیات')).toBe(
      'Islamabad international airport behtareen sahooliyat',
    );
    // Multi-word names stay one word.
    expect(urduToRoman('اسلام آباد اور فیصل آباد')).toBe('Islamabad aur Faisalabad');
    expect(romanToUrdu('Islamabad')).toBe('اسلام آباد');
    // Not in the lexicon: short vowels are inserted between consonants.
    expect(urduToRoman('نمک')).toBe('namak');
  });

  it('prefers the Urdu (Pakistan) voice when it is installed', () => {
    const all = { 'ur-PK': 'offline', 'hi-IN': 'offline', 'en-US': 'offline' } as const;
    expect(ttsPlanFor('roman-ur', 'Aap kaise hain?', all)).toEqual({
      languageTag: 'ur-PK',
      text: 'آپ کیسے ہیں؟',
    });
    expect(ttsPlanFor('roman-ur', 'آپ کیسے ہیں؟', all).languageTag).toBe('ur-PK');
    const noUrdu = { 'hi-IN': 'offline', 'en-US': 'offline' } as const;
    expect(ttsPlanFor('roman-ur', 'Aap kaise hain?', noUrdu).languageTag).toBe('hi-IN');
    // Urdu script without an Urdu voice is romanised for the Hindi voice.
    expect(ttsPlanFor('en', 'آپ کیسے ہیں؟', noUrdu).languageTag).toBe('hi-IN');
  });
});

describe('Pakistan context', () => {
  it('tells the model the user is in Pakistan', () => {
    expect(LOCAL_SYSTEM_PROMPT).toContain('Pakistan');
    expect(systemPromptFor({ grounded: true, voice: false })).toContain('Pakistan');
    expect(systemPromptFor({ grounded: false, voice: false, compact: true })).toContain('Pakistan');
  });
});

class FakeTranslator implements TranslatorPort {
  calls: { text: string; from: TranslationLanguage; to: TranslationLanguage }[] = [];
  constructor(private readonly answers: Record<string, string | null>) {}
  async translate(text: string, from: TranslationLanguage, to: TranslationLanguage) {
    this.calls.push({ text, from, to });
    return `${from}>${to}` in this.answers ? this.answers[`${from}>${to}`]! : null;
  }
}

async function setupChat(script: FakeEngineScript, translator: TranslatorPort, enabled = true) {
  const db = createTestDatabase();
  await migrate(db);
  const settings = new SettingsService(new SqliteSettingsRepository(db));
  await settings.init();
  await settings.update({ translationEnabled: enabled });
  const engine = new FakeEngine(script);
  const chat = new ChatService({
    conversations: new SqliteConversationRepository(db),
    messages: new SqliteMessageRepository(db),
    summaries: new SqliteSummaryRepository(db),
    settings,
    engine,
    models: new FakeModelPort(),
    translator,
    uiThrottleMs: 0,
    persistThrottleMs: 0,
  });
  return { chat, engine, settings };
}

describe('translation bridge (opt-in)', () => {
  it('asks the model in English and answers in Roman Urdu, with Urdu script for the voice', async () => {
    const translator = new FakeTranslator({
      'ur>en': 'Tell me the benefits of water',
      'en>ur': 'میں مدد کر سکتا ہوں۔ پانی صحت کے لیے اچھا ہے۔',
    });
    const { chat, engine } = await setupChat(
      { tokens: ['I can help. ', 'Water is good for health.'] },
      translator,
    );
    const phases: string[] = [];
    const contents: string[] = [];
    chat.state.subscribe(() => {
      const s = chat.state.getSnapshot();
      phases.push(s.phase);
      const last = s.messages.at(-1);
      if (last?.role === 'assistant' && last.content) {
        contents.push(last.content);
      }
    });
    await chat.send('mujhe pani ke fayde batao');

    const prompt = engine.calls[0]!.messages;
    expect(prompt.at(-1)!.content).toContain('Tell me the benefits of water');
    expect(phases).toContain('translating');
    // The English draft is never shown.
    expect(contents.some(c => c.includes('Water is good'))).toBe(false);
    const reply = chat.state.getSnapshot().messages.at(-1)!;
    expect(reply.content).toBe('mein madad kar sakti hoon. pani sehat ke liye acha hai.');
    expect(chat.state.getSnapshot().spoken[reply.id]).toBe(
      'میں مدد کر سکتی ہوں۔ پانی صحت کے لیے اچھا ہے۔',
    );
    expect(translator.calls.map(c => `${c.from}>${c.to}`)).toEqual(['ur>en', 'en>ur']);
  });

  it('falls back to a normal answer when translation is unavailable', async () => {
    const translator = new FakeTranslator({});
    const { chat, engine } = await setupChat({ tokens: ['Pani zaroori hai.'] }, translator);
    await chat.send('mujhe pani ke fayde batao');
    expect(engine.calls[0]!.messages.at(-1)!.content).toContain('mujhe pani ke fayde batao');
    expect(chat.state.getSnapshot().messages.at(-1)!.content).toBe('Pani zaroori hai.');
  });

  it('is not used when off, or for English messages', async () => {
    const off = new FakeTranslator({ 'ur>en': 'x' });
    const a = await setupChat({ tokens: ['Ok.'] }, off, false);
    await a.chat.send('mujhe pani ke fayde batao');
    expect(off.calls).toHaveLength(0);

    const english = new FakeTranslator({ 'ur>en': 'x' });
    const b = await setupChat({ tokens: ['Ok.'] }, english);
    await b.chat.send('What are the benefits of water?');
    expect(english.calls).toHaveLength(0);
  });

  it('makes a non-translated Roman Urdu reply match a female voice', async () => {
    const { chat } = await setupChat(
      { tokens: ['Main aap ki madad kar sakta hoon.'] },
      new FakeTranslator({}),
      false,
    );
    await chat.send('kya tum meri madad karogi');
    expect(chat.state.getSnapshot().messages.at(-1)!.content).toBe(
      'Main aap ki madad kar sakti hoon.',
    );
  });
});

describe('MyMemory client', () => {
  const ok = (translatedText: string) =>
    ({
      ok: true,
      status: 200,
      json: async () => ({
        responseStatus: 200,
        quotaFinished: false,
        responseData: { translatedText },
      }),
    } as unknown as Response);

  it('translates line by line and keeps list markers', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return ok(`T(${decodeURIComponent(url.split('q=')[1]!.split('&')[0]!)})`);
    }) as unknown as typeof fetch;
    const t = new MyMemoryTranslator(fetchImpl);
    expect(await t.translate('Tips:\n- **Drink** water\n\n1. Sleep', 'en', 'ur')).toBe(
      'T(Tips:)\n- T(Drink water)\n\n1. T(Sleep)',
    );
    expect(urls[0]).toContain('langpair=en|ur');
    expect(urls.every(u => u.startsWith('https://api.mymemory.translated.net/get?'))).toBe(true);
  });

  it('returns null and pauses when the free daily limit is used up', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          responseStatus: 429,
          quotaFinished: true,
          responseData: {
            translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS',
          },
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const t = new MyMemoryTranslator(fetchImpl);
    expect(await t.translate('Hello', 'en', 'ur')).toBeNull();
    expect(await t.translate('Hello again', 'en', 'ur')).toBeNull();
    expect(calls).toBe(1);
  });

  it('returns null when offline', async () => {
    const t = new MyMemoryTranslator((async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch);
    expect(await t.translate('Hello', 'en', 'ur')).toBeNull();
  });

  it('splits long text under the request size limit', () => {
    const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
    const parts = splitForTranslation(long, 200);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every(p => p.length <= 200)).toBe(true);
    expect(parts.join(' ')).toBe(long);
  });
});

describe('Roman Urdu detection', () => {
  it('recognises everyday Roman Urdu and leaves English alone', () => {
    expect(isRomanUrdu('Islamabad me ghoomne keliye achi jagah batao')).toBe(true);
    expect(isRomanUrdu('Lahore mein kal mausam kaisa hoga')).toBe(true);
    expect(isRomanUrdu('What is the capital of Japan?')).toBe(false);
    expect(isRomanUrdu('Tell me more about Karachi and Lahore')).toBe(false);
    expect(isRomanUrdu('The log shows a bad mile marker')).toBe(false);
  });
});
