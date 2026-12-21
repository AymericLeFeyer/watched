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
      try { v = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; } catch { return reject(bad('JSON invalide')); }
      if (!isPlainObject(v)) return reject(bad('Le corps doit être un objet JSON'));
      resolve(v);
    });
  });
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
