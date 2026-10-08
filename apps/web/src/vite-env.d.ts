/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_USE_MOCK_DATA?: string;
  readonly VITE_MOCK_STUDIO_EMPTY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
