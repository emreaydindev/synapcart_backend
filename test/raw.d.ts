declare module "*?raw" {
  const content: string;
  export default content;
}

interface ImportMeta {
  /** Vite: loads the matching files at build time. */
  glob(pattern: string, options: { query: string; import: string; eager: true }): Record<string, unknown>;
}
