import axios from 'axios';
import { createHash } from 'crypto';
import { supabase } from '../../core/config/supabase';

const BUCKET = 'chat-media';
const GRAPH_BASE = 'https://graph.facebook.com/v21.0';

function extensionFromMime(mimeType: string, filename?: string): string {
  const fromName = filename?.split('.').pop();
  if (fromName && fromName.length <= 5) return fromName.toLowerCase();
  const subtype = (mimeType || '').split('/')[1]?.split(';')[0]?.split('+')[0];
  if (!subtype) return 'bin';
  return subtype === 'mpeg' ? 'mp3' : subtype === 'jpeg' ? 'jpg' : subtype;
}

function safeKey(keyBase: string): string {
  return (keyBase || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 90) || `${Date.now()}`;
}

export async function uploadChatMedia(params: {
  buffer: Buffer;
  mimeType: string;
  organizationId: string;
  keyBase: string;
  filename?: string;
  folder?: 'stickers';
}): Promise<string> {
  const ext = extensionFromMime(params.mimeType, params.filename);
  const fileKey = params.folder === 'stickers'
    ? `sticker-${createHash('sha256').update(params.buffer).digest('hex')}`
    : safeKey(params.keyBase);
  const path = `${params.organizationId}/${params.folder ? `${params.folder}/` : ''}${fileKey}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, params.buffer, {
    contentType: params.mimeType || 'application/octet-stream',
    upsert: true,
  });
  if (error) throw new Error(`No se pudo subir el archivo a chat-media: ${error.message}`);
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function uploadDataUrlToChatMedia(dataUrl: string, opts: {
  organizationId: string;
  keyBase: string;
  filename?: string;
}): Promise<string> {
  const match = dataUrl.match(/^data:([^;,]+)(?:;[^,]*)*;base64,(.+)$/s);
  if (!match) throw new Error('Formato de data URL no válido');
  const [, mimeType, base64Data] = match;
  const buffer = Buffer.from(base64Data, 'base64');
  return uploadChatMedia({
    buffer,
    mimeType,
    organizationId: opts.organizationId,
    keyBase: opts.keyBase,
    filename: opts.filename,
  });
}

// Meta entrega los media por ID: primero se resuelve la URL temporal (5 min)
// y luego se descarga con el mismo token de la conexión.
export async function downloadCloudMedia(mediaId: string, accessToken: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const meta = await axios.get(`${GRAPH_BASE}/${mediaId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    timeout: 15000,
  });
  const url: string | undefined = meta.data?.url;
  if (!url) throw new Error(`Meta no devolvió URL para el media ${mediaId}`);

  const file = await axios.get(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    responseType: 'arraybuffer',
    timeout: 30000,
    maxContentLength: 32 * 1024 * 1024,
  });

  const headerType = (file.headers?.['content-type'] as string | undefined)?.split(';')[0];
  return {
    buffer: Buffer.from(file.data),
    mimeType: headerType || meta.data?.mime_type || 'application/octet-stream',
  };
}

export type StoredMediaContent = {
  url: string;
  type: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  mime_type: string;
  filename?: string;
  caption: string;
};

const MEDIA_TYPES = ['image', 'video', 'audio', 'document', 'sticker'] as const;

export function isMediaMessageType(type: string): boolean {
  return (MEDIA_TYPES as readonly string[]).includes(type);
}

export async function persistCloudMediaMessage(message: any, opts: {
  organizationId: string;
  accessToken: string;
  messageId: string;
}): Promise<StoredMediaContent | null> {
  const type = message?.type;
  if (!isMediaMessageType(type)) return null;

  const payload = message?.[type];
  const mediaId: string | undefined = payload?.id;
  if (!mediaId) return null;

  const { buffer, mimeType } = await downloadCloudMedia(mediaId, opts.accessToken);
  const filename: string | undefined = payload?.filename;
  const url = await uploadChatMedia({
    buffer,
    mimeType,
    organizationId: opts.organizationId,
    keyBase: opts.messageId,
    filename,
  });

  return {
    url,
    type,
    mime_type: mimeType,
    filename,
    caption: payload?.caption || '',
  };
}

