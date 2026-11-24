// app.js

const { loadDiscordEnvironment } = require('./config/runtime/runtime')
const runtime = loadDiscordEnvironment()
console.log(`Environment: ${runtime.env}`)

const fs = require('node:fs')
const path = require('node:path')
const sequelize = require('./config/database/sequelize')
const awardSnowballs = require('./handlers/awardSnowballs')
const cron = require('node-cron') // Import cron

const { Client, Collection, GatewayIntentBits } = require('discord.js')
const { User, HolidayStat } = require('./Models/model')


// Create a new client instance
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent,
  ],
})

// HOLIDAY EVENT
// client.once('ready', async () => {
//   // Check daily snowballs every hour
//   cron.schedule('*/300 * * * * *', async () => {
//     console.log('Cron scheduled:', cron.getTasks().size);
//     console.log(`[${new Date().toLocaleTimeString()}] tick`);
//     try {
//       const guild = await client.guilds.fetch(process.env.GUILDID)
//       if (guild) {
//         console.log('❄️ Running daily treat award...')
//         await awardSnowballs(guild)
//         console.log('✅ Hourly snow awarded successfully.')
//       }
//     } catch (error) {
//       console.error('❌ Error during daily treat award:', error)
//     }
//   })
// })

global.client = client // Set global client after client initialization

// Disabled Spooky creates no timer and opens no seasonal storage. When enabled,
// startup catches up expired effects and the minute worker continues without play.
client.once('ready', () => require('./services/spooky/runtime').startMaintenance(client))
client.once('ready', () => require('./services/sanity-maintenance').start(client, User))
client.once('ready', () => require('./services/checkins/runtime').start(client))
client.once('ready', () => {
  require('./services/winter/runtime').startMaintenance(client)
  require('./services/winter/snowball-fight/runtime').start(client)
})

client.cooldowns = new Collection()
client.commands = new Collection()
const commandEntries = require('./services/command-registry').loadRegistry(__dirname).active
for (const entry of commandEntries) {
  if (!require('./services/command-environment').commandEnabled(entry.command, process.env.NODE_ENV)) continue
  client.commands.set(entry.name, entry.command)
}
client.once('ready', () => require('./services/event-command-lifecycle').start(client, commandEntries))

// Dynamically read event files
const eventsPath = path.join(__dirname, 'events')
const eventFiles = fs
  .readdirSync(eventsPath)
  .filter((file) => file.endsWith('.js'))

for (const file of eventFiles) {
  const filePath = path.join(eventsPath, file)
  const event = require(filePath)
  const execute = (...args) => runtime.env === 'development'
    ? require('./services/event-errors').runEvent(event, args)
    : event.execute(...args)
  if (event.once) {
    client.once(event.name, execute)
  } else {
    client.on(event.name, execute)
  }
}

// Import the message handler and booster handler
const messageHandler = require('./handlers/messageHandler')
const boosterHandler = require('./handlers/boosterHandler')
const reminderHandler = require('./handlers/reminderHandler')
const reportHandler = require('./handlers/reportHandler')
const birthdayHandler = require('./handlers/birthdayHandler');


messageHandler(client, User)
boosterHandler(client, User)
if (!require('./services/checkins/runtime').replacesLegacyReminders()) reminderHandler(client)
reportHandler(client)
birthdayHandler(client)

// Log in to Discord with your client's token
client.login(process.env.TOKEN)

module.exports = { sequelize }
