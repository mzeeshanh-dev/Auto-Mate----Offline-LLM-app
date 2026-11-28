import { migrate } from '../../../src/core/database/migrations';
import {
  SqliteConversationRepository,
  SqliteMessageRepository,
  SqliteSummaryRepository,
} from '../../../src/modules/chat/repositories/ConversationRepository';
import { ChatService } from '../../../src/modules/chat/services/ChatService';
import { VOICE_MODE_ADDENDUM } from '../../../src/modules/chat/services/prompts';
import { SqliteSettingsRepository } from '../../../src/modules/settings/SettingsRepository';
import { SettingsService } from '../../../src/modules/settings/SettingsService';
import {
  VoiceService,
  ttsPlanFor,
  whisperLanguageFor,
} from '../../../src/modules/voice/VoiceService';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { FakeEngine, FakeModelPort } from '../../support/fakes';
import { FakeAudio, FakePermissions, FakeStt, FakeTts } from '../../support/FakeVoice';

const SPEECH = {
  modelId: 'whisper-base',
  version: 'rne-v0.11.0',
  modelPath: '/m/whisper.pte',
  tokenizerPath: '/m/tokenizer.json',
  vadPath: '/m/vad.pte',
};

const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

async function setup(
  opts: { tokens?: string[]; speech?: boolean; chatModel?: boolean; handsFree?: boolean } = {},
) {
  const db = createTestDatabase();
  await migrate(db);
  const settings = new SettingsService(new SqliteSettingsRepository(db));
  await settings.init();
  if (opts.handsFree) {
    await settings.update({ voice: { ...settings.current.voice, handsFree: true } });
  }
  const engine = new FakeEngine({
    tokens: opts.tokens ?? ['Sure. ', 'The weather is sunny today. ', 'Enjoy it!'],
  });
  const chat = new ChatService({
    conversations: new SqliteConversationRepository(db),
    messages: new SqliteMessageRepository(db),
    summaries: new SqliteSummaryRepository(db),
    settings,
    engine,
    models: new FakeModelPort(),
    uiThrottleMs: 0,
    persistThrottleMs: 0,
  });
  const audio = new FakeAudio();
  const stt = new FakeStt();
  const tts = new FakeTts();
  const permissions = new FakePermissions();
  const voice = new VoiceService({
    audio,
    stt,
    tts,
    permissions,
    chat,
    settings,
    speechModel: () => (opts.speech === false ? null : SPEECH),
    hasChatModel: () => opts.chatModel !== false,
  });
  return { voice, chat, engine, audio, stt, tts, permissions, settings };
}

/** Background, speech, then silence long enough to end the turn. */
function speak(audio: FakeAudio) {
  audio.push(0.003, 4);
  audio.push(0.2, 10);
  audio.push(0.003, 13);
}

async function settle(voice: VoiceService, phase = 'idle', limit = 200) {
  for (let i = 0; i < limit && voice.state.getSnapshot().phase !== phase; i++) {
    await tick(2);
  }
}

