const test = require('node:test')
const assert = require('node:assert/strict')
const { execute, canManage } = require('../services/achievements/runtime')
const ui = require('../services/achievements/presentation')
const csv = require('../services/achievements/csv')

const owner = '123456789012345678'
const guild = '684459745167671453'
const env = { BOTADMINID: owner, GUILDID: guild, NODE_ENV: 'development', MODERATORCHANNELID: 'mods' }
const user = { id: owner, username: 'Alice' }
const rows = count => Array.from({ length: count }, (_, n) => ({ id: n + 1, name: `Achievement ${String(n + 1).padStart(2, '0')}`, description: 'Try something new.', secret: false }))
const tick = () => new Promise(resolve => setImmediate(resolve))

function fixture({ action = 'view', count = 7, target, actor = user, channelId = '1076618367294771200', records = rows(count), ownership = [] } = {}) {
  let collector
  const edits = [], replies = [], announcements = [], warnings = [], writes = []
  const owned = [...ownership]
  const store = {
    list: async () => records,
    owned: async () => owned,
    userExists: async () => true,
    find: async id => records.find(a => a.id === id),
    create: async input => { writes.push(['create', input]); return true },
    delete: async id => { writes.push(['delete', id]); return 1 },
    remove: async (...args) => { writes.push(['remove', ...args]); return 1 },
    award: async (...args) => { writes.push(['award', ...args]); return { awarded: true, before: 95, bank: 100 } },
    import: async input => { writes.push(['import', input]); return { created: input.length, skipped: 0 } },
  }
  const message = { id: `message-${Math.random()}`, createMessageComponentCollector(options) {
    collector = {
      options, callbacks: {}, stopped: false, time: options.time,
      on(name, fn) { this.callbacks[name] = fn; return this },
      resetTimer({ time }) { this.time = time },
      stop(reason) { this.stopped = true; this.callbacks.end?.([], reason) },
      async dispatch(i) { if (!this.stopped && options.filter(i)) await this.callbacks.collect(i) },
    }
    return collector
  } }
  const interaction = {
    guildId: guild, channelId, user: actor,
    channel: { id: channelId, send: async payload => announcements.push(payload) },
    options: { getSubcommand: () => action, getUser: () => target || null,
      getString: key => key === 'name' ? ' New achievement ' : ' Description ', getBoolean: () => false,
      getAttachment: () => ({ name: 'test.csv', size: 10, url: 'https://cdn.discordapp.com/attachments/example/test.csv' }) },
    reply: async payload => { replies.push(payload); interaction.replied = true },
    deferReply: async payload => { replies.push(payload); interaction.deferred = true },
    editReply: async payload => {
      for (const embed of payload.embeds || []) embed.toJSON()
      for (const row of payload.components || []) assert.ok(row.toJSON().components.length)
      edits.push(payload)
      return message
    },
  }
  const logger = { warn: (...args) => warnings.push(args) }
  const f = { interaction, store, edits, replies, announcements, warnings, writes, records, owned, message, env: { ...env },
    get collector() { return collector },
    last: () => edits.at(-1),
    start: () => execute(interaction, { store, env: f.env, logger }),
    click: async (customId, values, extra = {}) => {
      const i = { user: actor, guildId: guild, channelId, message, customId, values,
        deferUpdate: async function () { this.deferred = true },
        reply: async payload => replies.push(payload), ...extra }
      await collector.dispatch(i)
      return i
    },
  }
  return f
}
const rendered = payload => JSON.stringify(payload, (_, v) => v?.toJSON ? v.toJSON() : v)

test('command retains pause and exposes optional member viewing without loading models', async () => {
  const command = require('../commands/Achievements/Achievements')
  const schema = command.data.toJSON()
  assert.equal(schema.name, 'achievement')
  assert.deepEqual(schema.options.map(o => o.name), ['view', 'create', 'delete', 'award', 'remove', 'upload'])
  assert.equal(schema.options[0].options[0].name, 'user')
  assert.equal(schema.options[0].options[0].required, false)
  assert.deepEqual(command.environments, [])
  let reply
  await command.execute({ reply: async p => { reply = p } })
  assert.match(reply.content, /disabled/)
  assert.equal(reply.ephemeral, true)
  assert.deepEqual(reply.allowedMentions, { parse: [] })
  assert.equal(require.cache[require.resolve('../Models/model')], undefined)
  for (const name of ['achievement', 'achievements']) assert.match(require('../services/disabled-commands').disabledMessage(name), /disabled/)
})

