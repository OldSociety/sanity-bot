// Per-player ordered requests with durable, bounded on-return settlement. No
// background sweep: interrupted work resumes when its owner next interacts.
const { Transaction } = require('sequelize');
const { serialize } = require('../../spooky/economy');
const M = require('./game');
const P = require('./campaign-persistence');
const queues = new WeakMap();
const schema = 'CREATE TABLE IF NOT EXISTS WinterCampaignPending (guildId TEXT NOT NULL,userId TEXT NOT NULL,id TEXT NOT NULL UNIQUE,request TEXT NOT NULL,baseline TEXT NOT NULL,target INTEGER NOT NULL,PRIMARY KEY(guildId,userId))';
function wrap({ sequelize, initialize, execute, clock }) {
  let owners = queues.get(sequelize);
  if (!owners) queues.set(sequelize, owners = new Map());
  return function ordered(input) {
    // Capture the store's authoritative clock, independently of Discord timing
    // metadata. This also keeps deterministic/injected clocks meaningful.
    input = { ...input, __requestNow: input.__requestNow ?? clock() };
    const key = JSON.stringify([input.guildId, input.userId]);
    const current = (owners.get(key) || Promise.resolve()).catch(() => {}).then(() => run(input));
    owners.set(key, current);
    void current.finally(() => { if (owners.get(key) === current) owners.delete(key); }).catch(() => {});
    return current;
  };
  async function run(input) {
    await initialize();
    const identity = { guild: input.guildId, user: input.userId };
    // Resume an earlier authorized request before a newer command can change gear.
    const pending = await serialize(sequelize, async () => (await sequelize.query('SELECT * FROM WinterCampaignPending WHERE guildId=$guild AND userId=$user', { bind: identity }))[0][0]);
    if (pending && pending.id !== input.id) await finish(JSON.parse(pending.request), pending);
    let saved = pending?.id === input.id ? pending : null;
    if (!saved && !input.denied && input.action !== 'diagnostic' && !input.action?.startsWith('restart') && !input.action?.startsWith('grant-')) {
      saved = await serialize(sequelize, () => sequelize.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
        const q = async (sql, bind = {}) => (await sequelize.query(sql, { bind, transaction }))[0];
        if ((await q('SELECT id FROM WinterPlaytestInteractions WHERE id=$id', { id: input.id })).length) return null;
        const [session] = await q('SELECT runId FROM WinterPlaytestSessions WHERE guildId=$guild AND userId=$user', identity);
        // Diagnostic runs remain independently clocked and transactionally saved.
        if (session?.runId) return null;
        if (input.expectedRun !== undefined && input.expectedRun !== 'normal') return null;
        const [row] = await q('SELECT state,anchor FROM WinterPlaytestProfiles WHERE guildId=$guild AND userId=$user', identity);
        const now = input.__requestNow ?? clock(), end = Date.parse(require('../../../config/commands/event-commands.json').winter.endsAt);
        const target = Math.min(now, end);
        if (!row || target - row.anchor <= 4 * 3600000) return null;
        const state = JSON.parse(row.state);
        // Never bypass a broken save's compatibility check during preparation.
        M.upgradeOpeningBalance(structuredClone(state));
        const record = { ...identity, id: input.id, request: JSON.stringify(input), baseline: row.state, target, requestedAt: now };
        await q('INSERT INTO WinterCampaignPending VALUES ($guild,$user,$id,$request,$baseline,$target)', { ...identity, id: record.id, request: JSON.stringify({ ...input, __requestNow: now }), baseline: record.baseline, target });
        return record;
      }));
    }
    return saved ? finish(input, saved) : execute(input);
  }
  async function finish(input, pending) {
    const original = JSON.parse(pending.request);
    // Reusing an ID with different arguments must never execute the pending action.
    const clean = (v) => JSON.stringify({ guildId:v.guildId,userId:v.userId,id:v.id,action:v.action,
      quantity:v.quantity??null,diagnostic:v.diagnostic??null,admin:v.admin===true,raw:v.raw??null,
      expectedRun:v.expectedRun??null,kind:v.kind||'slash',denied:v.denied||null },
      (_key,value) => value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value);
    if (clean(input) !== clean(original)) throw Error('Pending interaction replay identity mismatch.');
    for (;;) {
      const complete = await serialize(sequelize, () => sequelize.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
        const query = async (sql, bind = {}) => (await sequelize.query(sql, { bind, transaction }))[0];
        const identity = { guild: input.guildId, user: input.userId };
        if ((await query('SELECT id FROM WinterPlaytestInteractions WHERE id=$id', { id: input.id })).length) return true;
        const [row] = await query('SELECT state,anchor FROM WinterPlaytestProfiles WHERE guildId=$guild AND userId=$user', identity);
        if (!row || row.anchor >= pending.target) return true;
        const s = JSON.parse(row.state);
        await P.hydrate(s, query, identity);
        const start = s.now, through = Math.min(pending.target, row.anchor + 4 * 3600000);
        M.settle(s, start + through - row.anchor, { maxEvents: 10000, maxCpuMs: 25 });
        const anchor = row.anchor + s.now - start;
        s.profileAnchor = anchor;
        await P.refundTraining(s, query, identity, null);
        await P.persist(s, query, identity, clock(), null);
        await query('UPDATE WinterPlaytestProfiles SET state=$state,anchor=$anchor WHERE guildId=$guild AND userId=$user', { ...identity, state: JSON.stringify(s), anchor });
        await query('INSERT INTO WinterPlaytestCheckpoints (runId,guildId,userId,at,gameAt,cause,state) VALUES (NULL,$guild,$user,$at,$game,\'catch-up\',$state)', { ...identity, at: clock(), game: s.now, state: JSON.stringify(s) });
        return anchor >= pending.target;
      }));
      if (complete) break;
      await new Promise((resolve) => setImmediate(resolve));
    }
    return execute({ ...original, __requestNow: original.__requestNow ?? pending.requestedAt ?? clock(), __offlineBaseline: JSON.parse(pending.baseline) });
  }
}
module.exports = { wrap, schema };
