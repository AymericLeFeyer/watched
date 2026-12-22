// Briques HTTP : erreurs, routeur, lecture du corps et des champs.
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';

export class HttpError extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}
/** Une réponse qui n'est pas du JSON (une image) : le serveur l'envoie telle quelle. */
export class Raw {
  type: string; data: Uint8Array; headers: Record<string, string>;
  constructor(type: string, data: Uint8Array, headers: Record<string, string> = {}) { this.type = type; this.data = data; this.headers = headers; }
}
export const bad = (msg: string) => new HttpError(400, msg);
export const notFound = () => new HttpError(404, 'Introuvable');

export type Body = Record<string, unknown>;
export interface Ctx { params: Record<string, string>; body: Body; query: URLSearchParams }
type Handler = (ctx: Ctx) => unknown;
interface Route { method: string; re: RegExp; handler: Handler }

export const routes: Route[] = [];
export const route = (method: string, pattern: string, handler: Handler): void => {
  routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler });
};

export function readBody(req: IncomingMessage): Promise<Body> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0;
    req.on('error', reject);
    req.on('data', (c: Buffer) => { size += c.length; if (size > 15e6) { reject(new HttpError(413, 'Corps trop gros')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      let v: unknown;
      const raw = Buffer.concat(chunks);
      const boundary = /multipart\/form-data;.*boundary="?([^";]+)"?/i.exec(req.headers['content-type'] ?? '')?.[1];
      try { v = boundary ? multipartJson(raw, boundary) : chunks.length ? JSON.parse(raw.toString()) : {}; } catch { return reject(bad('JSON invalide')); }
      if (!isPlainObject(v)) return reject(bad('Le corps doit être un objet JSON'));
      resolve(v);
    });
  });
}

/** Formulaire multipart (webhooks Plex) : le champ `payload` porte le JSON ; les autres (l'affiche) sont ignorés. */
function multipartJson(raw: Buffer, boundary: string): unknown {
  for (const part of raw.toString('latin1').split(`--${boundary}`)) {
    const head = part.indexOf('\r\n\r\n');
    if (head < 0 || !/name="payload"/i.test(part.slice(0, head))) continue;
    const value = Buffer.from(part.slice(head + 4).replace(/\r\n$/, ''), 'latin1').toString('utf8');
    return JSON.parse(value);
  }
  return {};
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Valide une valeur avec un schéma ; une erreur devient une réponse 400 lisible. */
export function parse<S extends z.ZodType>(schema: S, value: unknown, field?: string): z.output<S> {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const msg = r.error.issues[0]?.message || 'Valeur invalide';
  throw bad(field && msg === 'Valeur invalide' ? `Valeur invalide : ${field}` : msg);
}

type Shape = Record<string, z.ZodType>;
/**
 * Valide les champs d'un objet. En modification (`partial`), seuls les champs envoyés sont lus ;
 * en création, les champs absents prennent leur valeur par défaut.
 */
export function fields<S extends Shape>(shape: S, body: Body, partial = false): Partial<{ [K in keyof S]: z.output<S[K]> }> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(shape)) {
    if (partial && !(k in body)) continue;
    out[k] = parse(shape[k], body[k], k);
  }
  return out as Partial<{ [K in keyof S]: z.output<S[K]> }>;
}