test('empty personal collection is useful, catalogue paginates five and filters reset pages', async () => {
  const f = fixture()
  await f.start()
  assert.match(rendered(f.last()), /My collection/)
  assert.match(rendered(f.last()), /Nothing here yet/)
  await f.click('achievement:catalogue')
  assert.equal(f.last().embeds[0].data.fields.length, 5)
  await f.click('next')
  assert.equal(f.last().embeds[0].data.fields.length, 2)
  assert.match(rendered(f.last()), /Page 2 of 2/)
  await f.click('achievement:filter', ['locked'])
  assert.match(rendered(f.last()), /Page 1 of 2/)
  await f.click('achievement:filter', ['earned'])
  assert.match(rendered(f.last()), /Nothing here yet/)
  assert.equal(f.collector.time, 60000)
})

test('zero catalogue, single earned record, and detail/back screens serialize safely', async () => {
  const empty = fixture({ count: 0 }); await empty.start(); await empty.click('achievement:catalogue')
  assert.match(rendered(empty.last()), /0 \/ 0 earned/)
  const f = fixture({ count: 1, ownership: [{ achievementId: 1, awardedAt: '2026-11-01T12:00:00Z' }] })
  await f.start()
  assert.match(rendered(f.last()), /Earned <t:/)
  await f.click('achievement:detail', ['1'])
  assert.match(rendered(f.last()), /attachment:\/\/unlocked.png/)
  assert.equal(f.last().files.length, 1)
  await f.click('achievement:back')
  assert.match(rendered(f.last()), /My collection/)
})

test('secret visibility is enforced for self, strangers, admins, totals, and forged detail selections', async () => {
  const records = [...rows(1), { id: 2, name: 'PRIVATE SECRET', description: 'SECRET CRITERIA', secret: true },
    { id: 3, name: 'UNLOCKED LATER', secret: true }]
  const ownership = [{ achievementId: 2, awardedAt: '2026-11-01' }]
  const own = ui.visibleAchievements(records, ownership, { viewerId: 'a', targetId: 'a', admin: false })
  assert.deepEqual(own.map(a => a.id), [1, 2])
  assert.equal(ui.visibleAchievements(records, ownership, { viewerId: 'a', targetId: 'b', admin: false }).length, 1)
  assert.equal(ui.visibleAchievements(records, ownership, { viewerId: 'a', targetId: 'b', admin: true }).length, 3)
  const f = fixture({ actor: { id: 'stranger', username: 'Visitor' }, target: { id: 'member', username: 'Member' }, records, ownership })
  await f.start(); await f.click('achievement:catalogue')
  assert.doesNotMatch(rendered(f.last()), /PRIVATE|SECRET CRITERIA/)
  assert.match(rendered(f.last()), /0 \/ 1 earned/)
  await f.click('achievement:detail', ['2'])
  assert.match(f.last().content, /no longer available/)
  assert.doesNotMatch(rendered(f.last()), /PRIVATE|SECRET CRITERIA/)
})

test('detail refresh conceals secrets after admin authorization is lost', async () => {
  const f = fixture({ records: [{ id: 1, name: 'Hidden', secret: true }], target: { id: 'other', username: 'Other' } })
  await f.start(); await f.click('achievement:catalogue'); await f.click('achievement:detail', ['1'])
  assert.match(rendered(f.last()), /Hidden/)
  f.env.BOTADMINID = '987654321012345678'
  await f.click('achievement:back')
  assert.doesNotMatch(rendered(f.last()), /Hidden/)
})

