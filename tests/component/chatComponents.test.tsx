import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StaticThemeProvider } from '../../src/app/theme/ThemeProvider';
import { Composer } from '../../src/modules/chat/components/Composer';
import { MessageBubble } from '../../src/modules/chat/components/MessageBubble';
import { SourceList } from '../../src/modules/search/components/SourceList';
import type { Message } from '../../src/modules/chat/types';
import type { SourceRecord } from '../../src/modules/search/types';

jest.mock('react-native-markdown-display', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({ children }: { children: string }) => <Text testID="markdown">{children}</Text>,
  };
});
jest.mock('markdown-it', () => {
  return {
    __esModule: true,
    default: class {
      disable() {
        return this;
      }
    },
  };
});

const wrap = async (ui: React.ReactElement) =>
  await render(<StaticThemeProvider scheme="light">{ui}</StaticThemeProvider>);

function message(p: Partial<Message>): Message {
  return {
    id: 'm1',
    conversationId: 'c1',
    seq: 1,
    role: 'assistant',
    content: 'Hello',
    status: 'complete',
    modelId: 'qwen3-0.6b',
    grounding: 'local',
    tokenCount: null,
    errorCode: null,
    notice: null,
    createdAt: Date.UTC(2026, 0, 1, 10, 0),
    updatedAt: 0,
    ...p,
  };
}

const source: SourceRecord = {
  id: 's1',
  marker: 1,
  url: 'https://www.energy.gov/a',
  title: 'Battery care',
  domain: 'energy.gov',
  publishedAt: '2026-01-02',
  retrievedAt: Date.UTC(2026, 0, 3),
  excerpt: 'x',
  isPrimary: true,
  fetched: true,
};

