// Deterministic vector badges for non-character Winter milestones. Existing
// character portraits are not edited. Requires only the installed Sharp module.
const sharp = require('sharp');
const fs = require('node:fs');
const path = require('node:path');
const awards = [
  ['GOLDEN', 'GOLDEN', 'SHOVEL', '#f7d27c', 'shovel'],
  ['STORY', 'WINTER WAR', 'COMPLETE', '#d6f5ff', 'star'],
  ['COLLECTION', 'FOUR WINTER', 'COMPANIONS', '#d5c2ff', 'people'],
  ['SOUP50', 'SOUP KITCHEN', 'SUPPORTER', '#f6bd93', 'bowl'],
  ['SOUP100', 'SOUP KITCHEN', 'BENEFACTOR', '#f7d27c', 'bowl']
];
const icons = {
  shovel: '<g transform="rotate(35 128 112)"><rect x="122" y="60" width="12" height="86" rx="6"/><path d="M105 135h46v20q-23 30-46 0z"/><path d="M109 51h38v18q-19 20-38 0z" fill="none" stroke="currentColor" stroke-width="9"/></g>',
  star: '<path d="m128 53 15 31 35 5-25 25 6 35-31-16-31 16 6-35-25-25 35-5z"/><path d="m98 161 30-14 30 14" fill="none" stroke="currentColor" stroke-width="5"/>',
  people: '<circle cx="105" cy="89" r="14"/><circle cx="151" cy="89" r="14"/><circle cx="84" cy="122" r="12"/><circle cx="172" cy="122" r="12"/><path d="M85 113q20-17 40 0v31H85zm46 0q20-17 40 0v31h-40zM66 143q18-13 36 0v16H66zm88 0q18-13 36 0v16h-36z"/>',
  bowl: '<path d="M74 117h108q-4 44-54 44t-54-44z"/><path d="M91 169h74M105 71q-16 14 0 28m23-34q-16 14 0 28m23-22q-16 14 0 28" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>'
};
async function main() {
  const root = path.resolve(__dirname, '../../assets/badges/Winter');
  for (const [id, top, bottom, color, icon] of awards) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="b" x2="0" y2="1"><stop stop-color="#173c55"/><stop offset="1" stop-color="#091827"/></linearGradient></defs><circle cx="128" cy="128" r="122" fill="url(#b)" stroke="${color}" stroke-width="4"/><circle cx="128" cy="128" r="112" fill="none" stroke="${color}" stroke-opacity=".3"/><g fill="${color}" color="${color}">${icons[icon]}</g><g font-family="Arial,sans-serif" text-anchor="middle" fill="${color}"><text x="128" y="40" font-size="12" letter-spacing="3">WINTER 2026</text><text x="128" y="195" font-size="16" font-weight="bold">${top}</text><text x="128" y="216" font-size="13" letter-spacing="1">${bottom}</text></g><g fill="${color}"><circle cx="52" cy="89" r="3"/><circle cx="204" cy="89" r="3"/><circle cx="45" cy="128" r="2"/><circle cx="211" cy="128" r="2"/></g></svg>`;
    fs.writeFileSync(path.join(root, `WINTER_${id}_BADGE.svg`), svg);
    await sharp(Buffer.from(svg)).png().toFile(path.join(root, `WINTER_${id}_BADGE.png`));
  }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main };