test('long fields, Unicode, null copy, invalid thumbnail and full description attachment stay within limits', () => {
  const records = rows(5).map(a => ({ ...a, earned: true, name: '🌟'.repeat(200), description: 'Long '.repeat(1500), awardedAt: 'bad date' }))
  const payload = ui.viewerPayload(records, { mode: 'catalogue', filter: 'all', page: 0 }, { username: '@everyone **test**' }).payload
  assert.ok(rendered(payload).includes('@\u200b'))
  const detail = ui.detailPayload({ ...records[0], thumbnail: 'javascript:alert(1)' })
  assert.equal(detail.files.length, 2)
  assert.ok(detail.embeds[0].data.description.length <= 4096)
  assert.ok(detail.embeds[0].data.title.length <= 256)
  assert.ok(rendered(detail).includes('Date unavailable'))
  assert.equal(ui.detailPayload({ id: 1, name: 'Empty', description: null }).files.length, 1)
  assert.equal(ui.detailPayload({ id: 1, name: 'Art', thumbnail: 'https://example.org/icon.png' }).files.length, 0)
  for (const embed of [...payload.embeds, ...detail.embeds]) {
    const e = embed.toJSON()
    const total = (e.title?.length || 0) + (e.description?.length || 0) + (e.footer?.text.length || 0) + (e.fields || []).reduce((n, f) => n + f.name.length + f.value.length, 0)
    assert.ok(total <= 6000)
  }
})

test('message collectors isolate simultaneous sessions and ignore other users and messages', async () => {
  const a = fixture(), b = fixture()
  await a.start(); await b.start()
  await a.click('achievement:catalogue', undefined, { user: { id: 'intruder' } })
  assert.equal(a.edits.length, 1)
  await a.click('achievement:catalogue', undefined, { message: b.message })
  assert.equal(a.edits.length, 1)
  await a.click('achievement:catalogue')
  assert.match(rendered(a.last()), /Achievement catalogue/)
  assert.match(rendered(b.last()), /My collection/)
  a.collector.stop('time'); await tick()
  assert.deepEqual(a.last().components, [])
  assert.ok(b.last().components.length)
})

test('failed acknowledgement never selects or mutates; expiry removes confirmation controls', async () => {
  const f = fixture({ action: 'delete' }); await f.start()
  await f.click('select-delete-achievement', ['1'], { deferUpdate: async () => { throw Error('ack failed') } })
  assert.equal(f.edits.length, 1)
  await f.click('confirm-delete')
  assert.equal(f.writes.length, 0)
  await f.click('select-delete-achievement', ['1'])
  assert.equal(f.collector.time, 30000)
  const buttons = f.last().components[0].toJSON().components
  assert.deepEqual(buttons.map(b => [b.custom_id, b.label, b.style]), [['confirm-delete', 'Confirm', 3], ['cancel-delete', 'Cancel', 4]])
  f.collector.stop('time'); await tick()
  assert.deepEqual(f.last().components, [])
})

test('all admin pickers page at 25 without empty rows and preserve action IDs', async () => {
  for (const action of ['delete', 'award', 'remove']) {
    const f = fixture({ action, count: 26, target: user, ownership: rows(26).map(a => ({ achievementId: a.id })) })
    await f.start()
    assert.equal(f.last().components[0].toJSON().components[0].options.length, 25)
    await f.click('next_page')
    assert.equal(f.last().components[0].toJSON().components[0].options.length, 1)
    await f.click(action === 'delete' ? 'select-delete-achievement' : 'select-achievement', ['26'])
    const ids = f.last().components[0].toJSON().components.map(b => b.custom_id)
    assert.deepEqual(ids, action === 'delete' ? ['confirm-delete', 'cancel-delete'] : ['confirm-achievement', 'cancel-achievement'])
    await f.click(ids[1])
    assert.equal(f.writes.length, 0)
    assert.match(f.last().content, /cancelled/)
  }
  const single = fixture({ action: 'delete', count: 1 }); await single.start()
  assert.equal(single.last().components.length, 1)
})

