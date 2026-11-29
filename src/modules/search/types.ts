import type { MessageNotice } from '../chat/types';

/** A web source that was actually retrieved and stored for a message. */
export interface SourceRecord {
  readonly id: string;
  /** 1-based marker used in citations, e.g. [1]. */
  readonly marker: number;
  readonly url: string;
  readonly title: string;
  readonly domain: string;
  readonly publishedAt: string | null;
  readonly retrievedAt: number;
  readonly excerpt: string;
  readonly isPrimary: boolean;
  /** True only if the page content was fetched and read (not just a search snippet). */
  readonly fetched: boolean;
}

export type ResearchPhase = 'searching' | 'reviewing' | 'reading' | 'preparing';

export type ResearchDecision =
  | { readonly kind: 'local' }
  | {
      readonly kind: 'web';
      readonly query: string;
      readonly explicit: boolean;
      /** The user must approve this search first (consent not yet given, or "ask every time" is on). */
      readonly needsApproval: boolean;
    }
  | { readonly kind: 'unavailable'; readonly notice: MessageNotice };

export type ResearchOutcome =
  | { readonly ok: true; readonly evidence: string; readonly sources: readonly SourceRecord[] }
  | { readonly ok: false; readonly notice: MessageNotice };
