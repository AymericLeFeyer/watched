// Réglages, par variables d'environnement.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const PORT = Number(process.env.PORT || 3320);
export const HOST = process.env.HOST || '127.0.0.1';
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
export const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'watched.db');
/** Adresse publique : origine autorisée pour les écritures. */
export const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://watched.lefeyer.fr').replace(/\/$/, '');
/** TMDb : jeton de lecture (v4, « eyJ… ») ou clé d'API (v3). Sans lui, ni recherche ni import. */
export const TMDB_TOKEN = process.env.TMDB_TOKEN || '';
export const TMDB_URL = (process.env.TMDB_URL || 'https://api.themoviedb.org/3').replace(/\/$/, '');
export const TMDB_LANG = process.env.TMDB_LANG || 'fr-FR';

/** Webhook Plex : jeton à mettre dans l'adresse (`?token=`). Sans lui, le webhook est refusé. */
export const PLEX_TOKEN = process.env.PLEX_WEBHOOK_TOKEN || '';
/** Comptes Plex dont les visionnages comptent (noms séparés par des virgules) ; vide = tous. */
export const PLEX_ACCOUNTS = (process.env.PLEX_ACCOUNTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
/** Où prévenir qu'un film est à noter (le Vidéothécaire du QG) : adresse et jeton. */
export const NOTIFY_URL = process.env.NOTIFY_URL || '';
export const NOTIFY_TOKEN = process.env.NOTIFY_TOKEN || '';

if (DB_FILE !== ':memory:') fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