test('mutations recheck authorization and records; configured bot-tests is always included', async () => {
  assert.equal(canManage({ guildId: guild, channelId: '1076618367294771200', user }, env), true)
  assert.equal(canManage({ guildId: guild, channelId: 'mods', user }, env), true)
  assert.equal(canManage({ guildId: guild, channelId: 'elsewhere', user }, env), false)
  assert.equal(canManage({ guildId: 'wrong', channelId: 'mods', user }, env), false)
  const prod = { ...env, GUILDID: '1259991510410334219', NODE_ENV: 'production' }
  assert.equal(canManage({ guildId: prod.GUILDID, channelId: '1262485722275905596', user }, prod), true)
  const denied = fixture({ action: 'create', actor: { id: 'moderator' } })
  await denied.start(); assert.equal(denied.writes.length, 0); assert.match(denied.replies[0].content, /administrator/)
  const f = fixture({ action: 'delete' }); await f.start(); await f.click('select-delete-achievement', ['1'])
  f.env.BOTADMINID = '987654321012345678'
  await f.click('confirm-delete'); assert.equal(f.writes.length, 0)
  const stale = fixture({ action: 'delete' }); await stale.start(); await stale.click('select-delete-achievement', ['1'])
  stale.store.find = async () => null
  await stale.click('confirm-delete'); assert.equal(stale.writes.length, 0); assert.match(stale.last().content, /no longer exists/)
})

test('duplicate and simultaneous confirmation clicks perform one mutation and report failures honestly', async () => {
  const f = fixture({ action: 'award', target: user })
  let release
  f.store.award = async () => { f.writes.push('award'); await new Promise(resolve => { release = resolve }); return { awarded: true, before: 95, bank: 100 } }
  await f.start(); await f.click('select-achievement', ['1'])
  const pending = f.click('confirm-achievement'); await tick()
  await f.click('confirm-achievement')
  assert.equal(f.writes.length, 1)
  release(); await pending
  assert.equal(f.announcements.length, 1); assert.match(f.last().content, /95 → 100/)
  await f.click('confirm-achievement'); assert.equal(f.writes.length, 1)
  const duplicate = fixture({ action: 'award', target: user })
  duplicate.store.award = async () => ({ awarded: false })
  await duplicate.start(); await duplicate.click('select-achievement', ['1']); await duplicate.click('confirm-achievement')
  assert.match(duplicate.last().content, /already owns/); assert.equal(duplicate.announcements.length, 0)
  const failed = fixture({ action: 'award', target: user })
  failed.interaction.channel.send = async () => { throw Error('Discord failed') }
  await failed.start(); await failed.click('select-achievement', ['1']); await failed.click('confirm-achievement')
  assert.equal(failed.writes.length, 1); assert.match(failed.last().content, /awarded, but/)
})

test('missing accounts, stale ownership, out-of-page selections, and successful removals are handled', async () => {
  const missing = fixture({ action: 'award', target: user }); missing.store.userExists = async () => false
  await missing.start(); assert.match(missing.last().content, /User not found/)
  const forged = fixture({ action: 'delete', count: 26 }); await forged.start(); await forged.click('select-delete-achievement', ['26'])
  assert.equal(forged.writes.length, 0); assert.match(forged.last().content, /no longer available/)
  const remove = fixture({ action: 'remove', target: user, ownership: [{ achievementId: 1 }] })
  await remove.start(); await remove.click('select-achievement', ['1']); await remove.click('confirm-achievement')
  assert.deepEqual(remove.writes[0], ['remove', user.id, 1]); assert.match(remove.last().content, /unchanged/)
  const stale = fixture({ action: 'remove', target: user, ownership: [{ achievementId: 1 }] })
  await stale.start(); stale.owned.length = 0; await stale.click('select-achievement', ['1'])
  assert.equal(stale.writes.length, 0); assert.match(stale.last().content, /no longer owns/)
})

test('CSV validates the entire batch, strict booleans, headers, bounds, quoting and row errors', () => {
  assert.deepEqual(csv.parseCsv('\uFEFF name ,description,secret\r\n One ,"Two, three", TRUE \r\n'), [{ name: 'One', description: 'Two, three', secret: true }])
  for (const [input, error] of [
    ['name,description,secret\nOne,Two,no', /row 2.*true or false/],
    ['name,description,secret\nOne,Two,true\n,Invalid,false', /row 3.*name/],
    ['name,description,secret\nOne,,false', /row 2.*description/],
    ['name,description\nOne,Two', /headers/],
    ['name,description,secret\n', /no achievement/],
    ['name,description,secret\n' + 'Name,Description,false\n'.repeat(501), /500-row/],
    ['a'.repeat(csv.MAX_BYTES + 1), /1 MiB/],
    ['name,description,secret\nOne,Two,true,extra', /row 2/],
  ]) assert.throws(() => csv.parseCsv(input), error)
})

