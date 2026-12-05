import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const git = (...args) => execFileSync('git', args, { maxBuffer: 256 * 1024 * 1024 });
const markers = [
  /\bid\b["\'\s:=]{1,20}[a-f0-9]{32}\b/i,
  /git\.h1n054ur\.dev/i,
  /tail\d+[a-z0-9]*|\.ts\.net\b/i,
  /\b(?:Kara(?:chi)|Paki(?:stan)|P[K]T)\b/i,
  /(?<![\w.])(?:10\.(?:\d{1,3})|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d{1,3}){2}(?![\w.])/,
  /\b(?:account_id|CLOUDFLARE_ACCOUNT_ID|database_id|namespace_id)\b["\'\s:=]{1,20}(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\b/i,

];
// Compare the private configuration's exact IDs anywhere, including unlabelled copies.
const privateConfig = readFileSync('wrangler.jsonc', 'utf8');
const privateIds = [...privateConfig.matchAll(/"(?:account_id|database_id|id)"\s*:\s*"([^"]*)"/g)]
  .map(match => match[1]).filter(value => value !== 'REPLACE_ME');
let hits = 0;
function check(value, label) {
  if (markers.some(pattern => pattern.test(value)) || privateIds.some(id => value.toLowerCase().includes(id.toLowerCase()))) {
    console.error(`public guard: forbidden content in ${label}`);
    hits++;
  }
}
const seen = new Set();
function tree(ref) {
  for (const entry of git('ls-tree', '-rz', '--full-tree', ref).toString().split('\0').filter(Boolean)) {
    const match = /^(\d+) (\w+) ([a-f0-9]+)\t([\s\S]*)$/.exec(entry);
    if (!match) throw Error('Invalid tree entry');
    const [, mode, type, oid, path] = match;
    check(path, 'a path');
    if (/(^|\/)\.(?:env|dev\.vars)(?:[./]|$)/.test(path)) throw Error('Environment file in public tree');
    if (type !== 'blob' || mode === '160000') throw Error('Unsupported public entry');
    if (seen.has(oid)) continue;
    seen.add(oid);
    const content = git('cat-file', 'blob', oid).toString('utf8');
    check(content, `blob ${oid}`);
    if (path === 'wrangler.jsonc') {
      for (const key of ['account_id', 'database_id', 'id']) {
        const values = [...content.matchAll(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`, 'g'))];
        if (!values.length || values.some(value => value[1] !== 'REPLACE_ME')) throw Error('Wrangler IDs must be placeholders');
      }
    }
  }
}
try {
  const [ref, ...extra] = process.argv.slice(2);
  if (!ref || extra.length || ref.startsWith('-')) throw Error('Expected a snapshot commit or tree');
  const type = git('cat-file', '-t', ref).toString().trim();
  if (type === 'tree') tree(ref);
  else if (type === 'commit') {
    for (const oid of git('rev-list', ref).toString().trim().split('\n')) {
      const raw = git('cat-file', 'commit', oid).toString();
      const header = raw.split('\n\n')[0];
      for (const field of ['author', 'committer']) {
        if (!new RegExp(`^${field} .* \\d+ \\+0000$`, 'm').test(header)) throw Error('Non-UTC commit date');
      }
      check(raw.slice(header.length), 'commit message');
      check(header.replace(/^tree .*$/m, '').replace(/^parent .*$/gm, ''), 'commit metadata');
      tree(oid);
    }
  } else throw Error('Expected commit or tree, never a private release tag');
  if (hits) process.exit(1);
  console.log('public guard: clean');
} catch (error) {
  console.error(`public guard: ${error.message}`);
  process.exit(1);
}
