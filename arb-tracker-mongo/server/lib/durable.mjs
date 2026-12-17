import { gunzipSync, gzipSync } from 'node:zlib';
import { mirrorConfigured, mirrorDb } from './mongo.mjs';

/**
 * A computed answer kept where every instance can read it.
 *
 * The in-memory cache (cache.mjs) belongs to one server instance, and a
 * deployed site is several that come and go: an answer worked out on one is
 * worked out again on the next, by whoever is unlucky enough to ask first.
 * For most routes that is a second. For the settled bets it is twenty to
 * forty, every hour, in front of a person.
 *
 * So that one is written to the mirror database, the site's own copy on
 * Atlas, and read from there. A scheduled call to /api/warm/settled (from the
 * Mac mini, every half hour) is what refreshes it, so a person opening the
 * page reads a stored answer and never waits on the working-out.
 *
 * Gzipped: the settled payload is two to three megabytes of JSON and a tenth
 * of that compressed. On an instance with no mirror (a local one) both calls
 * do nothing and the caller falls back to working it out.
 */
const COLLECTION = 'site_cache';

export async function readDurable(key) {
  if (!mirrorConfigured) return null;
  try {
    const doc = await (await mirrorDb()).collection(COLLECTION).findOne({ _id: key });
    if (!doc?.gz) return null;
    const buf = Buffer.isBuffer(doc.gz) ? doc.gz : Buffer.from(doc.gz.buffer ?? doc.gz);
    return { at: new Date(doc.at).getTime(), value: JSON.parse(gunzipSync(buf).toString('utf8')) };
  } catch {
    return null;
  }
}

export async function writeDurable(key, value) {
  if (!mirrorConfigured) return false;
  try {
    const gz = gzipSync(Buffer.from(JSON.stringify(value), 'utf8'));
    await (await mirrorDb()).collection(COLLECTION).updateOne(
      { _id: key },
      { $set: { at: new Date(), bytes: gz.length, gz } },
      { upsert: true },
    );
    return true;
  } catch {
    return false;
  }
}
