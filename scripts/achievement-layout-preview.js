// Offline review artifacts derived from the actual payload builders. No DB/Discord.
const fs = require('node:fs/promises')
const path = require('node:path')
const sharp = require('sharp')
const ui = require('../services/achievements/presentation')

const sample = [
  { id: 1, name: 'First Steps', description: 'Explore your profile and discover what the community has to offer.' },
  { id: 2, name: 'Into the Arena', description: 'Step into an Arena fight for the first time.' },
  { id: 3, name: 'A Growing Collection', description: 'Add a new badge to your collection.' },
  { id: 4, name: 'Making Connections', description: 'Join in and make yourself at home.' },
  { id: 5, name: 'A Familiar Face', description: 'Keep coming back to the community.' },
  { id: 6, name: 'Something to Celebrate', description: 'Discover your next milestone.' },
].map((a, n) => ({ ...a, secret: false, earned: n < 2, awardedAt: n < 2 ? '2026-11-12T12:00:00Z' : null }))
const target = { username: 'Sample member' }
const examples = {
  collection: ui.viewerPayload(sample, { mode: 'collection', filter: 'all', page: 0, self: true }, target).payload,
  catalogue: ui.viewerPayload(sample, { mode: 'catalogue', filter: 'all', page: 0, self: true }, target).payload,
  detail: ui.detailPayload(sample[0]),
  empty: ui.viewerPayload(sample.map(a => ({ ...a, earned: false })), { mode: 'collection', filter: 'all', page: 0, self: true }, target).payload,
}
const xml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c])
const text = value => String(value || '').replace(/\*\*/g, '').replace(/<t:\d+:d>/g, 'Nov 12, 2026')
function wrap(value, width = 55) {
  return text(value).split('\n').flatMap(line => {
    const result = []
    let current = ''
    for (const word of line.split(' ')) {
      if (current && `${current} ${word}`.length > width) { result.push(current); current = '' }
      current += `${current ? ' ' : ''}${word}`
    }
    result.push(current)
    return result
  })
}

async function main() {
  const output = path.join(__dirname, '../artifacts/achievements-refresh')
  await fs.mkdir(output, { recursive: true })
  const payloads = JSON.parse(JSON.stringify(examples))
  await fs.writeFile(path.join(output, 'sample-payloads.json'), JSON.stringify(payloads, null, 2) + '\n')
  let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="1380"><rect width="1120" height="1380" fill="#232428"/>'
  svg += '<text x="30" y="35" fill="#f2f3f5" font-size="22" font-family="Segoe UI, sans-serif">Achievement layout · Sample data · Offline mockup</text>'
  for (const [index, [name, payload]] of Object.entries(payloads).entries()) {
    const x = 30 + (index % 2) * 550
    const top = 70 + Math.floor(index / 2) * 650
    const embed = payload.embeds[0]
    let y = top + 30
    svg += `<g font-family="Segoe UI, sans-serif"><rect x="${x}" y="${top}" width="520" height="620" rx="7" fill="#2b2d31"/><rect x="${x}" y="${top}" width="4" height="620" fill="#57f287"/>`
    const line = (value, size = 14, color = '#dbdee1', weight = 'normal') => {
      svg += `<text x="${x + 18}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}">${xml(value)}</text>`
      y += size + 8
    }
    line(embed.title, 20, '#f2f3f5', 'bold')
    for (const l of wrap(embed.description)) line(l)
    y += 12
    if (name === 'detail') {
      const icon = await fs.readFile(path.join(__dirname, '../assets/achievements/preview/unlocked.png'))
      svg += `<image x="${x + 405}" y="${top + 72}" width="90" height="90" href="data:image/png;base64,${icon.toString('base64')}"/>`
    }
    for (const field of embed.fields || []) {
      for (const l of wrap(field.name)) line(l, 14, '#f2f3f5', 'bold')
      for (const l of wrap(field.value)) line(l)
      y += 8
    }
    y = Math.max(y + 10, top + 420)
    if (embed.footer) { for (const l of wrap(embed.footer.text)) line(l, 12, '#b5bac1') }
    for (const row of payload.components || []) {
      let bx = x + 18
      for (const component of row.components) {
        const label = component.label || (component.custom_id === 'achievement:filter' ? `Filter: ${component.options.find(o => o.default)?.label || 'All'} ▾` : `${component.placeholder} ▾`)
        const width = component.label ? Math.max(85, label.length * 8 + 22) : 480
        svg += `<rect x="${bx}" y="${y}" width="${width}" height="30" rx="4" fill="${component.disabled ? '#34363c' : '#4e5058'}"/><text x="${bx + 10}" y="${y + 20}" font-size="13" fill="${component.disabled ? '#949ba4' : '#f2f3f5'}">${xml(label)}</text>`
        bx += width + 8
      }
      y += 38
    }
    svg += '</g>'
  }
  svg += '</svg>'
  await fs.writeFile(path.join(output, 'layout.svg'), svg)
  await sharp(Buffer.from(svg)).png().toFile(path.join(output, 'layout.png'))
  process.stdout.write(`Saved sample payloads and layout to ${output}\n`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
