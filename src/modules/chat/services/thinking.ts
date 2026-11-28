/**
 * Qwen3 can emit a reasoning block `<think>…</think>` before the answer.
 * Auto Mate never displays or stores raw reasoning: it is stripped from the
 * visible answer, and only a factual "Thinking" activity state is shown while
 * the model is inside such a block.
 */
const CLOSED = /<think>[\s\S]*?<\/think>\s*/g;

export function stripThinking(text: string): string {
  let out = text.replace(CLOSED, '');
  const open = out.indexOf('<think>');
  if (open !== -1) {
    out = out.slice(0, open);
  }
  // A stray closing tag (template already opened the block) – drop everything before it.
  const close = out.indexOf('</think>');
  if (close !== -1) {
    out = out.slice(close + '</think>'.length);
  }
  return out.replace(/^\s+/, '');
}

export function isInsideThinking(text: string): boolean {
  const lastOpen = text.lastIndexOf('<think>');
  if (lastOpen === -1) {
    return false;
  }
  return text.indexOf('</think>', lastOpen) === -1;
}