describe('VoiceService', () => {
  it('runs a full turn: listen → end of speech → transcribe → reply → speak', async () => {
    const { voice, audio, stt, tts, chat, engine } = await setup();
    await voice.toggle();
    expect(voice.state.getSnapshot().phase).toBe('listening');
    expect(voice.state.getSnapshot().capture?.noiseSuppressor).toBe(true);
    expect(stt.loads).toBe(1);

    speak(audio);
    await settle(voice);

    expect(audio.stopped).toBeGreaterThan(0);
    expect(stt.languages).toEqual(['en']);
    // VAD segment 0.3–1.5 s plus 0.15 s padding each side, at 16 kHz.
    expect(stt.audioLengths[0]).toBe(Math.round((1.65 - 0.15) * 16000));
    const s = voice.state.getSnapshot();
    expect(s.transcript).toBe('hello there');
    expect(s.reply).toBe('Sure. The weather is sunny today. Enjoy it!');
    // Speech started before the reply finished (sentence streaming), first chunk flushes the queue.
    expect(tts.spoken.map(u => u.text)).toEqual(['Sure. The weather is sunny today.', 'Enjoy it!']);
    expect(tts.spoken[0]!.flush).toBe(true);
    expect(tts.spoken[1]!.flush).toBe(false);
    expect(tts.spoken[0]!.tag).toBe('en-US');
    // The turn went to the normal chat with the voice prompt.
    expect(chat.state.getSnapshot().messages.map(m => m.role)).toEqual(['user', 'assistant']);
    expect(engine.calls[0]!.messages[0]!.content).toContain(VOICE_MODE_ADDENDUM);
  });

  it('Roman Urdu: asks Whisper for Hindi, romanises the transcript, speaks with a Hindi voice', async () => {
    const { voice, audio, stt, tts, settings } = await setup({ tokens: ['Aaj mausam acha hai.'] });
    await settings.update({ voice: { ...settings.current.voice, language: 'roman-ur' } });
    stt.transcript = 'आज मौसम कैसा है?';
    await voice.toggle();
    speak(audio);
    await settle(voice);
    expect(stt.languages).toEqual(['hi']);
    expect(voice.state.getSnapshot().transcript).toBe('aaj mausam kaisa hai?');
    expect(tts.spoken[0]!.tag).toBe('hi-IN');
    expect(tts.spoken[0]!.text).toBe('आज मौसम अच्छा है.');
  });

  it('gives a gentle hint (no error, nothing sent) when nobody speaks', async () => {
    const { voice, audio, chat } = await setup();
    await voice.toggle();
    audio.push(0.002, 90);
    await settle(voice);
    expect(voice.state.getSnapshot().hint).toBe('no_speech');
    expect(voice.state.getSnapshot().errorCode).toBeNull();
    expect(chat.state.getSnapshot().messages).toHaveLength(0);
  });

  it('drops Whisper hallucinations instead of sending them as the user message', async () => {
    const { voice, audio, stt, chat } = await setup();
    stt.transcript = 'Thank you for watching!';
    await voice.toggle();
    speak(audio);
    await settle(voice);
    expect(voice.state.getSnapshot().hint).toBe('not_understood');
    expect(chat.state.getSnapshot().messages).toHaveLength(0);
  });

  it('treats audio without VAD speech segments as silence (noise only)', async () => {
    const { voice, audio, stt } = await setup();
    stt.segments = [];
    await voice.toggle();
    speak(audio);
    await settle(voice);
    expect(voice.state.getSnapshot().hint).toBe('no_speech');
    expect(stt.languages).toHaveLength(0);
  });

  it('tap while listening ends the utterance immediately', async () => {
    const { voice, audio, stt } = await setup();
    await voice.toggle();
    audio.push(0.003, 4);
    audio.push(0.2, 10);
    await voice.toggle();
    await settle(voice);
    expect(stt.languages).toEqual(['en']);
  });

  it('explains what is missing before listening', async () => {
    const noSpeech = await setup({ speech: false });
    await noSpeech.voice.toggle();
    expect(noSpeech.voice.state.getSnapshot().errorCode).toBe('VOICE_MODEL_MISSING');
    expect(noSpeech.audio.started).toBe(0);

    const noChat = await setup({ chatModel: false });
    await noChat.voice.toggle();
    expect(noChat.voice.state.getSnapshot().errorCode).toBe('MODEL_NOT_INSTALLED');
  });

  it('reports a denied microphone permission and never opens the mic', async () => {
    const { voice, audio, permissions } = await setup();
    permissions.granted = false;
    await voice.toggle();
    expect(voice.state.getSnapshot().errorCode).toBe('MIC_PERMISSION_DENIED');
    expect(audio.started).toBe(0);
  });

  it('maps a busy microphone to MIC_UNAVAILABLE', async () => {
    const { voice, audio } = await setup();
    audio.failStartWith = 'MIC_UNAVAILABLE';
    await voice.toggle();
    expect(voice.state.getSnapshot().errorCode).toBe('MIC_UNAVAILABLE');
  });

  it('a transcription failure surfaces as an error and releases the mic', async () => {
    const { voice, audio, stt } = await setup();
    stt.failTranscribe = true;
    await voice.toggle();
    speak(audio);
    await settle(voice, 'error');
    expect(voice.state.getSnapshot().errorCode).toBe('TRANSCRIPTION_FAILED');
    expect(audio.running).toBe(false);
  });

  it('tapping while speaking interrupts speech and listens again (barge-in)', async () => {
    const { voice, audio, tts } = await setup();
    tts.autoFinish = false;
    await voice.toggle();
    speak(audio);
    await settle(voice, 'thinking');
    for (let i = 0; i < 50 && tts.spoken.length === 0; i++) {
      await tick(2);
    }
    tts.emit(tts.spoken[0]!.id, 'start');
    await settle(voice, 'speaking');
    await voice.toggle();
    expect(tts.stops).toBeGreaterThan(0);
    expect(voice.state.getSnapshot().phase).toBe('listening');
  });

  it('hands-free mode starts listening again after the reply is spoken', async () => {
    const { voice, audio } = await setup({ handsFree: true });
    await voice.toggle();
    speak(audio);
    for (let i = 0; i < 200 && audio.started < 2; i++) {
      await tick(2);
    }
    expect(audio.started).toBe(2);
    expect(voice.state.getSnapshot().phase).toBe('listening');
    await voice.cancel();
    expect(voice.state.getSnapshot().phase).toBe('idle');
  });

  it('muted mode answers in text only', async () => {
    const { voice, audio, tts, settings } = await setup();
    await settings.update({ voice: { ...settings.current.voice, autoSpeak: false } });
    await voice.toggle();
    speak(audio);
    await settle(voice);
    expect(tts.spoken).toHaveLength(0);
    expect(voice.state.getSnapshot().reply).toContain('sunny');
  });
});

describe('voice language helpers', () => {
  it('maps app languages to Whisper languages', () => {
    expect(whisperLanguageFor('en')).toBe('en');
    expect(whisperLanguageFor('roman-ur')).toBe('hi');
  });

  it('falls back to an Indian-English voice reading Roman text when no Hindi voice exists', () => {
    const plan = ttsPlanFor('roman-ur', 'aap kaise hain', {
      'en-IN': 'offline',
      'hi-IN': 'missing_data',
    });
    expect(plan).toEqual({ languageTag: 'en-IN', text: 'aap kaise hain' });
  });

  it('uses the Hindi voice with Devanagari when available', () => {
    expect(ttsPlanFor('roman-ur', 'aap kaise hain', { 'hi-IN': 'online' })).toEqual({
      languageTag: 'hi-IN',
      text: 'आप कैसे हैं',
    });
  });
});
