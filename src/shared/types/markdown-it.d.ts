// Minimal typing for markdown-it@10 (only the constructor options we use).
declare module 'markdown-it' {
  interface MarkdownItOptions {
    html?: boolean;
    linkify?: boolean;
    typographer?: boolean;
    breaks?: boolean;
  }
  class MarkdownIt {
    constructor(options?: MarkdownItOptions);
    disable(rules: string | string[], ignoreInvalid?: boolean): this;
  }
  export default MarkdownIt;
}
