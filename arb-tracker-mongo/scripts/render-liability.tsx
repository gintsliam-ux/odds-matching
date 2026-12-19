// Draws the Liability tab from a real answer, off the page: a render that throws shows here, not as a blank tab.
//
//   npx esbuild scripts/render-liability.tsx --bundle --platform=node --format=esm --outfile=_render.mjs --jsx=automatic
//   node --env-file=.env --env-file=.env.local _render.mjs <fixture id>
import { renderToStaticMarkup } from 'react-dom/server';
import { LiabilityView } from '../src/components/LiabilityPanel';
// @ts-expect-error a server module, plain JavaScript
import { liabilityFor } from '../server/lib/liability.mjs';

const id = process.argv[2];
const data = JSON.parse(JSON.stringify(await liabilityFor(id)));
const html = renderToStaticMarkup(<LiabilityView data={data} />);
const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
console.log(`${html.length} characters of markup`);
console.log(text.slice(0, Number(process.argv[3] ?? 1800)));
process.exit(0);
