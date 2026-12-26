CREATE TABLE pdf_downloads (
  token text PRIMARY KEY,
  user_id text NOT NULL,
  filename text NOT NULL,
  byte_size integer NOT NULL DEFAULT 0 CHECK (byte_size >= 0 AND byte_size <= 16777216),
  chunk_count integer NOT NULL DEFAULT 0 CHECK (chunk_count >= 0 AND chunk_count <= 32),
  ready boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX idx_pdf_downloads_expires_at ON pdf_downloads (expires_at);
CREATE INDEX idx_pdf_downloads_user_created ON pdf_downloads (user_id, created_at DESC);

CREATE TABLE pdf_download_chunks (
  token text NOT NULL REFERENCES pdf_downloads (token) ON DELETE CASCADE,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0 AND chunk_index < 32),
  byte_offset integer NOT NULL CHECK (byte_offset >= 0),
  byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 2097152),
  data_base64 text NOT NULL,
  PRIMARY KEY (token, chunk_index)
);
