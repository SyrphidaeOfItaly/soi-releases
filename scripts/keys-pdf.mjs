// Archives every public identification key of Syrphidae of Italy (SoI) as PDF in a data release.
//
//   node scripts/keys-pdf.mjs <version>
//
// For each public key in TaxonWorks (/leads) it opens the key on the website in headless Chrome
// (https://syrphidaeitaly.com/#/key/<id>?format=full&pdf=1). With ?pdf=1 the website switches to
// the same print layout as its "Print / PDF" button (full key, figures, references, citation of
// the database, page numbers) and signals when it is ready; this script then saves it as PDF.
// Writes:
//   releases/<version>/keys/<id>-<title>-en.pdf  one PDF per key in English …
//   releases/<version>/keys/<id>-<title>-it.pdf  … and one in Italian (interface, citation, labels)
//   releases/<version>/keys/keys.csv             id, language, title, file, link to the live key
//   releases/<version>/SoI-<version>-keys.zip   all the PDFs, attached to the GitHub release
// The keys are archived under the release DOI: they are meant to be used, and the citation
// printed in each PDF points to the database (and to the SoI paper, once published).
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { chromium } from 'playwright'

const API = 'https://sfg.taxonworks.org/api/v1'
const TOKEN = 'pfqGdynettFI9-mB48_oGQ' // public SoI project token (read only)
const SITE = 'https://syrphidaeitaly.com'
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

const version = process.argv[2]
if (!version) { console.error('Usage: node scripts/keys-pdf.mjs <version>'); process.exit(1) }
const dir = join(ROOT, 'releases', version, 'keys')
mkdirSync(dir, { recursive: true })

const slug = (s) => String(s || '').replace(/<[^>]+>/g, '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'key'
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }

const r = await fetch(`${API}/leads?per=1000&project_token=${TOKEN}`)
if (!r.ok) throw new Error(`${r.status} for /leads`)
const keys = (await r.json()).filter((k) => k && k.id)
console.error(`${keys.length} public keys`)

const LANGS = ['en', 'it']
const browser = await chromium.launch()
const rows = []
let failed = 0
for (const lang of LANGS) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 1600 }, locale: lang === 'it' ? 'it-IT' : 'en-US' })
  // fixed language and light theme: every archived copy looks the same
  await context.addInitScript((l) => {
    try { localStorage.setItem('soi-lang', l); localStorage.setItem('theme', 'light') } catch {}
  }, lang)
  for (const k of keys) {
    const url = `${SITE}/#/key/${k.id}?format=full`
    const page = await context.newPage()
    try {
      await page.goto(`${url}&pdf=1`, { waitUntil: 'networkidle', timeout: 120000 })
      await page.waitForSelector('html[data-key-print-ready="1"]', { timeout: 180000 })
      await page.waitForLoadState('networkidle')
      await page.emulateMedia({ media: 'print' })
      const title = (await page.locator('h1').first().textContent().catch(() => '')) || k.text || `Key ${k.id}`
      const file = `${k.id}-${slug(title)}-${lang}.pdf`
      await page.pdf({ path: join(dir, file), format: 'A4', printBackground: true, preferCSSPageSize: true })
      rows.push({ id: k.id, lang, title: title.trim(), file, url })
      console.error(`  ✓ ${file}`)
    } catch (e) {
      failed++
      console.error(`  ✗ key ${k.id} (${lang}): ${e.message.split('\n')[0]}`)
    } finally {
      await page.close()
    }
  }
  await context.close()
}
await browser.close()

writeFileSync(join(dir, 'keys.csv'), ['id,language,title,file,url', ...rows.map((x) => [x.id, x.lang, x.title, x.file, x.url].map(csvCell).join(','))].join('\n') + '\n')
const zip = join(ROOT, 'releases', version, `SoI-${version}-keys.zip`)
if (rows.length) execFileSync('zip', ['-qj', zip, ...rows.map((x) => join(dir, x.file)), join(dir, 'keys.csv')])
console.error(`${rows.length} PDFs saved (${keys.length} keys × ${LANGS.length} languages)${failed ? `, ${failed} failed` : ''}`)
// a short line for the release notes
process.stdout.write(`\n## Identification keys\n\n${keys.length} keys, archived as PDF in English and Italian (${rows.length} files) in \`SoI-${version}-keys.zip\` (list in \`keys/keys.csv\`). The current version of each key is online at ${SITE}/#/keys.\n`)
if (!rows.length && keys.length) process.exit(1)
