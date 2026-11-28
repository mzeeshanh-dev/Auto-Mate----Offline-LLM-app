/**
 * Decides when the user has finished speaking, from the per-chunk RMS level.
 *
 * The noise floor is learned continuously from quiet chunks (exponential
 * average), so the same code works in a silent room and next to traffic:
 * "speech" means clearly louder than the current background, not louder than
 * a fixed number. A turn ends after `silenceMs` of quiet following at least
 * `minSpeechMs` of speech. The model-based VAD later trims the audio exactly;
 * this only has to decide when to stop listening.
 */

export interface EndpointerOptions {
  /** Chunk duration (ms) of each `push` call. */
  readonly chunkMs: number;
  /** Quiet time after speech that ends the turn. */
  readonly silenceMs: number;
  /** Speech needed before an ending silence counts. */
  readonly minSpeechMs: number;
  /** Give up if no speech starts within this time. */
  readonly noSpeechTimeoutMs: number;
  /** Hard cap on one turn. */
  readonly maxTurnMs: number;
  /** Speech = level above floor × this ratio … */
  readonly speechRatio: number;
  /** … and above this absolute RMS (rejects near-silence in very quiet rooms). */
  readonly minSpeechRms: number;
  /** Initial period used only to measure the background (lowest level wins). */
  readonly calibrationMs: number;
}

export const DEFAULT_ENDPOINTER: EndpointerOptions = {
  chunkMs: 100,
  silenceMs: 1200,
  minSpeechMs: 300,
  noSpeechTimeoutMs: 8000,
  maxTurnMs: 30000,
  speechRatio: 2.5,
  minSpeechRms: 0.012,
  calibrationMs: 300,
};

export type EndpointEvent = 'none' | 'speech_start' | 'end_of_turn' | 'no_speech' | 'max_length';

export class Endpointer {
  private floor: number | null = null;
  private elapsed = 0;
  private speechMs = 0;
  private silenceMs = 0;
  private speaking = false;
  private done = false;

  constructor(private readonly o: EndpointerOptions = DEFAULT_ENDPOINTER) {}

  get noiseFloor(): number {
    return this.floor ?? 0;
  }

  get heardSpeech(): boolean {
    return this.speechMs >= this.o.minSpeechMs;
  }

  /** Feeds one chunk's RMS level; returns what happened. */
  push(rms: number): EndpointEvent {
    if (this.done) {
      return 'none';
    }
    this.elapsed += this.o.chunkMs;
    if (this.elapsed <= this.o.calibrationMs) {
      // People rarely start talking within a few hundred ms of tapping: take the
      // quietest chunk as the background so early speech cannot inflate it.
      this.floor = this.floor === null ? rms : Math.min(this.floor, rms);
      return 'none';
    }
    const floor = this.floor ?? this.o.minSpeechRms / 2;
    const threshold = Math.max(floor * this.o.speechRatio, this.o.minSpeechRms);
    const isSpeech = rms > threshold;
    let event: EndpointEvent = 'none';

    if (isSpeech) {
      this.speechMs += this.o.chunkMs;
      this.silenceMs = 0;
      if (!this.speaking && this.speechMs >= this.o.minSpeechMs) {
        this.speaking = true;
        event = 'speech_start';
      }
    } else {
      // Learn the background only from quiet chunks, slowly, so it follows changing noise.
      this.floor = this.floor === null ? rms : this.floor + 0.05 * (rms - this.floor);
      if (this.speaking) {
        this.silenceMs += this.o.chunkMs;
      }
    }

    if (this.speaking && this.silenceMs >= this.o.silenceMs) {
      this.done = true;
      return 'end_of_turn';
    }
    if (!this.heardSpeech && this.elapsed >= this.o.noSpeechTimeoutMs) {
      this.done = true;
      return 'no_speech';
    }
    if (this.elapsed >= this.o.maxTurnMs) {
      this.done = true;
      return this.heardSpeech ? 'max_length' : 'no_speech';
    }
    return event;
  }
}