// Enlaces de Google Drive/Docs que el usuario puede pegar en un nodo de media.
// Se normalizan a URLs de descarga directa porque ni Meta ni Baileys pueden
// abrir la página HTML de "compartir" de Drive.
export function normalizeMediaUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'drive.google.com' || host === 'docs.google.com') {
      const fileMatch = parsed.pathname.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]+)/);
      const id = fileMatch?.[1] || parsed.searchParams.get('id');
      if (!id) return rawUrl;
      if (host === 'docs.google.com') {
        const kind = parsed.pathname.split('/')[1] || 'document';
        const format = kind === 'spreadsheets' ? 'xlsx' : kind === 'presentation' ? 'pptx' : kind === 'document' ? 'docx' : 'pdf';
        return `https://docs.google.com/${kind}/d/${id}/export?format=${format}`;
      }
      return `https://drive.google.com/uc?export=download&id=${id}`;
    }
  } catch { /* URL inválida: se devuelve tal cual */ }
  return rawUrl;
}

const RESOLVED_MEDIA_CACHE = new Map<string, { url: string; expiresAt: number }>();
const RESOLVED_MEDIA_CACHE_TTL = 24 * 60 * 60 * 1000;
const RESOLVED_MEDIA_CACHE_MAX = 500;
const MEDIA_DOWNLOAD_MAX_BYTES = 32 * 1024 * 1024;

// Descarga un archivo público y devuelve buffer + mime type. Reintenta con
// confirm=t cuando Drive responde la página intermedia de "archivo grande".
export async function downloadPublicMedia(url: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const fetchOnce = (u: string) => axios.get(u, {
    responseType: 'arraybuffer',
    timeout: 30000,
    maxRedirects: 5,
    maxContentLength: MEDIA_DOWNLOAD_MAX_BYTES,
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; SparkBot/1.0)',
      'Accept': '*/*',
    },
    validateStatus: (status) => status >= 200 && status < 400,
  });

  let res = await fetchOnce(url);
  let contentType = String(res.headers?.['content-type'] || '').split(';')[0].trim();
  if ((!contentType || contentType.includes('text/html')) && /(^|\.)(drive|docs)\.google\.com$/.test(new URL(url).hostname)) {
    res = await fetchOnce(`${url}${url.includes('?') ? '&' : '?'}confirm=t`);
    contentType = String(res.headers?.['content-type'] || '').split(';')[0].trim();
  }
  if (!contentType || contentType.includes('text/html')) {
    throw new Error(`El enlace no devuelve un archivo descargable (content-type: ${contentType || 'desconocido'})`);
  }
  return { buffer: Buffer.from(res.data), mimeType: contentType };
}

// Resuelve la URL de un adjunto de flujo a una URL pública directa y fiable.
// Descarga el archivo y lo re-sube a chat-media para que tanto Cloud API
// (Meta exige link público directo) como Baileys (QR) puedan enviarlo.
// Si la descarga falla, devuelve la URL normalizada como fallback.
export async function resolveFlowMediaUrl(rawUrl: string, organizationId?: string): Promise<string> {
  const normalized = normalizeMediaUrl(rawUrl);
  // Ya es un archivo de nuestro storage público o no hay org para re-hospedar.
  if (!organizationId || normalized.includes('/storage/v1/object/public/')) return normalized;

  const cacheKey = `${organizationId}|${normalized}`;
  const cached = RESOLVED_MEDIA_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  try {
    const { buffer, mimeType } = await downloadPublicMedia(normalized);
    const publicUrl = await uploadChatMedia({
      buffer,
      mimeType,
      organizationId,
      keyBase: `flow-${createHash('sha256').update(normalized).digest('hex').slice(0, 24)}`,
    });
    if (RESOLVED_MEDIA_CACHE.size >= RESOLVED_MEDIA_CACHE_MAX) RESOLVED_MEDIA_CACHE.clear();
    RESOLVED_MEDIA_CACHE.set(cacheKey, { url: publicUrl, expiresAt: Date.now() + RESOLVED_MEDIA_CACHE_TTL });
    return publicUrl;
  } catch (error) {
    console.warn('[Media] No se pudo re-hospedar el adjunto del flujo; se usa la URL original:', error);
    return normalized;
  }
}

export function buildLocationContent(message: any): any | null {
  const loc = message?.location;
  if (!loc) return null;
  return {
    type: 'location',
    location: {
      latitude: loc.latitude,
      longitude: loc.longitude,
      name: loc.name || '',
      address: loc.address || '',
      url: loc.url || '',
    },
  };
}
