// Minimal typings for APIs that lib.dom does not include yet.
interface FilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}
interface OpenFilePickerOptions {
  types?: FilePickerAcceptType[];
  multiple?: boolean;
}
interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: FilePickerAcceptType[];
}
interface LaunchParams {
  readonly files: readonly FileSystemHandle[];
}
interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void;
}
interface Window {
  showOpenFilePicker?: (options?: OpenFilePickerOptions) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
  launchQueue?: LaunchQueue;
}

// Libraries without bundled typings: only the part this app uses.
declare module 'plotly.js-dist-min' {
  interface PlotlyStatic {
    newPlot(root: HTMLElement, data: unknown[], layout?: object, config?: object): Promise<unknown>;
    addFrames(root: HTMLElement, frames: unknown[]): Promise<unknown>;
  }
  const Plotly: PlotlyStatic;
  export default Plotly;
}
declare module 'vega-interpreter';

declare module '@cognotik/password-entropy' {
  export interface EntropyChangeDetail {
    honestBits: number;
    naiveBits: number;
    taxBits: number;
    taxPercent: number;
    isStrong: boolean;
  }

  export class HonestPasswordInput extends HTMLElement {
    value: string;
    getState(): EntropyChangeDetail | null;
  }

  export function defineHonestPasswordInput(tagName?: string): void;
}

declare module '@cognotik/interview/core' {
  export interface InterviewDiagnostic {
    code: string;
    severity: 'error' | 'warning';
    path: string;
    message: string;
    hint?: string;
  }

  export interface InterviewQuestion {
    id: string;
    type: 'single' | 'multi' | 'freeform' | 'rating';
    prompt: string;
    required?: boolean;
    options?: Array<{ id: string; label: string; recommended?: boolean }>;
  }

  export interface InterviewQuestionnaire {
    schemaVersion: string;
    id: string;
    title: string;
    subtitle?: string;
    description?: string;
    mode: 'intake' | 'prep' | 'quiz' | 'poll' | 'decision';
    questions: InterviewQuestion[];
  }

  export function parseAutoInput(rawText: string): {
    valid: boolean;
    questionnaire: InterviewQuestionnaire | null;
    diagnostics: InterviewDiagnostic[];
  };
}

declare module '@cognotik/interview' {
  import type { InterviewQuestionnaire } from '@cognotik/interview/core';

  export interface InterviewHandle {
    load(q: InterviewQuestionnaire, session?: unknown): Promise<void>;
    getResponse(): unknown;
    exportJson(opts?: { compact?: boolean }): string;
    exportMarkdown(opts?: { adr?: boolean }): string;
    setTheme(theme: string): void;
    setReadonly(val: boolean): void;
    destroy(): void;
  }

  export function mountInterview(
    container: HTMLElement,
    options?: {
      questionnaire?: InterviewQuestionnaire;
      theme?: string;
      readonly?: boolean;
      logLevel?: string;
    },
  ): InterviewHandle;
}