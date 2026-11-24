const Papa = require('papaparse')
const MAX_BYTES = 1024 * 1024
const MAX_ROWS = 500
const TIMEOUT_MS = 10000

function validateAchievement({ name, description, secret }) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 255) throw Error('name must contain 1–255 characters')
  if (typeof description !== 'string' || !description.trim()) throw Error('description is required')
  if (typeof secret !== 'boolean') throw Error('secret must be true or false')
  return { name: name.trim(), description: description.trim(), secret }
}

function parseCsv(text) {
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw Error('CSV exceeds the 1 MiB limit.')
  const parsed = Papa.parse(text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: 'greedy', transformHeader: h => h.trim() })
  if (parsed.errors.length) {
    const error = parsed.errors[0]
    throw Error(`CSV row ${(error.row ?? 0) + 2}: ${error.message}`)
  }
  const fields = parsed.meta.fields || []
  if (fields.length !== 3 || !['name', 'description', 'secret'].every(f => fields.includes(f))) throw Error('CSV headers must be name,description,secret.')
  if (!parsed.data.length) throw Error('CSV contains no achievement rows.')
  if (parsed.data.length > MAX_ROWS) throw Error('CSV exceeds the 500-row limit.')
  return parsed.data.map((row, index) => {
    try {
      const secret = row.secret?.trim().toLowerCase()
      if (!['true', 'false'].includes(secret)) throw Error('secret must be true or false')
      return validateAchievement({ ...row, secret: secret === 'true' })
    } catch (error) { throw Error(`CSV row ${index + 2}: ${error.message}`) }
  })
}

async function downloadCsv(file, fetcher = globalThis.fetch, timeoutMs = TIMEOUT_MS) {
  if (!file?.name?.toLowerCase().endsWith('.csv')) throw Error('Upload a .csv file.')
  if (file.size > MAX_BYTES) throw Error('CSV exceeds the 1 MiB limit.')
  const url = new URL(file.url)
  if (url.protocol !== 'https:' || !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname)) throw Error('Use a Discord CSV attachment.')
  const controller = new AbortController()
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(Error('CSV download exceeded 10 seconds.')) }, timeoutMs)
  })
  const read = async () => {
    const response = await fetcher(url.href, { signal: controller.signal, redirect: 'error' })
    if (!response.ok) throw Error('Could not download the CSV attachment.')
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw Error('CSV exceeds the 1 MiB limit.')
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      const bytes = Buffer.from(chunk)
      size += bytes.length
      if (size > MAX_BYTES) { controller.abort(); throw Error('CSV exceeds the 1 MiB limit.') }
      chunks.push(bytes)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  try { return await Promise.race([read(), timeout]) }
  finally { clearTimeout(timer); controller.abort() }
}

module.exports = { MAX_BYTES, MAX_ROWS, TIMEOUT_MS, validateAchievement, parseCsv, downloadCsv }
