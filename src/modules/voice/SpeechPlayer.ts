import { logger } from '../../core/logging/logger';
import { Store, type ReadableStore } from '../../core/state/Store';
import { isRomanUrdu } from '../chat/agent/suggestions';
import { alignSelfGender } from './text/selfGender';
import type { SettingsService } from '../settings/SettingsService';
import type { TtsAvailability, TtsPort } from './ports';
import { SentenceChunker, toSpeakable } from './text/speechText';
import { ttsPlanFor } from './VoiceService';

export interface SpeechPlayerState {
  /** The chat message being read aloud, or null. */
  readonly messageId: string | null;
}

/**
 * "Speak" on a chat reply: reads the message aloud with the chosen voice
 * (female/male), sentence by sentence, without markdown/code/links. Tapping
 * again stops it; starting another message stops the previous one.
 */
export class SpeechPlayer {
  private readonly store = new Store<SpeechPlayerState>({ messageId: null });
  private pending = new Set<string>();
  private seq = 0;
  private availability: Readonly<Record<string, TtsAvailability>> | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly tts: TtsPort, private readonly settings: SettingsService) {}

  get state(): ReadableStore<SpeechPlayerState> {
    return this.store;
  }

  async toggle(messageId: string, text: string): Promise<void> {
    if (this.store.getSnapshot().messageId === messageId) {
      await this.stop();
      return;
    }
    await this.play(messageId, text);
  }

  async play(messageId: string, text: string): Promise<boolean> {
    await this.stop();
    const chunker = new SentenceChunker(1);
    // Clean the whole reply first (code blocks span lines), then split into sentences.
    // The assistant speaks of itself in the voice's gender ("sakti hoon" for a female voice).
    const clean = toSpeakable(alignSelfGender(text, this.settings.current.voice.voiceGender));
    const sentences = [...chunker.update(clean), ...chunker.flush()].filter(Boolean);
    if (sentences.length === 0) {
      return false;
    }
    if (!this.availability) {
      try {
        const info = await this.tts.info();
        this.availability = info.ready ? info.languages : {};
      } catch {
        this.availability = {};
      }
    }
    this.store.set({ messageId });
    this.listen();
    const voice = this.settings.current.voice;
    const language = isRomanUrdu(text) ? 'roman-ur' : 'en';
    let queued = 0;
    for (const [i, sentence] of sentences.entries()) {
      const plan = ttsPlanFor(language, sentence, this.availability);
      const id = `p${++this.seq}`;
      this.pending.add(id);
      try {
        const result = await this.tts.speak(
          plan.text,
          plan.languageTag,
          voice.speechRate,
          id,
          i === 0,
          voice.voiceGender,
        );
        if (result === 'OK') {
          queued++;
        } else {
          this.pending.delete(id);
          logger.warn('speech.refused', { reason: result });
        }
      } catch {
        this.pending.delete(id);
      }
    }
    if (queued === 0) {
      this.store.set({ messageId: null });
      return false;
    }
    return true;
  }

  async stop(): Promise<void> {
    this.pending.clear();
    if (this.store.getSnapshot().messageId !== null) {
      this.store.set({ messageId: null });
      await this.tts.stop().catch(() => undefined);
    }
  }

  private listen(): void {
    if (this.unsubscribe) {
      return;
    }
    this.unsubscribe = this.tts.onEvent((id, event) => {
      if (!this.pending.has(id) || event === 'start') {
        return;
      }
      this.pending.delete(id);
      if (this.pending.size === 0) {
        this.store.set({ messageId: null });
      }
    });
  }
}
