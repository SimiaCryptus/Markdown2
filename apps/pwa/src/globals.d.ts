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

declare module '@cognotik/interview/styles/*' {}

declare module '@datacalc/core' {
  export type CanonicalJson = Record<string, unknown>;
  export type Value = unknown;
  export interface WorkbookSchema {
    sheets: Array<{ name: string }>;
    params: Array<{ name: string; type: string }>;
  }
  export interface WorkbookHandle {
    schema(): WorkbookSchema;
    get(name: string): Value;
    diagnostics: Array<{ severity?: string; message: string }>;
    dispose(): void;
  }
  export function load(input: string | CanonicalJson): WorkbookHandle;
  export function mount(
    workbook: WorkbookHandle | string | CanonicalJson,
    container: HTMLElement,
    options?: Record<string, unknown>,
  ): { destroy?(): void; dispose?(): void };
  export function defaultFormat(type: string): { format: string; currency?: string };
  export function formatValue(v: Value, format: string, opts?: { currency?: string }): string;
}

declare module '@tartlet/check' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export function check(
    src: string,
    options?: Record<string, unknown>,
  ): {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    program: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    diagnostics: any;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export const locator: any;
}

declare module '@tartlet/element' {
  export interface TartletPlayerElement extends HTMLElement {
    source?: string;
    seed?: string;
    title?: string;
    program?: {
      advisories?: Array<{ pulse?: [number, number] }>;
    };
  }
  export function defineTartletPlayer(tagName?: string): void;
}

declare module '@observatory/embed' {
  export type EmbedRunMode = 'auto' | 'manual' | 'static' | string;
  export function mountREmbed(
    container: HTMLElement,
    options: Record<string, unknown>,
  ): Promise<{ destroy?(): void }> | { destroy?(): void };
}

declare module '@ecdc/*' {
  const assetUrl: string;
  export default assetUrl;
}