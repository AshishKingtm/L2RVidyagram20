/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_VIDYAGRAM_API_BASE?: string;
  readonly VITE_VIDYAGRAM_CUSTOMER_ID?: string;
  readonly VITE_VIDYAGRAM_SITE_URL?: string;
  readonly VITE_CORS_PROXY_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