describe('MessageBubble', () => {
  it('labels local answers as unverified', async () => {
    await wrap(
      <MessageBubble
        message={message({})}
        sources={[]}
        isLast
        canRegenerate
        onRegenerate={() => undefined}
      />,
    );
    expect(screen.getByTestId('badge-local')).toBeTruthy();
    expect(screen.getByText('Local model · unverified')).toBeTruthy();
    expect(screen.getByLabelText('Copy response')).toBeTruthy();
    expect(screen.getByLabelText('Regenerate response')).toBeTruthy();
  });

  it('shows web-grounded badge, sources with retrieval date and primary label', async () => {
    await wrap(
      <MessageBubble
        message={message({ grounding: 'web', content: 'Fact [1].' })}
        sources={[source]}
        isLast={false}
        canRegenerate={false}
        onRegenerate={() => undefined}
      />,
    );
    expect(screen.getByTestId('badge-web')).toBeTruthy();
    expect(screen.getByText('[1] Battery care')).toBeTruthy();
    expect(screen.getByText(/published 2026-01-02/)).toBeTruthy();
    expect(screen.getByText(/Retrieved/)).toBeTruthy();
    expect(screen.getByText('Primary source')).toBeTruthy();
    expect(screen.queryByLabelText('Regenerate response')).toBeNull();
  });

  it('shows honest notices and interrupted/error states', async () => {
    const { rerender } = await wrap(
      <MessageBubble
        message={message({ notice: 'offline_unverified' })}
        sources={[]}
        isLast
        canRegenerate
        onRegenerate={() => undefined}
      />,
    );
    expect(screen.getByTestId('message-notice').props.children).toMatch(/offline/);
    await rerender(
      <StaticThemeProvider scheme="light">
        <MessageBubble
          message={message({ status: 'interrupted' })}
          sources={[]}
          isLast
          canRegenerate
          onRegenerate={() => undefined}
        />
      </StaticThemeProvider>,
    );
    expect(screen.getByText('Response stopped before completion.')).toBeTruthy();
    await rerender(
      <StaticThemeProvider scheme="light">
        <MessageBubble
          message={message({ status: 'error', errorCode: 'GENERATION_FAILED', content: '' })}
          sources={[]}
          isLast
          canRegenerate
          onRegenerate={() => undefined}
        />
      </StaticThemeProvider>,
    );
    expect(screen.getByText(/The response failed \(GENERATION_FAILED\)/)).toBeTruthy();
  });

  it('shows a progress indicator while streaming an empty message and hides actions', async () => {
    await wrap(
      <MessageBubble
        message={message({ status: 'streaming', content: '' })}
        sources={[]}
        isLast
        canRegenerate
        onRegenerate={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Generating')).toBeTruthy();
    expect(screen.queryByLabelText('Copy response')).toBeNull();
  });

  it('renders user messages as plain selectable text', async () => {
    await wrap(
      <MessageBubble
        message={message({ role: 'user', content: 'My question', grounding: 'none' })}
        sources={[]}
        isLast={false}
        canRegenerate={false}
        onRegenerate={() => undefined}
      />,
    );
    expect(screen.getByText('My question')).toBeTruthy();
    expect(screen.queryByTestId('markdown')).toBeNull();
  });
});

describe('Composer', () => {
  it('sends trimmed text and clears the input', async () => {
    const onSend = jest.fn();
    await wrap(
      <Composer
        busy={false}
        disabled={false}
        researchAvailable={false}
        onSend={onSend}
        onStop={() => undefined}
      />,
    );
    await fireEvent.changeText(screen.getByTestId('composer-input'), '  hello  ');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(onSend).toHaveBeenCalledWith('  hello  ', false);
    expect(screen.getByTestId('composer-input').props.value).toBe('');
  });

  it('does not send empty text and is disabled without a model', async () => {
    const onSend = jest.fn();
    const { rerender } = await wrap(
      <Composer
        busy={false}
        disabled={false}
        researchAvailable={false}
        onSend={onSend}
        onStop={() => undefined}
      />,
    );
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(onSend).not.toHaveBeenCalled();
    await rerender(
      <StaticThemeProvider scheme="light">
        <Composer
          busy={false}
          disabled
          researchAvailable={false}
          onSend={onSend}
          onStop={() => undefined}
        />
      </StaticThemeProvider>,
    );
    expect(screen.getByTestId('composer-input').props.editable).toBe(false);
  });

  it('shows Stop while busy', async () => {
    const onStop = jest.fn();
    await wrap(
      <Composer
        busy
        disabled={false}
        researchAvailable={false}
        onSend={() => undefined}
        onStop={onStop}
      />,
    );
    await fireEvent.press(screen.getByTestId('stop-button'));
    expect(onStop).toHaveBeenCalled();
    expect(screen.queryByTestId('send-button')).toBeNull();
  });

  it('lets the user force web research for one message', async () => {
    const onSend = jest.fn();
    await wrap(
      <Composer
        busy={false}
        disabled={false}
        researchAvailable
        onSend={onSend}
        onStop={() => undefined}
      />,
    );
    await fireEvent.press(screen.getByTestId('toggle-research'));
    await fireEvent.changeText(screen.getByTestId('composer-input'), 'latest news');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(onSend).toHaveBeenCalledWith('latest news', true);
  });

  it('hides the research toggle when research is unavailable', async () => {
    await wrap(
      <Composer
        busy={false}
        disabled={false}
        researchAvailable={false}
        onSend={() => undefined}
        onStop={() => undefined}
      />,
    );
    expect(screen.queryByTestId('toggle-research')).toBeNull();
  });
});

describe('SourceList', () => {
  it('renders nothing without sources and flags snippet-only sources', async () => {
    const { toJSON } = await wrap(<SourceList sources={[]} />);
    expect(toJSON()).toBeNull();
    await wrap(<SourceList sources={[{ ...source, fetched: false, isPrimary: false }]} />);
    expect(screen.getByText('Snippet only')).toBeTruthy();
    expect(screen.getByText('Secondary source')).toBeTruthy();
  });
});
