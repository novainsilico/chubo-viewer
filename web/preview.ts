export type Renderer = (
  source: string,
  target: HTMLElement,
) => void | Promise<void>;
// The error of a renderer: its message names the problem in one plain
// sentence, and its details keep the text of the parser, or are empty.
export class RenderError extends Error {
  readonly details: string;
  constructor(message: string, details = '') {
    super(message);
    this.details = details;
  }
}
export type PreviewStatus = {
  state: 'pending' | 'valid' | 'invalid';
  error: string;
  details: string;
  stale: boolean;
};
export type Preview = {
  update(source: string): Promise<void>;
  status(): PreviewStatus;
  destroy(): void;
};

export function createPreview(
  output: HTMLElement,
  renderer: Renderer,
  onStatus: (status: PreviewStatus) => void,
): Preview {
  let status: PreviewStatus = {
    state: 'pending',
    error: '',
    details: '',
    stale: false,
  };
  let revision = 0;
  let disposed = false;
  return {
    async update(source) {
      if (disposed) return;
      const version = ++revision;
      status = { ...status, state: 'pending', stale: false };
      onStatus({ ...status });
      const detached = output.ownerDocument.createElement(output.tagName);
      try {
        await renderer(source, detached);
        if (disposed || version !== revision) return;
        output.replaceChildren(...detached.childNodes);
        status = { state: 'valid', error: '', details: '', stale: false };
      } catch (reason) {
        if (disposed || version !== revision) return;
        status = {
          state: 'invalid',
          error:
            reason instanceof Error
              ? reason.message
              : 'The source cannot be rendered.',
          details: reason instanceof RenderError ? reason.details : '',
          stale: output.hasChildNodes(),
        };
      }
      onStatus({ ...status });
    },
    status: () => ({ ...status }),
    destroy() {
      disposed = true;
    },
  };
}
