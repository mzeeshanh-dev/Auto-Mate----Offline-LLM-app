import { buildQuery, classifyIntent } from '../../../src/modules/search/services/intent';

describe('search intent', () => {
  it.each(['hi', 'Hello!', 'thanks', 'how are you?', 'salam', 'who are you'])(
    'keeps small talk local: %s',
    t => {
      expect(classifyIntent(t).needsWeb).toBe(false);
    },
  );

  it.each([
    'Write a poem about the ocean',
    'Translate "good morning" to French',
    'Explain recursion simply',
    'What is the capital of France?',
    'Fix my grammar: he go to school',
  ])('keeps stable-knowledge or offline tasks local: %s', t => {
    expect(classifyIntent(t).needsWeb).toBe(false);
  });

  it.each([
    ['search the web for best budget phones', true],
    ['Look up the Android 16 release notes online', true],
    ['google react native executorch', true],
    ['Answer with sources: is coffee healthy?', true],
  ])('detects explicit research requests: %s', (t, explicit) => {
    const r = classifyIntent(t);
    expect(r.needsWeb).toBe(true);
    expect(r.explicit).toBe(explicit);
  });

  it.each([
    "What's the latest news about SpaceX?",
    'bitcoin price today',
    'weather in Lahore tomorrow forecast',
    'Who won the match yesterday?',
    'What changed in React Native 0.88 release?',
    'current prime minister of the UK',
  ])('detects current-information questions: %s', t => {
    const r = classifyIntent(t);
    expect(r.needsWeb).toBe(true);
    expect(r.explicit).toBe(false);
  });

  it('builds a clean query', () => {
    expect(buildQuery('Please search the web for: best budget phones?')).toBe('best budget phones');
    expect(buildQuery('bitcoin price today?')).toBe('bitcoin price today');
    expect(buildQuery('x'.repeat(500)).length).toBe(200);
  });
});