test('CSV download enforces actual streamed size, reported size, timeout and attachment host', async () => {
  const file = { name: 'test.CSV', url: 'https://cdn.discordapp.com/attachments/a/test.csv', size: 1 }
  const response = (body, length = null) => ({ ok: true, headers: { get: () => length }, body: (async function* () { for (const b of body) yield b })() })
  assert.equal(await csv.downloadCsv(file, async () => response([Buffer.from('abc')])), 'abc')
  await assert.rejects(() => csv.downloadCsv({ ...file, size: csv.MAX_BYTES + 1 }), /1 MiB/)
  await assert.rejects(() => csv.downloadCsv(file, async () => response([], csv.MAX_BYTES + 1)), /1 MiB/)
  await assert.rejects(() => csv.downloadCsv(file, async () => response([Buffer.alloc(csv.MAX_BYTES), Buffer.from('x')])), /1 MiB/)
  await assert.rejects(() => csv.downloadCsv(file, () => new Promise(() => {}), 5), /10 seconds/)
  await assert.rejects(() => csv.downloadCsv({ ...file, url: 'https://example.com/a.csv' }), /Discord/)
  await assert.rejects(() => csv.downloadCsv(file, async () => ({ ok: false })), /download/)
})

test('active create/upload use injected storage, reject invalid CSV before writes and report counts', async () => {
  const create = fixture({ action: 'create' }); await create.start()
  assert.deepEqual(create.writes[0], ['create', { name: 'New achievement', description: 'Description', secret: false }])
  const upload = fixture({ action: 'upload' })
  const fetcher = async () => ({ ok: true, headers: { get: () => null }, body: (async function* () { yield Buffer.from('name,description,secret\nOne,Two,false') })() })
  await execute(upload.interaction, { store: upload.store, env, fetcher })
  assert.match(upload.last().content, /1 created, 0 duplicate/)
  const invalid = fixture({ action: 'upload' })
  await execute(invalid.interaction, { store: invalid.store, env, fetcher: async () => ({ ok: true, headers: { get: () => null }, body: (async function* () { yield Buffer.from('name,description,secret\nOne,Two,no') })() }) })
  assert.equal(invalid.writes.length, 0); assert.match(invalid.last().content, /row 2/)
})

test('expiry or authorization revocation during a pending read prevents the confirmed mutation', async () => {
  for (const expire of [true, false]) {
    const f = fixture({ action: 'delete' })
    await f.start(); await f.click('select-delete-achievement', ['1'])
    let release
    f.store.find = () => new Promise(resolve => { release = () => resolve(f.records[0]) })
    const pending = f.click('confirm-delete'); await tick()
    if (expire) f.collector.stop('time')
    else f.env.BOTADMINID = '987654321012345678'
    release(); await pending; await tick()
    assert.equal(f.writes.length, 0)
    assert.deepEqual(f.last().components, [])
  }
})

test('storage errors clear controls, missing award records report clearly, and exact picker boundary is valid', async () => {
  const f = fixture({ action: 'delete', count: 25 }); await f.start()
  assert.equal(f.last().components.length, 1)
  await f.click('select-delete-achievement', ['1'])
  f.store.delete = async () => { throw Error('storage failed') }
  await f.click('confirm-delete')
  assert.deepEqual(f.last().components, []); assert.match(f.last().content, /could not be completed/)
  const missing = fixture({ action: 'award', target: user }); await missing.start()
  await missing.click('select-achievement', ['1'])
  missing.store.award = async () => ({ awarded: false, missing: true })
  await missing.click('confirm-achievement')
  assert.match(missing.last().content, /no longer exists/); assert.equal(missing.announcements.length, 0)
  assert.ok(ui.safe('[Prize](https://example.com)', 100).includes('\\['))
})
